// The patient holds their file. From here a patient (or guardian) can:
//   * read and download the whole file
//   * see who has opened it (practitioners, administrators, share links)
//   * approve or decline practitioners' requests for access
//   * share it with someone outside the platform, and revoke those links
// Add ?patient_id=... to act for someone you are the guardian of.
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid } = require('../lib/validate');
const { notFound, conflict } = require('../lib/errors');
const { audit, notify, transaction } = require('../lib/audit');
const { resolvePatient } = require('../lib/patients');
const { buildPatientFile } = require('../lib/patientFile');
const { readShare, createShare, SHARE_LIST_SQL } = require('../lib/shares');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('patient'));

const patientOf = req => resolvePatient(req.user.id, (req.query && req.query.patient_id) || (req.body && req.body.patient_id) || null);

// GET /api/my-file  -> the full file (signed visits)
router.get('/', async (req, res) => {
    const patientId = await patientOf(req);
    res.json({ file: await buildPatientFile(patientId) });
});

// GET /api/my-file/export  -> the same, as a file to save
router.get('/export', async (req, res) => {
    const patientId = await patientOf(req);
    const file = await buildPatientFile(patientId);
    await audit(req, 'file.export', 'patient', patientId, { by: 'patient' });
    res.set('Content-Disposition', `attachment; filename="patient-file-${new Date().toISOString().slice(0, 10)}.json"`);
    res.json({ format: 'healthcare-connect-patient-file/1', file });
});

// GET /api/my-file/access-log  -> everyone who opened, changed, exported or shared the file
router.get('/access-log', async (req, res) => {
    const patientId = await patientOf(req);
    const { rows } = await pool.query(
        `SELECT a.created_at, a.action, a.details, u.role AS by_role,
                COALESCE(pp.full_name, CASE WHEN u.role = 'admin' THEN 'Administrator' END,
                         CASE WHEN a.actor_id IS NULL THEN 'Share link' END, 'You') AS by_name
         FROM audit_log a
         LEFT JOIN users u ON u.id = a.actor_id
         LEFT JOIN practitioner_profiles pp ON pp.user_id = a.actor_id
         WHERE a.object_type = 'patient' AND a.object_id = $1
         ORDER BY a.created_at DESC LIMIT 500`, [patientId]);
    res.json({ entries: rows });
});

// ---------- Access requests from practitioners ----------
// GET /api/my-file/requests
router.get('/requests', async (req, res) => {
    const patientId = await patientOf(req);
    const { rows } = await pool.query(
        `SELECT r.id, r.status, r.scope_requested, r.reason, r.created_at, r.decided_at, r.booking_id,
                b.starts_at AS booking_starts_at, r.practitioner_id, pp.full_name AS practitioner_name, c.name AS cadre_name
         FROM file_access_requests r
         JOIN bookings b ON b.id = r.booking_id
         JOIN practitioner_profiles pp ON pp.user_id = r.practitioner_id JOIN cadres c ON c.code = pp.cadre_code
         WHERE r.patient_id = $1 ORDER BY (r.status = 'pending') DESC, r.created_at DESC`, [patientId]);
    res.json({ requests: rows });
});

async function loadRequest(req) {
    if (!isUuid(req.params.id)) throw notFound('Request not found.');
    const patientId = await patientOf(req);
    const { rows: [r] } = await pool.query('SELECT * FROM file_access_requests WHERE id = $1 AND patient_id = $2', [req.params.id, patientId]);
    if (!r) throw notFound('Request not found.');
    if (r.status !== 'pending') throw conflict(`This request was already ${r.status}.`);
    return r;
}

// POST /api/my-file/requests/:id/approve  { scope?: single_visit|ongoing }  (defaults to what was asked)
router.post('/requests/:id/approve', async (req, res) => {
    const r = await loadRequest(req);
    const v = check(req.body);
    const scope = v.oneOf('scope', ['single_visit', 'ongoing']) || r.scope_requested;
    v.done();
    await transaction(async db => {
        const { rows: [c] } = await db.query(
            `INSERT INTO consents (patient_id, practitioner_id, scope, booking_id, granted_by) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [r.patient_id, r.practitioner_id, scope, scope === 'single_visit' ? r.booking_id : null, req.user.id]);
        await db.query(
            `UPDATE file_access_requests SET status = 'approved', decided_by = $2, decided_at = now(), consent_id = $3 WHERE id = $1`,
            [r.id, req.user.id, c.id]);
        await notify(r.practitioner_id, 'Access to the patient file approved',
            scope === 'ongoing' ? 'You can open the file until the patient withdraws access.' : 'You can open the file for this visit.',
            `/practitioner/bookings/${r.booking_id}`, db);
        await audit(req, 'consent.grant', 'patient', r.patient_id, { consent_id: c.id, practitioner_id: r.practitioner_id, scope, request_id: r.id }, db);
    });
    res.json({ message: 'Approved. You can withdraw access at any time.' });
});

// POST /api/my-file/requests/:id/decline
router.post('/requests/:id/decline', async (req, res) => {
    const r = await loadRequest(req);
    await pool.query(`UPDATE file_access_requests SET status = 'declined', decided_by = $2, decided_at = now() WHERE id = $1`, [r.id, req.user.id]);
    await notify(r.practitioner_id, 'Access to the patient file declined', null, `/practitioner/bookings/${r.booking_id}`);
    await audit(req, 'consent.decline', 'patient', r.patient_id, { request_id: r.id, practitioner_id: r.practitioner_id });
    res.json({ message: 'Declined.' });
});

// ---------- Sharing outside the platform ----------
// GET /api/my-file/shares  -> every link made for this file, by the patient or an administrator
router.get('/shares', async (req, res) => {
    const patientId = await patientOf(req);
    const { rows } = await pool.query(SHARE_LIST_SQL + ' WHERE s.patient_id = $1 ORDER BY s.created_at DESC', [patientId]);
    res.json({ shares: rows });
});

// POST /api/my-file/shares  { recipient_name, recipient_contact, recipient_organisation?, lawful_basis?, note?,
//                             expires_in_days? (1-90, default 7), max_views? (1-50, default 3) }
// Returns the link ONCE. Send it to the recipient yourself.
router.post('/shares', async (req, res) => {
    const patientId = await patientOf(req);
    const { v, out } = readShare(req.body, 'patient');
    v.done();
    const result = await createShare(patientId, req.user.id, out);
    await audit(req, 'share.create', 'patient', patientId, { share_id: result.share.id, by: 'patient', recipient: out.recipient_name });
    res.status(201).json({ ...result, message: 'Share link created. It is shown only once: copy it now.' });
});

// POST /api/my-file/shares/:id/revoke  -> links you made (links an administrator made are listed but managed by them)
router.post('/shares/:id/revoke', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound('Share not found.');
    const patientId = await patientOf(req);
    const { rowCount } = await pool.query(
        'UPDATE file_shares SET revoked_at = now(), revoked_by = $3 WHERE id = $1 AND patient_id = $2 AND created_by = $3 AND revoked_at IS NULL',
        [req.params.id, patientId, req.user.id]);
    if (!rowCount) throw notFound('Share not found or already revoked.');
    await audit(req, 'share.revoke', 'patient', patientId, { share_id: req.params.id, by: 'patient' });
    res.json({ message: 'Link revoked. It no longer works.' });
});

module.exports = router;
