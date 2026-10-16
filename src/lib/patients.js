// Which patients a signed-in user may act for: their own patient record, plus anyone
// they are a registered guardian of (a parent booking for a child, a carer for an elder).
const pool = require('../../db/pool');
const { isUuid } = require('./validate');
const { forbidden, notFound } = require('./errors');

/**
 * Ids of every patient this user may act for.
 * @param {string} userId
 * @returns {Promise<string[]>}
 */
async function patientIdsFor(userId) {
    const { rows } = await pool.query(
        `SELECT id FROM patients WHERE user_id = $1
         UNION
         SELECT patient_id FROM patient_guardians WHERE user_id = $1`, [userId]);
    return rows.map(r => r.id);
}

/**
 * Pick the patient a request is about.
 * No patient_id given -> the user's own patient record.
 * A patient_id given  -> must be one the user may act for, otherwise 403.
 * @param {string} userId
 * @param {string|null} requested  patient_id from the request, if any
 * @returns {Promise<string>} the patient id to use
 */
async function resolvePatient(userId, requested) {
    const ids = await patientIdsFor(userId);
    if (!requested) {
        const { rows } = await pool.query('SELECT id FROM patients WHERE user_id = $1', [userId]);
        if (!rows.length) throw notFound('No patient record is linked to this account.');
        return rows[0].id;
    }
    if (!isUuid(requested) || !ids.includes(requested)) throw forbidden('You cannot act for that patient.');
    return requested;
}

module.exports = { patientIdsFor, resolvePatient };
