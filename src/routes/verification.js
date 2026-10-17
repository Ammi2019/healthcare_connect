// Verifier workspace: the review queue, a practitioner's full file, approving or rejecting
// credentials, equipment and the profile itself, and opening uploaded documents (audited).
const express = require('express');
const pool = require('../../db/pool');
const { config } = require('../config');
const { check, isUuid } = require('../lib/validate');
const { badRequest, notFound, conflict } = require('../lib/errors');
const { audit, notify, transaction } = require('../lib/audit');
const { decrypt } = require('../lib/crypto');
const { requireAuth, requireRole } = require('../middleware/auth');
const { absolute, removeFile } = require('../middleware/upload');
const { CREDENTIAL_LABELS } = require('./practitioner');
const { scanCredential, councilCheck, recordCouncilCheck, checksFor } = require('../lib/credentialChecks');
const { PORTALS } = require('../lib/councilRegistry');

const router = express.Router();
router.use(requireAuth, requireRole('verifier', 'admin'));

const DECISIONS = ['approved', 'rejected', 'more_info'];
const WORDS = { approved: 'approved', rejected: 'rejected', more_info: 'returned for more information' };

function readDecision(body) {
    const v = check(body);
    const decision = v.oneOf('decision', DECISIONS, { required: true, label: 'Decision' });
    const note = v.string('note', { max: 1000, required: decision && decision !== 'approved', label: 'Reason for the practitioner' });
    return { v, decision, note };
}

// GET /api/verification/queue
router.get('/queue', async (req, res) => {
    const { rows: credentials } = await pool.query(
        `SELECT c.id, c.type, c.status, c.expires_on, c.created_at, p.user_id AS practitioner_id, p.full_name, p.cadre_code,
                (SELECT outcome FROM credential_checks ch WHERE ch.credential_id = c.id AND ch.kind = 'scan'
                 ORDER BY ch.created_at DESC, ch.id DESC LIMIT 1) AS scan_outcome
         FROM credentials c JOIN practitioner_profiles p ON p.user_id = c.practitioner_id
         WHERE c.status IN ('pending', 'more_info') ORDER BY c.created_at`);
    const { rows: equipment } = await pool.query(
        `SELECT pe.id, ei.name AS item, pe.serial_number, pe.calibration_date, pe.created_at, pe.updated_at,
                p.user_id AS practitioner_id, p.full_name, p.cadre_code
         FROM practitioner_equipment pe JOIN equipment_items ei ON ei.id = pe.item_id
         JOIN practitioner_profiles p ON p.user_id = pe.practitioner_id
         WHERE pe.status = 'pending' ORDER BY pe.updated_at`);
    const { rows: profiles } = await pool.query(
        `SELECT r.practitioner_id, r.full_name, r.cadre_code, r.regulator, r.verification_status,
                r.licence_current, r.pledge_signed, r.equipment_ready, pp.registration_number, pp.created_at
         FROM practitioner_readiness r JOIN practitioner_profiles pp ON pp.user_id = r.practitioner_id
         WHERE r.verification_status IN ('pending', 'more_info') ORDER BY pp.created_at`);
    // New photos from already-approved health workers (a first photo is checked with the profile)
    const { rows: photos } = await pool.query(
        `SELECT user_id AS practitioner_id, full_name, cadre_code, photo_updated_at FROM practitioner_profiles
         WHERE verification_status = 'approved' AND photo_pending_path IS NOT NULL ORDER BY photo_updated_at`);
    res.json({
        counts: { credentials: credentials.length, equipment: equipment.length, profiles: profiles.length, photos: photos.length },
        photos,
        credentials: credentials.map(c => ({ ...c, label: CREDENTIAL_LABELS[c.type] })),
        equipment,
        profiles
    });
});

