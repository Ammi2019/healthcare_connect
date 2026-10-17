// A practitioner reading or updating a patient's file. Works only while the patient's
// authorisation is in force (can_access_patient_file); every view is audited and shows
// up in the patient's own access log.
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid } = require('../lib/validate');
const { notFound, forbidden, badRequest } = require('../lib/errors');
const { audit } = require('../lib/audit');
const { buildPatientFile } = require('../lib/patientFile');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('practitioner'));

// A field sent empty clears it; a field not sent is left as it is
const sent = (req, k) => Object.prototype.hasOwnProperty.call(req.body || {}, k);

const STANDING_FIELDS = ['allergies', 'chronic_conditions', 'current_medicines', 'past_medical', 'past_surgical',
    'obstetric_history', 'family_history', 'social_history', 'immunisations'];

async function requireAccess(req) {
    if (!isUuid(req.params.patientId)) throw notFound('Patient not found.');
    const { rows: [a] } = await pool.query('SELECT can_access_patient_file($1, $2) AS ok', [req.user.id, req.params.patientId]);
    if (!a.ok) throw forbidden('The patient has not authorised you to open their file. Send an access request from your booking with them.');
}

// GET /api/patients/:patientId/file  -> the whole file (signed visits, plus your own drafts)
router.get('/:patientId/file', async (req, res) => {
    await requireAccess(req);
    const file = await buildPatientFile(req.params.patientId, { draftsBy: req.user.id });
    await audit(req, 'file.view', 'patient', req.params.patientId, { by: 'practitioner' });
    res.json({ file });
});

// PUT /api/patients/:patientId/file  { allergies, chronic_conditions, current_medicines, ... }
// The standing history that carries across visits. Only the fields sent are changed.
router.put('/:patientId/file', async (req, res) => {
    await requireAccess(req);
    const v = check(req.body);
    const set = {};
    for (const k of STANDING_FIELDS) if (sent(req, k)) set[k] = v.string(k, { max: 4000 });
    v.done();
    const keys = Object.keys(set);
    if (!keys.length) throw badRequest('Nothing to update.');
    await pool.query(
        `UPDATE patient_files SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')}, updated_by = $${keys.length + 2}
         WHERE patient_id = $1`, [req.params.patientId, ...keys.map(k => set[k]), req.user.id]);
    await audit(req, 'file.update', 'patient', req.params.patientId, { fields: keys });
    res.json({ message: 'Saved.', updated: keys });
});

// PUT /api/patients/:patientId/details  { phone, address_text, home_landmarks, next_of_kin_name, next_of_kin_phone }
// Contact and next-of-kin details. Name, date of birth and sex are identity details: only the patient
// (or an administrator) changes those, so a typing mistake cannot attach a file to the wrong person.
router.put('/:patientId/details', async (req, res) => {
    await requireAccess(req);
    const v = check(req.body);
    const set = {};
    if (sent(req, 'phone')) set.phone = v.phone('phone');
    if (sent(req, 'next_of_kin_phone')) set.next_of_kin_phone = v.phone('next_of_kin_phone');
    for (const k of ['address_text', 'home_landmarks']) if (sent(req, k)) set[k] = v.string(k, { max: 500 });
    if (sent(req, 'next_of_kin_name')) set.next_of_kin_name = v.string('next_of_kin_name', { max: 150 });
    for (const k of ['full_name', 'date_of_birth', 'sex']) if (sent(req, k)) v.fail(k, 'Only the patient can change their name, date of birth or sex.');
    v.done();
    const keys = Object.keys(set);
    if (!keys.length) throw badRequest('Nothing to update.');
    await pool.query(`UPDATE patients SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`,
        [req.params.patientId, ...keys.map(k => set[k])]);
    await audit(req, 'file.details_update', 'patient', req.params.patientId, { fields: keys });
    res.json({ message: 'Saved.', updated: keys });
});

module.exports = router;
