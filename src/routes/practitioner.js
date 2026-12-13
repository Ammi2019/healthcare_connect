// A practitioner's own area: profile, credentials, confidentiality pledge, equipment,
// weekly availability and "what do I still need to do?" (readiness).
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid, inZambia } = require('../lib/validate');
const { badRequest, notFound, conflict } = require('../lib/errors');
const { audit, transaction } = require('../lib/audit');
const { encrypt, decrypt, mask } = require('../lib/crypto');
const { requireAuth, requireRole } = require('../middleware/auth');
const { uploader, absolute, removeFile } = require('../middleware/upload');
const { scanInBackground, checksFor } = require('../lib/credentialChecks');

const router = express.Router();
router.use(requireAuth, requireRole('practitioner'));

const CREDENTIAL_TYPES = ['practising_licence', 'registration_certificate', 'qualification', 'national_id', 'indemnity_cover'];
const CREDENTIAL_LABELS = {
    practising_licence: 'Practising licence', registration_certificate: 'Registration certificate',
    qualification: 'Qualification', national_id: 'National ID (NRC)', indemnity_cover: 'Indemnity cover'
};

/** The signed-in practitioner's profile with cadre name and regulator. 404 if none exists. */
async function myProfile(userId) {
    const { rows } = await pool.query(
        `SELECT p.*, c.name AS cadre_name, c.regulator, c.staff_group, c.can_prescribe, c.can_dispense FROM practitioner_profiles p
         JOIN cadres c ON c.code = p.cadre_code WHERE p.user_id = $1`, [userId]);
    if (!rows.length) throw notFound('No practitioner profile is linked to this account.');
    return rows[0];
}

/**
 * What is still missing before the practitioner can be approved and booked.
 * Starts from the practitioner_readiness view (database) and turns it into a to-do list:
 *   next_steps: [{ step, text, waiting?, items? }]
 * "waiting: true" means the practitioner has done their part and a verifier must act.
 */
async function readiness(userId) {
    const { rows: [r] } = await pool.query('SELECT * FROM practitioner_readiness WHERE practitioner_id = $1', [userId]);
    const steps = [];
    const { rows: [me] } = await pool.query(
        `SELECT u.email, pp.photo_path, pp.photo_pending_path FROM users u JOIN practitioner_profiles pp ON pp.user_id = u.id WHERE u.id = $1`, [userId]);
    if (!me.email) steps.push({ step: 'add_email', text: 'Add your email address. Health workers must have one.' });
    if (!me.photo_path && !me.photo_pending_path) steps.push({ step: 'add_photo', text: 'Add a profile photo: a clear photo of your face. Patients see it when they book.' });
    else if (me.photo_pending_path && r.verification_status === 'approved') steps.push({ step: 'photo_review', text: 'Your new profile photo is waiting for a verifier. Patients see your previous photo until then.', waiting: true });
    const { rows: creds } = await pool.query(
        `SELECT type, status FROM credentials WHERE practitioner_id = $1 ORDER BY created_at DESC`, [userId]);
    const latest = t => creds.find(c => c.type === t);
    // Staff without a council (records / front desk) have no practising licence
    for (const t of r.regulator ? ['practising_licence', 'national_id'] : ['national_id']) {
        const c = latest(t);
        if (!c) steps.push({ step: 'upload_' + t, text: `Upload your ${t === 'national_id' ? 'national ID (NRC)' : CREDENTIAL_LABELS[t].toLowerCase()}.` });
        else if (c.status === 'pending') steps.push({ step: 'review_' + t, text: `${CREDENTIAL_LABELS[t]} is waiting for a verifier.`, waiting: true });
        else if (c.status !== 'approved') steps.push({ step: 'fix_' + t, text: `${CREDENTIAL_LABELS[t]} was ${c.status.replace('_', ' ')}. Upload a new one.` });
    }
    if (!r.pledge_signed) {
        const { rows: pv } = await pool.query(
            `SELECT 1 FROM pledge_versions WHERE regulator = $1 AND status = 'active' LIMIT 1`, [r.regulator || 'STAFF']);
        steps.push(pv.length
            ? { step: 'sign_pledge', text: 'Read and sign the confidentiality pledge.' }
            : { step: 'pledge_unavailable', text: `The ${r.regulator} pledge is not published on the platform yet, so ${r.regulator} practitioners cannot be approved for now.`, waiting: true });
    }
    if (r.verification_status !== 'approved') {
        steps.push({ step: 'profile_review', text: r.verification_status === 'pending' ? 'A verifier will review your profile once your documents are approved.' : `Your profile was marked "${r.verification_status.replace('_', ' ')}". Check your notifications.`, waiting: r.verification_status === 'pending' });
    }
    const { rows: missing } = await pool.query(
        `SELECT ei.name, pe.status FROM practitioner_profiles pp
         JOIN equipment_requirements er ON er.cadre_code = pp.cadre_code AND er.level = 'essential'
         JOIN equipment_items ei ON ei.id = er.item_id AND ei.active
         LEFT JOIN practitioner_equipment pe ON pe.practitioner_id = pp.user_id AND pe.item_id = ei.id
         WHERE pp.user_id = $1 AND (pe.id IS NULL OR pe.status <> 'approved' OR pe.expires_on < current_date)
         ORDER BY ei.name`, [userId]);
    const toAdd = missing.filter(m => !m.status || ['rejected', 'expired', 'more_info'].includes(m.status)).map(m => m.name);
    const waitingEq = missing.filter(m => m.status === 'pending').map(m => m.name);
    if (toAdd.length) steps.push({ step: 'add_equipment', text: `Add photo evidence for: ${toAdd.join(', ')}.`, items: toAdd });
    if (waitingEq.length) steps.push({ step: 'equipment_review', text: `Equipment waiting for a verifier: ${waitingEq.join(', ')}.`, items: waitingEq, waiting: true });
    return { ...r, next_steps: steps };
}

