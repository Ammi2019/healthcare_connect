// Dispensing, by an approved pharmacist or pharmacy technologist (cadres with can_dispense).
// The pharmacist finds a signed prescription by its number (the patient shows it), sees only
// that prescription (not the rest of the patient's file) plus the patient's recorded allergies,
// does the four checks, records each medicine's outcome, batch and expiry, and signs with their
// password. The database numbers the dispensing record (ZM-DS-YYMMDD-NNNNNN), refuses more than
// was prescribed, expired stock, or a controlled medicine without a register entry, and moves
// the prescription to partially dispensed or dispensed (db/migrations/012_services_and_pharmacy.sql).
//
//   GET  /api/pharmacy/prescriptions/:number
//   POST /api/pharmacy/prescriptions/:number/dispense
//        { password, checks: { prescription_verified, identity_confirmed, allergies_checked, interactions_checked },
//          counselling: [...], notes?, items: [{ item_id, outcome, quantity, batch_number, expiry_date, substitute?, controlled_register_ref? }] }
//   GET  /api/pharmacy/dispensings        -> what I dispensed recently
const express = require('express');
const pool = require('../../db/pool');
const { check, isDate } = require('../lib/validate');
const { badRequest, notFound, conflict, forbidden } = require('../lib/errors');
const { audit, notify, transaction } = require('../lib/audit');
const { OUTCOMES, CHECKS, COUNSELLING, confirmPassword, loadPrescriptions } = require('../lib/prescriptions');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('practitioner'));

// Only cadres that may dispense, and only once approved
router.use(async (req, res, next) => {
    const { rows: [me] } = await pool.query(
        `SELECT c.can_dispense, practitioner_is_approved(pp.user_id) AS approved
         FROM practitioner_profiles pp JOIN cadres c ON c.code = pp.cadre_code WHERE pp.user_id = $1`, [req.user.id]);
    if (!me || !me.can_dispense) throw forbidden('Only pharmacists and pharmacy technologists can dispense.');
    if (!me.approved) throw forbidden('Your account must be approved before you can dispense.');
    next();
});

const NUMBER = /^ZM-RX-\d{6}-\d{6}$/;

/** A signed prescription by its number, with the patient's allergies. 404 for drafts and unknown numbers. */
async function byNumber(raw) {
    const number = String(raw || '').trim().toUpperCase();
    if (!NUMBER.test(number)) throw notFound('No prescription with that number. It looks like ZM-RX-261017-000123.');
    const [rx] = await loadPrescriptions(`rx.rx_number = $1 AND rx.status <> 'draft'`, [number]);
    if (!rx) throw notFound('No prescription with that number. It looks like ZM-RX-261017-000123.');
    const { rows: [f] } = await pool.query('SELECT allergies FROM patient_files WHERE patient_id = $1', [rx.patient_id]);
    return { ...rx, patient_allergies: (f && f.allergies) || null };
}

router.get('/prescriptions/:number', async (req, res) => {
    const rx = await byNumber(req.params.number);
    await audit(req, 'prescription.pharmacy_view', 'patient', rx.patient_id, { rx_number: rx.rx_number });
    res.json({ prescription: rx, outcomes: OUTCOMES, checks: CHECKS, counselling: COUNSELLING });
});

