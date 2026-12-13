// E-prescribing, by the health worker who wrote the assessment (and still has the patient's
// authorisation). A prescription is a draft until signed with the prescriber's password; the
// database then gives it a permanent number (ZM-RX-YYMMDD-NNNNNN) and freezes it
// (db/migrations/012_services_and_pharmacy.sql). The patient sees signed prescriptions in their
// file and can show the number at any pharmacy on the platform.
//
//   POST   /api/prescriptions                    { encounter_id }   -> the draft for that assessment (made if needed)
//   GET    /api/prescriptions?encounter_id=                         -> all prescriptions from that assessment
//   GET    /api/prescriptions/:id
//   POST   /api/prescriptions/:id/items          { formulation_id, dose, frequency, duration_days?, quantity?, instructions? }
//   PUT    /api/prescriptions/:id/items/:itemId  same fields
//   DELETE /api/prescriptions/:id/items/:itemId
//   DELETE /api/prescriptions/:id                (draft only)
//   POST   /api/prescriptions/:id/sign           { password }
//   POST   /api/prescriptions/:id/cancel         { reason }      (signed, nothing dispensed yet)
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid } = require('../lib/validate');
const { badRequest, notFound, conflict, forbidden } = require('../lib/errors');
const { audit, notify } = require('../lib/audit');
const { FREQUENCIES, suggestQuantity, confirmPassword, loadPrescriptions } = require('../lib/prescriptions');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('practitioner'));

/** One of the signed-in practitioner's prescriptions, or 404. */
async function loadOwn(req) {
    if (!isUuid(req.params.id)) throw notFound('Prescription not found.');
    const [rx] = await loadPrescriptions('rx.id = $1 AND rx.prescriber_id = $2', [req.params.id, req.user.id]);
    if (!rx) throw notFound('Prescription not found.');
    return rx;
}
const mustBeDraft = rx => { if (rx.status !== 'draft') throw conflict('This prescription is signed and cannot be changed.'); };

/** Read and check an item; works out the quantity for tablets and capsules when not given. */
async function readItem(body) {
    const v = check(body);
    const formulationId = v.number('formulation_id', { required: true, integer: true, min: 1, label: 'Medicine' });
    const dose = v.string('dose', { required: true, max: 60, label: 'Dose' });
    const frequency = v.oneOf('frequency', Object.keys(FREQUENCIES), { required: true, label: 'Frequency' });
    const days = v.number('duration_days', { integer: true, min: 1, max: 365, label: 'Duration' });
    let quantity = v.number('quantity', { min: 0.01, max: 100000, label: 'Quantity' });
    const instructions = v.string('instructions', { max: 300, label: 'Instructions' });
    if (frequency && !['STAT', 'PRN'].includes(frequency) && !days) v.fail('duration_days', 'How many days?');
    v.done();
    const { rows: [f] } = await pool.query(
        `SELECT mf.id, mf.countable FROM medicine_formulations mf JOIN medicines m ON m.id = mf.medicine_id
         WHERE mf.id = $1 AND mf.active AND m.active`, [formulationId]);
    if (!f) throw badRequest('Please correct the highlighted fields.', { formulation_id: 'Choose a medicine from the formulary.' });
    if (!quantity) quantity = suggestQuantity({ countable: f.countable, dose, frequency, duration_days: days });
    if (!quantity) throw badRequest('Please correct the highlighted fields.', { quantity: 'How much should the pharmacy give?' });
    return { formulation_id: formulationId, dose, frequency, duration_days: days, quantity, instructions };
}

// POST /api/prescriptions  { encounter_id }
router.post('/', async (req, res) => {
    const v = check(req.body);
    const encounterId = v.string('encounter_id', { required: true, max: 40, label: 'Assessment' });
    if (encounterId && !isUuid(encounterId)) v.fail('encounter_id', 'Not a valid assessment.');
    v.done();
    const { rows: [e] } = await pool.query(
        `SELECT e.id, e.practitioner_id, f.patient_id, c.can_prescribe
         FROM encounters e JOIN patient_files f ON f.id = e.patient_file_id
         JOIN practitioner_profiles pp ON pp.user_id = e.practitioner_id JOIN cadres c ON c.code = pp.cadre_code
         WHERE e.id = $1`, [encounterId]);
    if (!e || e.practitioner_id !== req.user.id) throw notFound('Assessment not found.');
    if (!e.can_prescribe) throw forbidden('Your cadre cannot prescribe.');
    const { rows: [draft] } = await pool.query(`SELECT id FROM prescriptions WHERE encounter_id = $1 AND status = 'draft'`, [e.id]);
    let id = draft && draft.id;
    if (!id) {
        const { rows: [rx] } = await pool.query(
            `INSERT INTO prescriptions (encounter_id, patient_id, prescriber_id) VALUES ($1, $2, $3) RETURNING id`, [e.id, e.patient_id, req.user.id]);
        id = rx.id;
        await audit(req, 'prescription.start', 'patient', e.patient_id, { prescription_id: id, encounter_id: e.id });
    }
    const [rx] = await loadPrescriptions('rx.id = $1', [id]);
    res.status(draft ? 200 : 201).json({ prescription: rx });
});

