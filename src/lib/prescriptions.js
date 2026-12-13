// Prescriptions and dispensing records, read the same way by the prescriber, the pharmacist,
// the patient (in their file), administrators and share links.
const bcrypt = require('bcryptjs');
const pool = require('../../db/pool');
const { badRequest } = require('./errors');

// How often, and how many times a day that is (for working out the quantity of tablets)
const FREQUENCIES = {
    OD: { label: 'Once a day', per_day: 1 },
    BD: { label: 'Twice a day', per_day: 2 },
    TDS: { label: 'Three times a day', per_day: 3 },
    QID: { label: 'Four times a day', per_day: 4 },
    NOCTE: { label: 'At night', per_day: 1 },
    WEEKLY: { label: 'Once a week', per_day: 1 / 7 },
    STAT: { label: 'Once, now', per_day: null },
    PRN: { label: 'When required', per_day: null },
};
const OUTCOMES = { dispensed: 'Dispensed in full', partial: 'Partly dispensed', out_of_stock: 'Out of stock', substituted: 'Substituted' };
const CHECKS = {
    prescription_verified: 'Prescription and prescriber verified',
    identity_confirmed: 'Patient identity confirmed',
    allergies_checked: 'Allergies checked',
    interactions_checked: 'Interactions and doses checked',
};
const COUNSELLING = {
    dose_timing: 'Dose and timing', duration: 'Duration / complete the course', side_effects: 'Side effects',
    storage: 'Storage', adherence: 'Adherence and follow-up',
};

/**
 * Suggested quantity for countable forms (tablets, capsules ...): dose x times a day x days.
 * Returns null when it cannot be worked out (liquids, injections, PRN, a dose that is not a number).
 */
function suggestQuantity({ countable, dose, frequency, duration_days }) {
    if (!countable) return null;
    const n = parseFloat(String(dose || '').replace(',', '.'));
    if (!(n > 0)) return null;
    if (frequency === 'STAT') return Math.ceil(n);
    const f = FREQUENCIES[frequency];
    if (!f || !f.per_day || !(duration_days > 0)) return null;
    return Math.ceil(n * f.per_day * duration_days);
}

/** Ask for the signer's password again before a signature (prescribing, dispensing). */
async function confirmPassword(userId, password) {
    const { rows: [u] } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
    if (!password || !u || !(await bcrypt.compare(String(password), u.password_hash))) {
        throw badRequest('Your password is needed to sign.', { password: 'That password is not right.' });
    }
}

const ITEMS_SQL = `
    SELECT pi.id, pi.prescription_id, pi.formulation_id, pi.dose, pi.frequency, pi.duration_days, pi.quantity::float AS quantity, pi.instructions,
           m.name AS medicine, m.category, m.controlled, mf.dosage_form, mf.strength, mf.route, mf.unit, mf.countable,
           COALESCE((SELECT sum(di.quantity) FROM dispensing_items di WHERE di.prescription_item_id = pi.id), 0)::float AS dispensed_quantity
    FROM prescription_items pi
    JOIN medicine_formulations mf ON mf.id = pi.formulation_id
    JOIN medicines m ON m.id = mf.medicine_id
    WHERE pi.prescription_id = ANY($1::uuid[])
    ORDER BY pi.id`;

const DISPENSINGS_SQL = `
    SELECT d.id, d.prescription_id, d.dispensing_number, d.dispensed_at, d.checks, d.counselling, d.notes,
           pp.full_name AS pharmacist_name, c.name AS pharmacist_cadre, pp.registration_number AS pharmacist_registration,
           COALESCE(json_agg(json_build_object(
               'prescription_item_id', di.prescription_item_id, 'outcome', di.outcome, 'quantity', di.quantity::float,
               'batch_number', di.batch_number, 'expiry_date', di.expiry_date, 'substitute', di.substitute,
               'controlled_register_ref', di.controlled_register_ref) ORDER BY di.id) FILTER (WHERE di.id IS NOT NULL), '[]') AS items
    FROM dispensings d
    JOIN practitioner_profiles pp ON pp.user_id = d.pharmacist_id JOIN cadres c ON c.code = pp.cadre_code
    LEFT JOIN dispensing_items di ON di.dispensing_id = d.id
    WHERE d.prescription_id = ANY($1::uuid[])
    GROUP BY d.id, pp.full_name, c.name, pp.registration_number
    ORDER BY d.dispensed_at`;

/**
 * Prescriptions with their items, prescriber, patient and dispensing records.
 * @param {string} where  SQL condition on table alias rx
 * @param {any[]} params
 */
async function loadPrescriptions(where, params) {
    const { rows } = await pool.query(
        `SELECT rx.id, rx.rx_number, rx.encounter_id, rx.patient_id, rx.prescriber_id, rx.status, rx.notes, rx.created_at, rx.signed_at,
                rx.cancelled_at, rx.cancel_reason, e.encounter_at, m.name AS service,
                pp.full_name AS prescriber_name, c.name AS prescriber_cadre, c.regulator AS prescriber_regulator, pp.registration_number AS prescriber_registration,
                p.full_name AS patient_name, p.patient_number, p.sex AS patient_sex, p.date_of_birth AS patient_date_of_birth,
                date_part('year', age(COALESCE(rx.signed_at, now()), p.date_of_birth))::int AS patient_age
         FROM prescriptions rx
         JOIN encounters e ON e.id = rx.encounter_id JOIN assessment_modules m ON m.code = e.module_code
         JOIN practitioner_profiles pp ON pp.user_id = rx.prescriber_id JOIN cadres c ON c.code = pp.cadre_code
         JOIN patients p ON p.id = rx.patient_id
         WHERE ${where}
         ORDER BY COALESCE(rx.signed_at, rx.created_at) DESC`, params);
    if (!rows.length) return [];
    const ids = rows.map(r => r.id);
    const { rows: items } = await pool.query(ITEMS_SQL, [ids]);
    const { rows: disp } = await pool.query(DISPENSINGS_SQL, [ids]);
    const { rows: dx } = await pool.query(
        `SELECT encounter_id, COALESCE(notes, icd10_title, icd11_title) AS text, icd10_code, icd11_code
         FROM diagnoses WHERE encounter_id = ANY($1::uuid[]) ORDER BY is_primary DESC, id`, [rows.map(r => r.encounter_id)]);
    return rows.map(r => ({
        ...r,
        diagnoses: dx.filter(d => d.encounter_id === r.encounter_id).map(({ encounter_id, ...d }) => d),
        items: items.filter(i => i.prescription_id === r.id).map(({ prescription_id, ...i }) => ({
            ...i, frequency_label: FREQUENCIES[i.frequency].label, remaining_quantity: Math.max(0, i.quantity - i.dispensed_quantity),
        })),
        dispensings: disp.filter(d => d.prescription_id === r.id).map(({ prescription_id, ...d }) => d),
    }));
}

module.exports = { FREQUENCIES, OUTCOMES, CHECKS, COUNSELLING, suggestQuantity, confirmPassword, loadPrescriptions };