// ---------- Profile ----------
// GET /api/practitioner/profile  -> { profile, readiness }
router.get('/profile', async (req, res) => {
    const { photo_path, photo_pending_path, ...profile } = await myProfile(req.user.id);
    res.json({ profile: { ...profile, has_photo: !!photo_path, photo_pending: !!photo_pending_path }, readiness: await readiness(req.user.id) });
});

// PUT /api/practitioner/profile  { bio, specialties, languages, practice_address, latitude, longitude,
//   service_radius_km, offers_*_visits, consultation_fee, full_name?, registration_number? }
// Only the fields sent are changed. Name and registration number lock once a verifier approves them.
router.put('/profile', async (req, res) => {
    const current = await myProfile(req.user.id);
    const v = check(req.body);
    const fields = {
        bio: v.string('bio', { max: 2000 }),
        specialties: v.list('specialties'),
        languages: v.list('languages', { max: 10, itemMax: 40 }),
        practice_address: v.string('practice_address', { max: 300 }),
        latitude: v.number('latitude', { min: -90, max: 90 }),
        longitude: v.number('longitude', { min: -180, max: 180 }),
        service_radius_km: v.number('service_radius_km', { min: 0.5, max: 100, label: 'Distance for nearby requests' }),
        notify_nearby: v.bool('notify_nearby'),
        offers_clinic_visits: v.bool('offers_clinic_visits'),
        offers_home_visits: v.bool('offers_home_visits'),
        offers_teleconsult: v.bool('offers_teleconsult'),
        consultation_fee: v.number('consultation_fee', { min: 0, max: 100000 })
    };
    // Identity fields are fixed once a verifier has approved them
    const identity = {
        full_name: v.string('full_name', { max: 150, min: 2 }),
        registration_number: v.string('registration_number', { max: 60 })
    };
    if ((v.has('latitude') || v.has('longitude')) && (fields.latitude === null) !== (fields.longitude === null)) {
        v.fail('latitude', 'Give both latitude and longitude.');
    } else if (fields.latitude !== null && !inZambia(fields.latitude, fields.longitude)) {
        v.fail('latitude', 'Your practice location must be in Zambia.');
    }
    v.done();
    const identityChanged = (identity.full_name && identity.full_name !== current.full_name) ||
        (identity.registration_number && identity.registration_number !== current.registration_number);
    if (current.verification_status === 'approved' && identityChanged) {
        throw conflict('Your name and registration number are verified. Contact support to change them.');
    }
    const updates = { ...fields, ...identity };
    const keys = Object.keys(updates).filter(k => updates[k] !== null);
    if (!keys.length) throw badRequest('Nothing to update.');
    await pool.query(
        `UPDATE practitioner_profiles SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE user_id = $1`,
        [req.user.id, ...keys.map(k => updates[k])]);
    await audit(req, 'practitioner.profile_update', 'practitioner', req.user.id, { fields: keys });
    res.json({ profile: await myProfile(req.user.id) });
});