// GET /api/verification/practitioners/:id — everything needed to decide
router.get('/practitioners/:id', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const { rows: [profile] } = await pool.query(
        `SELECT pp.*, c.name AS cadre_name, c.regulator, u.phone, u.email, u.status AS account_status, u.created_at AS joined_at
         FROM practitioner_profiles pp JOIN cadres c ON c.code = pp.cadre_code JOIN users u ON u.id = pp.user_id
         WHERE pp.user_id = $1`, [req.params.id]);
    if (!profile) throw notFound('Practitioner not found.');
    const { rows: [readiness] } = await pool.query('SELECT * FROM practitioner_readiness WHERE practitioner_id = $1', [req.params.id]);
    const { rows: creds } = await pool.query('SELECT * FROM credentials WHERE practitioner_id = $1 ORDER BY created_at DESC', [req.params.id]);
    const { rows: equipment } = await pool.query(
        `SELECT pe.*, ei.name AS item, er.level FROM practitioner_equipment pe
         JOIN equipment_items ei ON ei.id = pe.item_id
         LEFT JOIN equipment_requirements er ON er.item_id = pe.item_id AND er.cadre_code = $2
         WHERE pe.practitioner_id = $1 ORDER BY ei.name`, [req.params.id, profile.cadre_code]);
    const { rows: pledges } = await pool.query(
        `SELECT pv.regulator, pv.version, pv.title, ps.typed_name, ps.signed_at FROM pledge_signatures ps
         JOIN pledge_versions pv ON pv.id = ps.pledge_version_id WHERE ps.practitioner_id = $1 ORDER BY ps.signed_at DESC`, [req.params.id]);
    await audit(req, 'verification.view_practitioner', 'practitioner', req.params.id);
    const checks = await checksFor(creds.map(c => c.id));
    const { photo_path, photo_pending_path, ...rest } = profile;
    res.json({
        profile: { ...rest, has_photo: !!photo_path, photo_pending: !!photo_pending_path },
        readiness,
        council: PORTALS[profile.regulator] || null,
        credentials: creds.map(c => ({
            ...c, file_path: undefined, label: CREDENTIAL_LABELS[c.type],
            file_type: c.file_path.toLowerCase().endsWith('.pdf') ? 'pdf' : 'image',
            checks: checks[c.id] || [],
            number: c.type === 'national_id' ? (() => { try { return decrypt(c.number); } catch (e) { return '(cannot decrypt)'; } })() : c.number
        })),
        equipment: equipment.map(e => ({ ...e, evidence_path: undefined, has_evidence: !!e.evidence_path })),
        pledges
    });
});

// POST /api/verification/credentials/:id/review  { decision, note, expires_on?, basis? }
// basis (needed to approve a practising licence): 'council' = a council check says it is valid,
// 'document' = the reviewer examined the document itself.
router.post('/credentials/:id/review', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const { v, decision, note } = readDecision(req.body);
    const expires_on = v.date('expires_on', { label: 'Expiry date' });
    const basis = v.oneOf('basis', ['council', 'document'], { label: 'How it was confirmed' });
    v.done();
    const { rows: [c] } = await pool.query('SELECT * FROM credentials WHERE id = $1', [req.params.id]);
    if (!c) throw notFound('Credential not found.');
    const expiry = expires_on || c.expires_on;
    if (decision === 'approved' && c.type === 'practising_licence' && !expiry) throw badRequest('Enter the licence expiry date before approving.');
    if (decision === 'approved' && expiry && new Date(expiry) < new Date(new Date().toDateString())) throw conflict('This document has expired and cannot be approved.');
    if (decision === 'approved' && c.type === 'practising_licence' && !basis) {
        throw badRequest('Please correct the highlighted fields.', { basis: 'Say how the licence was confirmed: with the council, or by examining the document.' });
    }
    await transaction(async db => {
        await db.query(
            `UPDATE credentials SET status = $2, review_note = $3, reviewed_by = $4, reviewed_at = now(),
                    expires_on = COALESCE($5, expires_on), approval_basis = $6 WHERE id = $1`,
            [c.id, decision, note, req.user.id, expires_on, decision === 'approved' ? basis : null]);
        await notify(c.practitioner_id, `${CREDENTIAL_LABELS[c.type]} ${WORDS[decision]}`, note, '/practitioner/credentials', db);
        await audit(req, 'credential.review', 'credential', c.id, { decision, type: c.type, basis }, db);
    });
    res.json({ message: `${CREDENTIAL_LABELS[c.type]} ${WORDS[decision]}.` });
});

