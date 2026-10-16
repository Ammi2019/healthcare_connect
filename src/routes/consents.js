// Consent: a patient (or guardian) lets a practitioner open their patient file.
//   single_visit - tied to one booking; works from a day before the visit to a day after it
//   ongoing      - until the patient withdraws it
// Without consent, the database refuses every read or write of the file
// (can_access_patient_file in db/migrations/005_rules.sql).
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid } = require('../lib/validate');
const { notFound, conflict, forbidden } = require('../lib/errors');
const { audit, notify } = require('../lib/audit');
const { patientIdsFor, resolvePatient } = require('../lib/patients');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('patient', 'practitioner'));

const CONSENT_SQL = `
    SELECT c.id, c.scope, c.booking_id, c.granted_at, c.withdrawn_at,
           c.patient_id, pa.full_name AS patient_name,
           c.practitioner_id, pp.full_name AS practitioner_name, cd.name AS cadre_name,
           b.starts_at AS booking_starts_at, b.status AS booking_status,
           can_access_patient_file(c.practitioner_id, c.patient_id) AS file_open_now
    FROM consents c
    JOIN patients pa ON pa.id = c.patient_id
    JOIN practitioner_profiles pp ON pp.user_id = c.practitioner_id
    JOIN cadres cd ON cd.code = pp.cadre_code
    LEFT JOIN bookings b ON b.id = c.booking_id`;

// GET /api/consents
// Patient: every consent given for the people they act for (including withdrawn ones).
// Practitioner: consents given to them that have not been withdrawn.
router.get('/', async (req, res) => {
    const { rows } = req.user.role === 'practitioner'
        ? await pool.query(CONSENT_SQL + ' WHERE c.practitioner_id = $1 AND c.withdrawn_at IS NULL ORDER BY c.granted_at DESC', [req.user.id])
        : await pool.query(CONSENT_SQL + ' WHERE c.patient_id = ANY($1::uuid[]) ORDER BY c.granted_at DESC', [await patientIdsFor(req.user.id)]);
    res.json({ consents: rows });
});

// POST /api/consents  { practitioner_id, scope: single_visit|ongoing, booking_id? (single_visit), patient_id? }
router.post('/', async (req, res) => {
    if (req.user.role !== 'patient') throw forbidden('Only patients and guardians can give consent.');
    const v = check(req.body);
    const practitionerId = v.string('practitioner_id', { required: true, max: 40, label: 'Practitioner' });
    const scope = v.oneOf('scope', ['single_visit', 'ongoing'], { required: true, label: 'Scope' });
    const bookingId = v.string('booking_id', { max: 40, required: scope === 'single_visit', label: 'Booking' });
    const patientRequested = v.string('patient_id', { max: 40 });
    if (practitionerId && !isUuid(practitionerId)) v.fail('practitioner_id', 'Not a valid practitioner.');
    if (bookingId && !isUuid(bookingId)) v.fail('booking_id', 'Not a valid booking.');
    v.done();
    const patientId = await resolvePatient(req.user.id, patientRequested);
    // The database checks the rest: approved practitioner, booking between the same two people,
    // and that this account may consent for the patient.
    const { rows: [c] } = await pool.query(
        `INSERT INTO consents (patient_id, practitioner_id, scope, booking_id, granted_by)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [patientId, practitionerId, scope, scope === 'single_visit' ? bookingId : null, req.user.id]);
    await audit(req, 'consent.grant', 'patient', patientId, { consent_id: c.id, practitioner_id: practitionerId, scope });
    await notify(practitionerId, scope === 'ongoing' ? 'A patient gave you ongoing access to their file' : 'A patient gave you access to their file for a visit', null, '/practitioner/consents');
    const { rows: [full] } = await pool.query(CONSENT_SQL + ' WHERE c.id = $1', [c.id]);
    res.status(201).json({ consent: full });
});

// POST /api/consents/:id/withdraw
// Access ends immediately. The record stays as history.
router.post('/:id/withdraw', async (req, res) => {
    if (req.user.role !== 'patient') throw forbidden('Only patients and guardians can withdraw consent.');
    if (!isUuid(req.params.id)) throw notFound('Consent not found.');
    const { rows: [c] } = await pool.query('SELECT id, patient_id, practitioner_id, withdrawn_at FROM consents WHERE id = $1', [req.params.id]);
    if (!c || !(await patientIdsFor(req.user.id)).includes(c.patient_id)) throw notFound('Consent not found.');
    if (c.withdrawn_at) throw conflict('This consent was already withdrawn.');
    await pool.query('UPDATE consents SET withdrawn_at = now() WHERE id = $1', [c.id]);
    await audit(req, 'consent.withdraw', 'patient', c.patient_id, { consent_id: c.id, practitioner_id: c.practitioner_id });
    await notify(c.practitioner_id, 'A patient withdrew access to their file', null, '/practitioner/consents');
    res.json({ message: 'Consent withdrawn. The practitioner can no longer open the file.' });
});

module.exports = router;
