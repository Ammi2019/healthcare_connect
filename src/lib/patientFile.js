// Builds the patient file: who the patient is, their standing history, and every visit
// (encounter) with its vitals, triage, diagnoses and amendments.
// Used by the patient (their own file), the practitioner they authorised, administrators,
// and share links, so all of them see the same record.
const pool = require('../../db/pool');
const { notFound } = require('./errors');
const { loadPrescriptions } = require('./prescriptions');
const { getForm, summarise } = require('./workspace');

/**
 * @param {string} patientId
 * @param {object} [opts]
 * @param {string} [opts.draftsBy] practitioner id whose UNSIGNED encounters should be included
 *                                 (a practitioner sees their own drafts; everyone else sees signed visits only)
 * @returns {Promise<object>} { patient, standing_history, encounters: [...] }
 */
async function buildPatientFile(patientId, { draftsBy = null } = {}) {
    const { rows: [patient] } = await pool.query(
        `SELECT p.id, p.patient_number, p.full_name, p.date_of_birth, p.sex, p.phone, p.address_text, p.home_landmarks,
                p.next_of_kin_name, p.next_of_kin_phone, p.created_at,
                pr.name AS province, d.name AS district, t.name AS town,
                date_part('year', age(p.date_of_birth))::int AS age_years
         FROM patients p LEFT JOIN districts d ON d.id = p.district_id LEFT JOIN provinces pr ON pr.id = d.province_id
         LEFT JOIN towns t ON t.id = p.town_id
         WHERE p.id = $1`, [patientId]);
    if (!patient) throw notFound('Patient not found.');

    const { rows: [standing] } = await pool.query(
        `SELECT f.id, f.allergies, f.chronic_conditions, f.current_medicines, f.past_medical, f.past_surgical, f.obstetric_history,
                f.family_history, f.social_history, f.immunisations, f.updated_at,
                COALESCE(pp.full_name, pa.full_name, CASE u.role WHEN 'admin' THEN 'Administrator' END) AS updated_by_name,
                COALESCE(c.name, CASE u.role WHEN 'patient' THEN 'Patient' WHEN 'admin' THEN 'Administrator' END) AS updated_by_designation
         FROM patient_files f LEFT JOIN users u ON u.id = f.updated_by
         LEFT JOIN practitioner_profiles pp ON pp.user_id = u.id LEFT JOIN cadres c ON c.code = pp.cadre_code
         LEFT JOIN patients pa ON pa.user_id = u.id
         WHERE f.patient_id = $1`, [patientId]);

    const { rows: encounters } = await pool.query(
        `SELECT e.id, e.booking_id, e.encounter_at, e.module_code, m.name AS module_name,
                e.practitioner_id, pp.full_name AS practitioner_name, c.name AS cadre_name,
                e.presenting_complaint, e.history_of_complaint, e.systems_review, e.histories, e.examination,
                e.module_data, e.assessment_notes, e.investigations, e.medications, e.plan, e.referral,
                e.follow_up_on, e.signed_at, e.created_at, e.patient_details, e.examination_notes, e.outcome,
                e.form_id, e.form_values, e.edited_at,
                encounter_open_until(e.encounter_at) AS open_until,
                (e.signed_at IS NULL OR now() < encounter_open_until(e.encounter_at)) AS open,
                (SELECT count(*) FROM encounter_versions v WHERE v.encounter_id = e.id)::int AS versions,
                date_part('year', age(e.encounter_at, (SELECT date_of_birth FROM patients WHERE id = f.patient_id)))::int AS age_at_visit
         FROM encounters e
         JOIN patient_files f ON f.id = e.patient_file_id
         JOIN assessment_modules m ON m.code = e.module_code
         JOIN practitioner_profiles pp ON pp.user_id = e.practitioner_id
         JOIN cadres c ON c.code = pp.cadre_code
         WHERE f.patient_id = $1 AND (e.signed_at IS NOT NULL OR e.practitioner_id = $2)
         ORDER BY e.encounter_at DESC`, [patientId, draftsBy]);

    const ids = encounters.map(e => e.id);
    if (ids.length) {
        const by = async (sql) => {
            const { rows } = await pool.query(sql, [ids]);
            const map = {};
            for (const r of rows) (map[r.encounter_id] = map[r.encounter_id] || []).push(r);
            return map;
        };
        const vitals = await by('SELECT * FROM vitals WHERE encounter_id = ANY($1::uuid[]) ORDER BY recorded_at');
        const triage = await by(`SELECT encounter_id, scale, category, emergency_signs, priority_signs, avpu, notes, recorded_at
                                 FROM triage_assessments WHERE encounter_id = ANY($1::uuid[])`);
        const dx = await by(`SELECT d.encounter_id, d.id, d.icd11_code, d.icd11_title, d.icd10_code, d.icd10_title, d.certainty,
                                    d.is_primary, d.notes, s.stg_edition, s.stg_section, s.stg_page
                             FROM diagnoses d LEFT JOIN stg_links s ON s.id = d.stg_link_id
                             WHERE d.encounter_id = ANY($1::uuid[]) ORDER BY d.is_primary DESC, d.id`);
        const amend = await by(`SELECT a.encounter_id, a.id, a.field, a.new_value, a.reason, a.created_at, u.role AS author_role
                                FROM encounter_amendments a JOIN users u ON u.id = a.author_id
                                WHERE a.encounter_id = ANY($1::uuid[]) ORDER BY a.created_at`);
        for (const e of encounters) {
            e.vitals = (vitals[e.id] || []).map(({ encounter_id, ...v }) => v);
            e.triage = triage[e.id] ? (({ encounter_id, ...t }) => t)(triage[e.id][0]) : null;
            e.diagnoses = (dx[e.id] || []).map(({ encounter_id, ...d }) => d);
            e.amendments = (amend[e.id] || []).map(({ encounter_id, ...a }) => a);
            e.status = e.signed_at ? 'signed' : 'draft';
            // Workspace visits (migration 015): the form's name, and the record in words
            if (e.form_id) {
                const form = getForm(e.form_id);
                e.module_name = form ? form.name : e.module_name;
                e.service_group = form ? form.group : null;
                e.form_summary = summarise(e.form_id, e.form_values || {}, { dob: patient.date_of_birth });
            }
            delete e.form_values;
        }
        // signed prescriptions (and their dispensing) from each visit
        const rxs = await loadPrescriptions(`rx.encounter_id = ANY($1::uuid[]) AND rx.status <> 'draft'`, [ids]);
        for (const e of encounters) e.prescriptions = rxs.filter(r => r.encounter_id === e.id);
    }
    return { patient, standing_history: standing || null, encounters, generated_at: new Date().toISOString() };
}

module.exports = { buildPatientFile };