// POST /api/verification/credentials/:id/scan  -> read the document again now and compare it with the profile
router.post('/credentials/:id/scan', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const check = await scanCredential(req.params.id);
    if (!check) throw notFound('Credential not found.');
    await audit(req, 'credential.scan', 'credential', req.params.id, { outcome: check.outcome });
    res.json({ check });
});

// POST /api/verification/credentials/:id/council-check
//   {}                                              -> ask the council's register automatically (if connected)
//   { method, outcome, reference, note? }           -> record what the council confirmed to you
//      method:  portal | phone | email | letter | in_person
//      outcome: valid | not_found | expired | suspended
router.post('/credentials/:id/council-check', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const { rows: [c] } = await pool.query('SELECT id, type FROM credentials WHERE id = $1', [req.params.id]);
    if (!c) throw notFound('Credential not found.');
    if (!req.body || !req.body.method) {
        const check = await councilCheck(c.id);
        await audit(req, 'credential.council_check', 'credential', c.id, { method: 'registry', outcome: check.outcome });
        return res.json({ check });
    }
    const v = check(req.body);
    const method = v.oneOf('method', ['portal', 'phone', 'email', 'letter', 'in_person'], { required: true, label: 'How you checked' });
    const outcome = v.oneOf('outcome', ['valid', 'not_found', 'expired', 'suspended'], { required: true, label: 'What the council said' });
    const reference = v.string('reference', { required: true, min: 3, max: 200, label: 'Reference' });
    const note = v.string('note', { max: 1000, label: 'Note' });
    v.done();
    const saved = await recordCouncilCheck(c.id, { outcome, method, reference, note }, req.user.id);
    await audit(req, 'credential.council_check', 'credential', c.id, { method, outcome });
    res.status(201).json({ check: saved, message: 'Council check recorded.' });
});

// POST /api/verification/equipment/:id/review  { decision, note, expires_on? }  (default: valid 12 months)
router.post('/equipment/:id/review', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) throw notFound();
    const { v, decision, note } = readDecision(req.body);
    const expires_on = v.date('expires_on', { label: 'Valid until' });
    v.done();
    const { rows: [e] } = await pool.query(
        'SELECT pe.*, ei.name FROM practitioner_equipment pe JOIN equipment_items ei ON ei.id = pe.item_id WHERE pe.id = $1', [id]);
    if (!e) throw notFound('Equipment record not found.');
    await transaction(async db => {
        await db.query(
            `UPDATE practitioner_equipment SET status = $2::review_status, review_note = $3, reviewed_by = $4, reviewed_at = now(),
                    expires_on = CASE WHEN $2::review_status = 'approved' THEN COALESCE($5::date, (current_date + make_interval(months => $6))::date) ELSE NULL END
             WHERE id = $1`, [id, decision, note, req.user.id, expires_on, config.equipmentValidMonths]);
        await notify(e.practitioner_id, `${e.name} ${WORDS[decision]}`, note, '/practitioner/equipment', db);
        await audit(req, 'equipment.review', 'practitioner_equipment', id, { decision, item: e.name }, db);
    });
    res.json({ message: `${e.name} ${WORDS[decision]}.` });
});