router.post('/prescriptions/:number/dispense', async (req, res) => {
    const rx = await byNumber(req.params.number);
    if (rx.status === 'cancelled') throw conflict('This prescription was cancelled by the prescriber.');
    if (rx.status === 'dispensed') throw conflict('Everything on this prescription has already been dispensed.');
    const body = req.body || {};
    const v = check(body);
    const notes = v.string('notes', { max: 500, label: 'Notes' });
    const checks = {};
    for (const k of Object.keys(CHECKS)) {
        checks[k] = !!(body.checks && body.checks[k] === true);
        if (!checks[k]) v.fail('checks', 'Complete all four pharmacist checks.');
    }
    const counselling = Array.isArray(body.counselling) ? [...new Set(body.counselling.map(String))] : [];
    if (counselling.some(c => !COUNSELLING[c])) v.fail('counselling', `Choose from: ${Object.keys(COUNSELLING).join(', ')}.`);
    const lines = Array.isArray(body.items) ? body.items : [];
    if (!lines.length) v.fail('items', 'Record at least one medicine.');
    const clean = [];
    lines.forEach((l, i) => {
        const key = `items.${i}`;
        const item = rx.items.find(x => String(x.id) === String(l && l.item_id));
        if (!item) { v.fail(key, 'Not a medicine on this prescription.'); return; }
        if (clean.find(c => c.item.id === item.id)) { v.fail(key, 'Listed twice.'); return; }
        if (!(item.remaining_quantity > 0)) { v.fail(key, `${item.medicine} has already been dispensed.`); return; }
        const outcome = OUTCOMES[l.outcome] ? l.outcome : null;
        if (!outcome) { v.fail(key, `${item.medicine}: choose what happened.`); return; }
        const qty = outcome === 'out_of_stock' ? 0 : Number(l.quantity);
        if (outcome !== 'out_of_stock') {
            if (!(qty > 0)) { v.fail(key, `${item.medicine}: how much was given?`); return; }
            if (qty > item.remaining_quantity) { v.fail(key, `${item.medicine}: at most ${item.remaining_quantity} ${item.unit} left to dispense.`); return; }
            if (outcome === 'dispensed' && qty < item.remaining_quantity) { v.fail(key, `${item.medicine}: that is less than prescribed; choose "Partly dispensed".`); return; }
            if (!l.batch_number || !String(l.batch_number).trim()) { v.fail(key, `${item.medicine}: batch number is required.`); return; }
            if (!isDate(l.expiry_date)) { v.fail(key, `${item.medicine}: expiry date is required.`); return; }
            if (l.expiry_date < new Date().toISOString().slice(0, 10)) { v.fail(key, `${item.medicine}: that stock has expired.`); return; }
            if (item.controlled && !(l.controlled_register_ref && String(l.controlled_register_ref).trim())) { v.fail(key, `${item.medicine} is a controlled medicine: enter the register entry.`); return; }
            if (outcome === 'substituted' && !(l.substitute && String(l.substitute).trim())) { v.fail(key, `${item.medicine}: what was given instead?`); return; }
        }
        clean.push({
            item, outcome, quantity: qty,
            batch_number: outcome === 'out_of_stock' ? null : String(l.batch_number).trim().slice(0, 60),
            expiry_date: outcome === 'out_of_stock' ? null : l.expiry_date,
            substitute: outcome === 'substituted' ? String(l.substitute).trim().slice(0, 200) : null,
            controlled_register_ref: l.controlled_register_ref ? String(l.controlled_register_ref).trim().slice(0, 60) : null,
        });
    });
    v.done();
    await confirmPassword(req.user.id, body.password);

    const d = await transaction(async db => {
        const { rows: [d] } = await db.query(
            `INSERT INTO dispensings (dispensing_number, prescription_id, pharmacist_id, checks, counselling, notes)
             VALUES ('pending', $1, $2, $3, $4, $5) RETURNING id, dispensing_number`,
            [rx.id, req.user.id, checks, counselling, notes]);
        for (const c of clean) {
            await db.query(
                `INSERT INTO dispensing_items (dispensing_id, prescription_item_id, outcome, quantity, batch_number, expiry_date, substitute, controlled_register_ref)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
                [d.id, c.item.id, c.outcome, c.quantity, c.batch_number, c.expiry_date, c.substitute, c.controlled_register_ref]);
        }
        await audit(req, 'prescription.dispense', 'patient', rx.patient_id,
            { rx_number: rx.rx_number, dispensing_number: d.dispensing_number, items: clean.map(c => ({ item: c.item.id, outcome: c.outcome, quantity: c.quantity })) }, db);
        return d;
    });
    const after = await byNumber(rx.rx_number);
    const { rows: [p] } = await pool.query('SELECT user_id FROM patients WHERE id = $1', [rx.patient_id]);
    if (p && p.user_id) {
        await notify(p.user_id, `Medicines dispensed (${rx.rx_number})`,
            after.status === 'dispensed' ? 'Everything on your prescription has been given to you.'
                : 'Part of your prescription has been given. Take the same prescription number to a pharmacy for the rest.', '/health-file');
    }
    res.status(201).json({
        dispensing_number: d.dispensing_number, prescription: after,
        message: after.status === 'dispensed' ? `Dispensed. Record ${d.dispensing_number}.` : `Partly dispensed. Record ${d.dispensing_number}. The rest can be dispensed later on the same prescription.`,
    });
});

router.get('/dispensings', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT d.id, d.dispensing_number, d.dispensed_at, rx.rx_number, rx.status, p.full_name AS patient_name, p.patient_number
         FROM dispensings d JOIN prescriptions rx ON rx.id = d.prescription_id JOIN patients p ON p.id = rx.patient_id
         WHERE d.pharmacist_id = $1 ORDER BY d.dispensed_at DESC LIMIT 100`, [req.user.id]);
    res.json({ dispensings: rows });
});

module.exports = router;