// GET /api/prescriptions?encounter_id=
router.get('/', async (req, res) => {
    const encounterId = String((req.query && req.query.encounter_id) || '');
    if (!isUuid(encounterId)) throw badRequest('Give the assessment (encounter_id).');
    res.json({ prescriptions: await loadPrescriptions('rx.encounter_id = $1 AND rx.prescriber_id = $2', [encounterId, req.user.id]) });
});

router.get('/:id', async (req, res) => res.json({ prescription: await loadOwn(req) }));

router.post('/:id/items', async (req, res) => {
    const rx = await loadOwn(req);
    mustBeDraft(rx);
    const it = await readItem(req.body);
    await pool.query(
        `INSERT INTO prescription_items (prescription_id, formulation_id, dose, frequency, duration_days, quantity, instructions)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [rx.id, it.formulation_id, it.dose, it.frequency, it.duration_days, it.quantity, it.instructions]);
    res.status(201).json({ prescription: (await loadPrescriptions('rx.id = $1', [rx.id]))[0] });
});

router.put('/:id/items/:itemId', async (req, res) => {
    const rx = await loadOwn(req);
    mustBeDraft(rx);
    if (!rx.items.find(i => String(i.id) === String(req.params.itemId))) throw notFound('Item not found.');
    const it = await readItem(req.body);
    await pool.query(
        `UPDATE prescription_items SET formulation_id = $2, dose = $3, frequency = $4, duration_days = $5, quantity = $6, instructions = $7
         WHERE id = $1`, [req.params.itemId, it.formulation_id, it.dose, it.frequency, it.duration_days, it.quantity, it.instructions]);
    res.json({ prescription: (await loadPrescriptions('rx.id = $1', [rx.id]))[0] });
});

router.delete('/:id/items/:itemId', async (req, res) => {
    const rx = await loadOwn(req);
    mustBeDraft(rx);
    if (!rx.items.find(i => String(i.id) === String(req.params.itemId))) throw notFound('Item not found.');
    await pool.query('DELETE FROM prescription_items WHERE id = $1', [req.params.itemId]);
    res.json({ prescription: (await loadPrescriptions('rx.id = $1', [rx.id]))[0] });
});

router.delete('/:id', async (req, res) => {
    const rx = await loadOwn(req);
    mustBeDraft(rx);
    await pool.query('DELETE FROM prescriptions WHERE id = $1', [rx.id]);
    res.json({ message: 'Draft prescription deleted.' });
});

// POST /api/prescriptions/:id/sign  { password }
router.post('/:id/sign', async (req, res) => {
    const rx = await loadOwn(req);
    mustBeDraft(rx);
    if (!rx.items.length) throw badRequest('Add at least one medicine before signing.');
    await confirmPassword(req.user.id, req.body && req.body.password);
    await pool.query(`UPDATE prescriptions SET status = 'signed' WHERE id = $1`, [rx.id]);
    const [signed] = await loadPrescriptions('rx.id = $1', [rx.id]);
    await audit(req, 'prescription.sign', 'patient', rx.patient_id, { prescription_id: rx.id, rx_number: signed.rx_number, items: signed.items.length });
    const { rows: [p] } = await pool.query('SELECT user_id FROM patients WHERE id = $1', [rx.patient_id]);
    if (p && p.user_id) {
        await notify(p.user_id, `New prescription ${signed.rx_number}`,
            `${signed.prescriber_name} prescribed ${signed.items.length} medicine(s). Show this number at the pharmacy.`, '/health-file');
    }
    res.json({ prescription: signed, message: `Signed. Prescription number ${signed.rx_number}.` });
});

// POST /api/prescriptions/:id/cancel  { reason }
router.post('/:id/cancel', async (req, res) => {
    const rx = await loadOwn(req);
    if (rx.status === 'draft') throw conflict('This is a draft: delete it instead.');
    const v = check(req.body);
    const reason = v.string('reason', { required: true, min: 5, max: 500, label: 'Reason' });
    v.done();
    await pool.query(`UPDATE prescriptions SET status = 'cancelled', cancelled_at = now(), cancel_reason = $2 WHERE id = $1`, [rx.id, reason]);
    await audit(req, 'prescription.cancel', 'patient', rx.patient_id, { prescription_id: rx.id, rx_number: rx.rx_number });
    res.json({ prescription: (await loadPrescriptions('rx.id = $1', [rx.id]))[0], message: 'Prescription cancelled.' });
});

module.exports = router;