// POST /api/verification/practitioners/:id/review  { decision, note }
// Approving confirms the person matches their council registration. It needs an approved,
// in-date practising licence and an approved national ID first.
router.post('/practitioners/:id/review', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const { v, decision, note } = readDecision(req.body);
    v.done();
    const { rows: [p] } = await pool.query('SELECT user_id, full_name FROM practitioner_profiles WHERE user_id = $1', [req.params.id]);
    if (!p) throw notFound('Practitioner not found.');
    if (decision === 'approved') {
        const { rows: [ok] } = await pool.query(
            `SELECT practitioner_has_current_licence($1) AS licence,
                    EXISTS (SELECT 1 FROM credentials WHERE practitioner_id = $1 AND type = 'national_id' AND status = 'approved') AS nrc`, [p.user_id]);
        if (!ok.licence || !ok.nrc) {
            throw conflict('Approve an in-date practising licence and the national ID before approving the profile.',
                { licence_current: ok.licence, national_id_approved: ok.nrc });
        }
    }
    await transaction(async db => {
        await db.query(
            `UPDATE practitioner_profiles SET verification_status = $2::review_status,
                    verified_at = CASE WHEN $2::review_status = 'approved' THEN now() ELSE NULL END,
                    verified_by = CASE WHEN $2::review_status = 'approved' THEN $3::uuid ELSE NULL END
             WHERE user_id = $1`, [p.user_id, decision, req.user.id]);
        await notify(p.user_id, `Your profile was ${WORDS[decision]}`, note, '/practitioner/profile', db);
        await audit(req, 'practitioner.review', 'practitioner', p.user_id, { decision, note }, db);
    });
    const { rows: [r] } = await pool.query('SELECT approved, bookable FROM practitioner_readiness WHERE practitioner_id = $1', [p.user_id]);
    res.json({ message: `${p.full_name}'s profile ${WORDS[decision]}.`, approved: r.approved, bookable: r.bookable });
});

// POST /api/verification/practitioners/:id/photo  { decision: approved|rejected, note? }
// For a new photo from an already-approved health worker. (A first photo is approved with the profile.)
router.post('/practitioners/:id/photo', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const v = check(req.body);
    const decision = v.oneOf('decision', ['approved', 'rejected'], { required: true, label: 'Decision' });
    const note = v.string('note', { max: 500, required: decision === 'rejected', label: 'Reason for the health worker' });
    v.done();
    const { rows: [p] } = await pool.query('SELECT user_id, full_name, photo_path, photo_pending_path FROM practitioner_profiles WHERE user_id = $1', [req.params.id]);
    if (!p) throw notFound('Practitioner not found.');
    if (!p.photo_pending_path) throw conflict('There is no new photo waiting.');
    await transaction(async db => {
        if (decision === 'approved') {
            await db.query('UPDATE practitioner_profiles SET photo_path = photo_pending_path, photo_pending_path = NULL WHERE user_id = $1', [p.user_id]);
        } else {
            await db.query('UPDATE practitioner_profiles SET photo_pending_path = NULL WHERE user_id = $1', [p.user_id]);
        }
        await notify(p.user_id, decision === 'approved' ? 'Your new profile photo was approved' : 'Your new profile photo was not accepted', note, '/practitioner/profile', db);
        await audit(req, 'practitioner.photo_review', 'practitioner', p.user_id, { decision, note }, db);
    });
    // files no longer used are removed (the approved photo replaced, or the rejected one)
    removeFile(decision === 'approved' ? p.photo_path : p.photo_pending_path);
    res.json({ message: decision === 'approved' ? `${p.full_name}'s new photo approved.` : `${p.full_name}'s new photo rejected.` });
});

// GET /api/verification/files/credential/:id, /files/equipment/:id and /files/photo/:practitionerId
router.get('/files/:kind/:id', async (req, res) => {
    let row;
    if (req.params.kind === 'credential' && isUuid(req.params.id)) {
        ({ rows: [row] } = await pool.query('SELECT file_path AS path FROM credentials WHERE id = $1', [req.params.id]));
    } else if (req.params.kind === 'photo' && isUuid(req.params.id)) {
        // ?which=current for the approved photo; otherwise the photo waiting for review (or the current one)
        ({ rows: [row] } = await pool.query(
            `SELECT CASE WHEN $2 = 'current' THEN photo_path ELSE COALESCE(photo_pending_path, photo_path) END AS path
             FROM practitioner_profiles WHERE user_id = $1`, [req.params.id, req.query.which || '']));
    } else if (req.params.kind === 'equipment' && Number.isInteger(Number(req.params.id))) {
        ({ rows: [row] } = await pool.query('SELECT evidence_path AS path FROM practitioner_equipment WHERE id = $1', [Number(req.params.id)]));
    }
    if (!row || !row.path) throw notFound('File not found.');
    await audit(req, `${req.params.kind}.file_view`, req.params.kind, req.params.id);
    res.sendFile(absolute(row.path));
});

module.exports = router;