// GET /api/practitioner/home  -> everything the staff home / profile screen shows, in one request:
//   profile, readiness (to-do list), and today's numbers (bookings, my patients, nearby requests,
//   unread notifications, drafts to finish)
router.get('/home', async (req, res) => {
    const { photo_path, photo_pending_path, ...profile } = await myProfile(req.user.id);
    const { rows: [n] } = await pool.query(
        `SELECT
            (SELECT count(*) FROM bookings WHERE practitioner_id = $1 AND status IN ('confirmed', 'in_progress')
               AND (starts_at AT TIME ZONE 'Africa/Lusaka')::date = (now() AT TIME ZONE 'Africa/Lusaka')::date)::int AS today,
            (SELECT count(*) FROM bookings WHERE practitioner_id = $1 AND status = 'requested')::int AS waiting_confirmation,
            (SELECT count(*) FROM care_relationships WHERE staff_id = $1)::int AS my_patients,
            (SELECT count(*) FROM care_relationships WHERE staff_id = $1 AND last_seen_at > now() - interval '30 days')::int AS seen_30_days,
            (SELECT count(*) FROM encounters WHERE practitioner_id = $1 AND signed_at IS NULL)::int AS drafts,
            (SELECT count(*) FROM notifications WHERE user_id = $1 AND read_at IS NULL)::int AS unread`, [req.user.id]);
    const { rows: recent } = await pool.query(
        `SELECT p.id, p.full_name, p.patient_number, p.sex, date_part('year', age(p.date_of_birth))::int AS age_years, cr.last_seen_at
         FROM care_relationships cr JOIN patients p ON p.id = cr.patient_id
         WHERE cr.staff_id = $1 ORDER BY cr.last_seen_at DESC LIMIT 5`, [req.user.id]);
    res.json({
        profile: { ...profile, has_photo: !!photo_path, photo_pending: !!photo_pending_path },
        readiness: await readiness(req.user.id),
        counts: n,
        recent_patients: recent
    });
});

// GET /api/practitioner/readiness  -> the to-do list described above
router.get('/readiness', async (req, res) => res.json(await readiness(req.user.id)));

// ---------- Credentials ----------
const credentialRow = (c, checks = []) => ({
    id: c.id, type: c.type, label: CREDENTIAL_LABELS[c.type], issuer: c.issuer, issued_on: c.issued_on, expires_on: c.expires_on,
    number: c.type === 'national_id' ? mask(safeDecrypt(c.number)) : c.number,
    status: c.status, review_note: c.review_note, reviewed_at: c.reviewed_at, created_at: c.created_at,
    scan: scanSummary(checks.find(ch => ch.kind === 'scan'))
});

// What the automatic reading of the document found, for the worker: so a wrong file, an expired
// licence or a typo can be fixed before a reviewer sees it. Never the text itself.
function scanSummary(ch) {
    if (!ch) return null;
    return {
        outcome: ch.outcome, checked_at: ch.created_at, hint: ch.details.hint || null,
        checks: (ch.details.checks || []).map(({ field, label, found, ok }) => ({ field, label, found: field === 'number' ? null : found, ok }))
    };
}
const safeDecrypt = v => { try { return decrypt(v); } catch (e) { return null; } };

// GET /api/practitioner/credentials  -> my documents (NRC number masked)
router.get('/credentials', async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM credentials WHERE practitioner_id = $1 ORDER BY created_at DESC', [req.user.id]);
    const checks = await checksFor(rows.map(r => r.id));
    res.json({ credentials: rows.map(r => credentialRow(r, checks[r.id])) });
});

