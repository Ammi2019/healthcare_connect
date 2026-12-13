// Assessment modules (modelled on SmartCare Pro): load a module, check it suits the patient,
// and validate the module's own fields. Field lists live in the assessment_modules table
// (db/seeds/002_assessment_modules.sql), so the clinical team changes them as data.
const pool = require('../../db/pool');
const { badRequest } = require('./errors');
const { isDate } = require('./validate');

/** Load an active module, or throw 400. */
async function loadModule(code) {
    const { rows: [m] } = await pool.query('SELECT * FROM assessment_modules WHERE code = $1 AND active', [code]);
    if (!m) throw badRequest('Please correct the highlighted fields.', { module_code: 'Choose a module from the list.' });
    return m;
}

// 0.17 years -> "2 months", 5 -> "5 years"
const ageText = y => (Number(y) < 1 ? `${Math.round(Number(y) * 12)} months` : `${Number(y)} years`);

/**
 * Check the module fits the patient (sex and age limits). Returns an error message or null.
 * @param {object} m        module row
 * @param {{ sex: string, age_years: number|null }} patient
 */
function moduleFitsPatient(m, patient) {
    if (m.sex !== 'any' && patient.sex !== m.sex) return `${m.name} is for ${m.sex} patients.`;
    if (patient.age_years !== null && patient.age_years !== undefined) {
        if (m.min_age_years !== null && patient.age_years < Number(m.min_age_years)) return `${m.name} is for patients aged ${ageText(m.min_age_years)} and over.`;
        if (m.max_age_years !== null && patient.age_years >= Number(m.max_age_years)) return `${m.name} is for patients under ${ageText(m.max_age_years)}.`;
    }
    return null;
}

/**
 * Validate module data against the module's field definitions.
 * Unknown keys are refused; values are type-checked; with { forSigning: true } required
 * fields must be present.
 * @returns {{ clean: object, errors: object }}
 */
function validateModuleData(fields, data = {}, { forSigning = false } = {}) {
    const clean = {}, errors = {};
    if (typeof data !== 'object' || data === null || Array.isArray(data)) return { clean, errors: { module_data: 'Must be an object.' } };
    const known = Object.fromEntries(fields.map(f => [f.key, f]));
    for (const k of Object.keys(data)) if (!known[k]) errors[k] = 'Not a field of this module.';
    for (const f of fields) {
        const v = data[f.key];
        if (v === undefined || v === null || v === '') {
            if (forSigning && f.required) errors[f.key] = `${f.label} is required.`;
            continue;
        }
        const bad = msg => { errors[f.key] = `${f.label}: ${msg}`; };
        switch (f.type) {
            case 'boolean': if (typeof v !== 'boolean') bad('answer yes or no.'); else clean[f.key] = v; break;
            case 'integer':
            case 'number': {
                const n = Number(v);
                if (!Number.isFinite(n) || (f.type === 'integer' && !Number.isInteger(n))) { bad('must be a number.'); break; }
                if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) { bad(`must be between ${f.min} and ${f.max}.`); break; }
                clean[f.key] = n; break;
            }
            case 'date': if (!isDate(v)) bad('must be a date like 2026-12-31.'); else clean[f.key] = v; break;
            case 'choice': if (!f.options.includes(v)) bad(`choose one of: ${f.options.join(', ')}.`); else clean[f.key] = v; break;
            case 'multi':
                if (!Array.isArray(v) || v.some(x => !f.options.includes(x))) bad(`choose from: ${f.options.join(', ')}.`);
                else clean[f.key] = [...new Set(v)];
                break;
            default: { const s = String(v).trim(); if (s.length > 2000) bad('too long.'); else clean[f.key] = s; }
        }
    }
    return { clean, errors };
}

module.exports = { loadModule, moduleFitsPatient, validateModuleData };