// POST /api/practitioner/credentials  (multipart: file + type, number, issuer, issued_on, expires_on)
router.post('/credentials', uploader('credentials'), async (req, res) => {
    try {
        await myProfile(req.user.id);
        const v = check(req.body);
        const type = v.oneOf('type', CREDENTIAL_TYPES, { required: true, label: 'Document type' });
        const number = v.string('number', { max: 80, required: type === 'national_id' || type === 'practising_licence', label: 'Document number' });
        const issuer = v.string('issuer', { max: 150 });
        const issued_on = v.date('issued_on', { notFuture: true, label: 'Issue date' });
        const expires_on = v.date('expires_on', { required: type === 'practising_licence', label: 'Expiry date' });
        if (type === 'national_id' && number && !/^\d{6}\/\d{2}\/\d$/.test(number)) v.fail('number', 'NRC number must look like 123456/78/1.');
        if (expires_on && expires_on < new Date().toISOString().slice(0, 10)) v.fail('expires_on', 'This document has already expired.');
        if (issued_on && expires_on && expires_on <= issued_on) v.fail('expires_on', 'Expiry date must be after the issue date.');
        v.done();
        const { rows: [c] } = await pool.query(
            `INSERT INTO credentials (practitioner_id, type, number, issuer, issued_on, expires_on, file_path)
             VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
            [req.user.id, type, type === 'national_id' ? encrypt(number) : number, issuer, issued_on, expires_on, req.file.relativePath]);
        await audit(req, 'credential.upload', 'credential', c.id, { type });
        scanInBackground(c.id);   // read the document and compare it with the profile, for the reviewer
        res.status(201).json({ credential: credentialRow(c), message: 'Uploaded. It is being read automatically, then a verifier will review it.' });
    } catch (err) {
        removeFile(req.file.relativePath);   // never keep a file for a record that was not saved
        throw err;
    }
});

// GET /api/practitioner/credentials/:id/file  -> download one of MY documents
router.get('/credentials/:id/file', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const { rows } = await pool.query('SELECT file_path FROM credentials WHERE id = $1 AND practitioner_id = $2', [req.params.id, req.user.id]);
    if (!rows.length) throw notFound();
    res.sendFile(absolute(rows[0].file_path));
});

// ---------- Profile photo ----------
// PUT /api/practitioner/photo  (multipart: file = a JPEG or PNG photo of your face)
// The new photo waits for a verifier (approving the profile approves it too). Until then patients
// keep seeing the previous approved photo, if any.
router.put('/photo', uploader('photos', { images: true }), async (req, res) => {
    try {
        await myProfile(req.user.id);
        const { rows: [old] } = await pool.query(
            `UPDATE practitioner_profiles p SET photo_pending_path = $2, photo_updated_at = now()
             FROM practitioner_profiles o WHERE p.user_id = $1 AND o.user_id = p.user_id
             RETURNING o.photo_pending_path AS replaced, p.verification_status`, [req.user.id, req.file.relativePath]);
        if (old.replaced) removeFile(old.replaced);   // an earlier photo that was never approved
        await audit(req, 'practitioner.photo_upload', 'practitioner', req.user.id);
        res.json({
            message: old.verification_status === 'approved'
                ? 'Photo uploaded. A verifier will check it; patients see your previous photo until then.'
                : 'Photo uploaded. It is checked together with your profile.'
        });
    } catch (err) {
        removeFile(req.file.relativePath);
        throw err;
    }
});

// GET /api/practitioner/photo?which=current|pending  -> my own photo
router.get('/photo', async (req, res) => {
    const { rows: [p] } = await pool.query('SELECT photo_path, photo_pending_path FROM practitioner_profiles WHERE user_id = $1', [req.user.id]);
    const path = p && (req.query.which === 'current' ? p.photo_path : p.photo_pending_path || p.photo_path);
    if (!path) throw notFound('No photo yet.');
    res.set('Cache-Control', 'private, no-cache');
    res.sendFile(absolute(path));
});

// ---------- Confidentiality pledge ----------
async function currentPledge(regulator) {
    const { rows } = await pool.query(
        `SELECT id, regulator, version, title, body, source_reference, effective_from FROM pledge_versions
         WHERE regulator = $1 AND status = 'active' ORDER BY version DESC LIMIT 1`, [regulator]);
    return rows[0] || null;
}

// GET /api/practitioner/pledge  -> the current pledge for my council and whether I have signed it
router.get('/pledge', async (req, res) => {
    const p = await myProfile(req.user.id);
    const pledge = await currentPledge(p.regulator || 'STAFF');
    if (!pledge) return res.json({ pledge: null, signed: false, message: `The ${p.regulator} pledge is not available yet.` });
    const { rows } = await pool.query('SELECT typed_name, signed_at FROM pledge_signatures WHERE practitioner_id = $1 AND pledge_version_id = $2', [req.user.id, pledge.id]);
    res.json({ pledge, signed: rows.length > 0, signature: rows[0] || null, sign_as: p.full_name });
});

// POST /api/practitioner/pledge/sign  { pledge_version_id, typed_name, agree: true }
router.post('/pledge/sign', async (req, res) => {
    const p = await myProfile(req.user.id);
    const pledge = await currentPledge(p.regulator || 'STAFF');
    if (!pledge) throw conflict(`The ${p.regulator} pledge is not published on the platform yet, so it cannot be signed.`);
    const v = check(req.body);
    const versionId = v.number('pledge_version_id', { required: true, integer: true, min: 1, label: 'Pledge version' });
    const typed = v.string('typed_name', { required: true, max: 150, label: 'Your full name' });
    if (v.bool('agree') !== true) v.fail('agree', 'Tick the box to confirm you agree to the pledge.');
    if (typed && typed.replace(/\s+/g, ' ').toLowerCase() !== p.full_name.replace(/\s+/g, ' ').trim().toLowerCase()) {
        v.fail('typed_name', `Type your name exactly as registered: ${p.full_name}.`);
    }
    v.done();
    if (versionId !== pledge.id) throw conflict('A newer version of the pledge is available. Please read it again before signing.');
    await pool.query(
        `INSERT INTO pledge_signatures (practitioner_id, pledge_version_id, typed_name, ip, user_agent) VALUES ($1, $2, $3, $4, $5)`,
        [req.user.id, pledge.id, typed, req.ip || null, req.get('user-agent') || null]);
    await audit(req, 'pledge.sign', 'pledge_version', pledge.id, { regulator: p.regulator, version: pledge.version });
    res.status(201).json({ message: 'Thank you. Your signed pledge has been recorded.' });
});

// ---------- Equipment ----------
// GET /api/practitioner/equipment  -> my cadre's checklist with the status of each item
router.get('/equipment', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT ei.id AS item_id, ei.code, ei.name, ei.needs_serial_or_calibration, er.level,
                pe.id AS record_id, pe.status, pe.serial_number, pe.calibration_date, pe.expires_on, pe.review_note,
                (pe.evidence_path IS NOT NULL) AS has_evidence
         FROM practitioner_profiles pp
         JOIN equipment_requirements er ON er.cadre_code = pp.cadre_code
         JOIN equipment_items ei ON ei.id = er.item_id AND ei.active
         LEFT JOIN practitioner_equipment pe ON pe.practitioner_id = pp.user_id AND pe.item_id = ei.id
         WHERE pp.user_id = $1
         ORDER BY er.level, ei.name`, [req.user.id]);
    res.json({ equipment: rows });
});

// PUT /api/practitioner/equipment/:itemId  (multipart: file = photo, serial_number, calibration_date)
router.put('/equipment/:itemId', uploader('equipment', { required: false }), async (req, res) => {
    try {
        const itemId = Number(req.params.itemId);
        const { rows: [item] } = await pool.query(
            `SELECT ei.id, ei.name, ei.needs_serial_or_calibration FROM equipment_items ei
             JOIN equipment_requirements er ON er.item_id = ei.id
             JOIN practitioner_profiles pp ON pp.cadre_code = er.cadre_code AND pp.user_id = $2
             WHERE ei.id = $1 AND ei.active`, [Number.isInteger(itemId) ? itemId : 0, req.user.id]);
        if (!item) throw notFound('That equipment item is not on the checklist for your cadre.');
        const { rows: [existing] } = await pool.query('SELECT * FROM practitioner_equipment WHERE practitioner_id = $1 AND item_id = $2', [req.user.id, item.id]);
        const v = check(req.body);
        const serial = v.string('serial_number', { max: 80, label: 'Serial number' });
        const calibration = v.date('calibration_date', { notFuture: true, label: 'Calibration date' });
        if (!req.file && !(existing && existing.evidence_path)) v.fail('file', 'Add a clear photo of the item.');
        if (item.needs_serial_or_calibration && !serial && !calibration && !(existing && (existing.serial_number || existing.calibration_date))) {
            v.fail('serial_number', `${item.name} needs a serial number or a calibration date.`);
        }
        v.done();
        const evidence = req.file ? req.file.relativePath : existing.evidence_path;
        // Any change sends the item back for review
        const { rows: [row] } = await pool.query(
            `INSERT INTO practitioner_equipment (practitioner_id, item_id, evidence_path, serial_number, calibration_date, status)
             VALUES ($1, $2, $3, $4, $5, 'pending')
             ON CONFLICT (practitioner_id, item_id) DO UPDATE SET
                 evidence_path = EXCLUDED.evidence_path,
                 serial_number = COALESCE(EXCLUDED.serial_number, practitioner_equipment.serial_number),
                 calibration_date = COALESCE(EXCLUDED.calibration_date, practitioner_equipment.calibration_date),
                 status = 'pending', reviewed_by = NULL, reviewed_at = NULL, review_note = NULL, expires_on = NULL
             RETURNING id, item_id, status`, [req.user.id, item.id, evidence, serial, calibration]);
        if (req.file && existing && existing.evidence_path && existing.evidence_path !== evidence) removeFile(existing.evidence_path);
        await audit(req, 'equipment.submit', 'practitioner_equipment', row.id, { item: item.name });
        res.json({ equipment: row, message: `${item.name} submitted for review.` });
    } catch (err) {
        if (req.file) removeFile(req.file.relativePath);
        throw err;
    }
});

// ---------- Weekly availability ----------
// GET /api/practitioner/availability  -> my weekly time slots
router.get('/availability', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT weekday, to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time, slot_minutes
         FROM availability_slots WHERE practitioner_id = $1 ORDER BY weekday, start_time`, [req.user.id]);
    res.json({ slots: rows });
});

// PUT /api/practitioner/availability  { slots: [{ weekday: 1, start_time: "08:00", end_time: "12:00", slot_minutes: 30 }] }
router.put('/availability', async (req, res) => {
    const slots = Array.isArray(req.body && req.body.slots) ? req.body.slots : null;
    if (!slots || slots.length > 50) throw badRequest('Send a list of up to 50 weekly time slots.');
    const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
    const clean = slots.map((s, i) => {
        const w = Number(s.weekday), m = s.slot_minutes === undefined ? 30 : Number(s.slot_minutes);
        if (!Number.isInteger(w) || w < 0 || w > 6) throw badRequest(`Slot ${i + 1}: weekday must be 0 (Sunday) to 6 (Saturday).`);
        if (!TIME.test(s.start_time || '') || !TIME.test(s.end_time || '') || s.end_time <= s.start_time) throw badRequest(`Slot ${i + 1}: give start and end times like 08:00 and 12:00, end after start.`);
        if (!Number.isInteger(m) || m < 5 || m > 240) throw badRequest(`Slot ${i + 1}: slot length must be 5 to 240 minutes.`);
        return { weekday: w, start_time: s.start_time, end_time: s.end_time, slot_minutes: m };
    }).sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time));
    for (let i = 1; i < clean.length; i++) {
        if (clean[i].weekday === clean[i - 1].weekday && clean[i].start_time < clean[i - 1].end_time) {
            throw badRequest('Two of your time slots overlap on the same day.');
        }
    }
    await transaction(async db => {
        await db.query('DELETE FROM availability_slots WHERE practitioner_id = $1', [req.user.id]);
        for (const s of clean) {
            await db.query('INSERT INTO availability_slots (practitioner_id, weekday, start_time, end_time, slot_minutes) VALUES ($1, $2, $3, $4, $5)',
                [req.user.id, s.weekday, s.start_time, s.end_time, s.slot_minutes]);
        }
    });
    await audit(req, 'practitioner.availability_update', 'practitioner', req.user.id, { slots: clean.length });
    res.json({ slots: clean });
});

module.exports = router;
module.exports.CREDENTIAL_LABELS = CREDENTIAL_LABELS;
