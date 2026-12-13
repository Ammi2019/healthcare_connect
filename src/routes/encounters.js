// The patient assessment (one "encounter" per visit).
//
// NEW VISITS (migration 015): the clinician workspace from the Clinician Services Mockup is the only
// assessment tool. A visit is started for one of its forms (POST / with form_id), the answers are saved
// as a draft (PUT /:id/form) and signed (POST /:id/sign). Forms and keys: src/lib/workspace.js.
//
// EARLIER VISITS were recorded with the formats below; they stay readable, and their endpoints remain
// for drafts started before the change. For general patients the earlier format was the
// OPD Patient Record Card: the adult card from 15 years, the paediatric card under 15 (see
// db/migrations/010_opd_record_card.sql for how each line of the card is stored). Programme
// modules (Under Five, Antenatal ...) add their own fields to the card. The record covers:
//
//   1. Reason for encounter / chief complaints  (Subjective)
//   2. Complaints and histories                 incl. Obs & Gynae (women) and paediatric history (children)
//   3. Vitals and anthropometry, pain score     (Objective)
//   4. Triage                                   WHO ETAT for children, category calculated by the database
//   5. Examination by system
//   6. Module fields                            Under Five, Antenatal, Family Planning, TB Screening ...
//   7. Diagnosis                                ICD-11 (+ ICD-10), linked to Zambia treatment guidelines (Assessment)
//   8. Investigations, medications, treatment plan, referral, follow-up (Plan)
//   9. Sign                                     after signing nothing changes; corrections are amendments
//
// Any approved staff member can start a visit (walk-in or booked); after that only staff with access
// to the file can write to it. The database checks this on every write (encounters_guard,
// encounter_children_guard; see migration 013).
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid, inZambia } = require('../lib/validate');
const { badRequest, notFound, conflict, forbidden } = require('../lib/errors');
const { audit, transaction } = require('../lib/audit');
const workspace = require('../lib/workspace');
const { validateModuleData } = require('../lib/modules');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('practitioner'));

// Examination systems, in the usual order of a head-to-toe examination
const EXAM_SYSTEMS = {
    general: 'General examination', heent: 'Head, eyes, ears, nose and throat', respiratory: 'Respiratory',
    cardiovascular: 'Cardiovascular', abdomen: 'Abdomen', genitourinary: 'Genitourinary', musculoskeletal: 'Musculoskeletal',
    neurological: 'Neurological', skin: 'Skin', mental_state: 'Mental state'
};
const EXAM_STATUS = ['normal', 'abnormal', 'not_examined'];
const HISTORY_FIELDS = ['past_medical', 'past_surgical', 'drug_history', 'allergies', 'family_history', 'social_history'];
const OBS_GYNAE_FIELDS = ['lmp', 'gravida', 'para', 'menstrual_history', 'contraception', 'last_cervical_screening'];
const PAEDIATRIC_FIELDS = ['birth_history', 'immunisation_history', 'feeding_history', 'developmental_history'];
const CHILD_AGE = 15;   // the paediatric card (and WHO ETAT triage) is used under this age

// The paediatric card's immunisation ticks (Zambia's childhood schedule as printed on the card)
const IMMUNISATIONS = {
    bcg_opv0: 'BCG + OPV 0',
    dose1: 'OPV 1 + HepB-Hib 1 + PCV 1 + Rota 1',
    dose2: 'OPV 2 + HepB-Hib 2 + PCV 2 + Rota 2',
    dose3: 'OPV 3 + HepB-Hib 3 + PCV 3 + Rota 3',
    opv4: 'OPV 4',
    measles_9m: 'Measles (9 months)',
    measles_18m: 'Measles (18 months)'
};
// The card's patient details and diagnosis box
const PATIENT_DETAIL_FIELDS = ['address', 'chief', 'district', 'religion', 'next_of_kin_name', 'next_of_kin_address'];
const OUTCOME_FIELDS = ['admitted_to_ward', 'final_diagnosis', 'unconfirmed_diagnosis'];
const cardFor = age => (age !== null && age !== undefined && age < CHILD_AGE ? 'paediatric' : 'adult');

// WHO ETAT signs (see db/migrations/007): key -> label
const ETAT_EMERGENCY = {
    obstructed_or_absent_breathing: 'Obstructed or absent breathing', severe_respiratory_distress: 'Severe respiratory distress',
    central_cyanosis: 'Central cyanosis', cold_hands: 'Cold hands', capillary_refill_over_3s: 'Capillary refill longer than 3 seconds',
    weak_fast_pulse: 'Weak and fast pulse', convulsing_now: 'Convulsing now', diarrhoea: 'Diarrhoea',
    lethargic_or_unconscious: 'Lethargic or unconscious', sunken_eyes: 'Sunken eyes', very_slow_skin_pinch: 'Skin pinch goes back very slowly (> 2 s)'
};
const ETAT_PRIORITY = {
    very_hot: 'Very hot', trauma_or_urgent_surgical: 'Trauma or other urgent surgical condition', severe_pallor: 'Severe pallor',
    poisoning: 'Poisoning', severe_pain: 'Severe pain', respiratory_distress: 'Respiratory distress',
    restless_irritable_or_lethargic: 'Restless, continuously irritable or lethargic', urgent_referral: 'Urgent referral',
    visible_severe_wasting: 'Visible severe wasting', oedema_both_feet: 'Oedema of both feet', major_burns: 'Major burns'
};

/** Load an encounter with the patient's sex and age; only its author may use these endpoints. */
async function loadOwn(req) {
    if (!isUuid(req.params.id)) throw notFound('Encounter not found.');
    const { rows: [e] } = await pool.query(
        `SELECT e.*, f.patient_id, p.sex AS patient_sex, date_part('year', age(e.encounter_at, p.date_of_birth))::int AS patient_age,
                p.date_of_birth, m.fields AS module_fields, m.name AS module_name, m.standards AS module_standards,
                encounter_open_until(e.encounter_at) AS open_until,
                (e.signed_at IS NULL OR now() < encounter_open_until(e.encounter_at)) AS is_open
         FROM encounters e JOIN patient_files f ON f.id = e.patient_file_id JOIN patients p ON p.id = f.patient_id
         JOIN assessment_modules m ON m.code = e.module_code
         WHERE e.id = $1`, [req.params.id]);
    if (!e || e.practitioner_id !== req.user.id) throw notFound('Encounter not found.');
    return e;
}
const mustBeDraft = e => { if (e.signed_at) throw conflict('This encounter is signed. Add an amendment instead.'); };

const isPlainObject = o => o !== null && typeof o === 'object' && !Array.isArray(o);
const shortText = (v, max = 4000) => (v === undefined || v === null ? null : String(v).trim().slice(0, max));

/** Pick only known keys from a histories sub-object, as trimmed text. */
function pickText(obj, keys) {
    if (!isPlainObject(obj)) return {};
    const out = {};
    for (const k of keys) if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== '') out[k] = shortText(obj[k], 2000);
    return out;
}

// ---------- Start ----------
// POST /api/encounters
//   { booking_id }                    from a confirmed or in-progress booking with you, or
//   { patient_id }                    a walk-in: any approved staff member can start a visit with any
//                                     registered patient (owner's rule: seeing a patient makes them yours)
//   form_id                           the service's form from the clinician workspace (GET /api/reference/workspace)
//   latitude?, longitude?             where you are, captured by the app when it can. Location NEVER stops a
//                                     visit: missing or outside Zambia is only recorded (migration 015).
// Starting the visit adds the patient to your patients (care_relationships, migration 013).
router.post('/', async (req, res) => {
    const v = check(req.body);
    const bookingId = v.string('booking_id', { max: 40, label: 'Booking' });
    const patientId = v.string('patient_id', { max: 40, label: 'Patient' });
    const formId = v.string('form_id', { required: true, max: 40, label: 'Service' });
    if (formId && !workspace.getForm(formId)) v.fail('form_id', 'Choose a service from the list.');
    if (!bookingId && !patientId) v.fail('patient_id', 'Choose the patient, or start from a booking.');
    if (bookingId && !isUuid(bookingId)) v.fail('booking_id', 'Not a valid booking.');
    if (patientId && !isUuid(patientId)) v.fail('patient_id', 'Not a valid patient.');
    v.done();
    // Location: kept when it is a sensible point, otherwise simply recorded as unavailable
    const lat = Number(req.body.latitude), lng = Number(req.body.longitude);
    const located = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    const locationStatus = !located ? 'unavailable' : inZambia(lat, lng) ? 'captured' : 'outside_zambia';

    const PATIENT_SQL = `
        SELECT p.id AS patient_id, f.id AS file_id, p.sex,
               date_part('year', age(p.date_of_birth))::int AS age_years,
               ((current_date - p.date_of_birth) / 365.25)::float AS age_exact,
               concat_ws(', ', NULLIF(p.address_text, ''), t.name) AS address, d.name AS district, p.next_of_kin_name,
               (SELECT e.patient_details FROM encounters e WHERE e.patient_file_id = f.id AND e.patient_details <> '{}'
                ORDER BY e.encounter_at DESC LIMIT 1) AS last_details
        FROM patients p JOIN patient_files f ON f.patient_id = p.id
        LEFT JOIN districts d ON d.id = p.district_id LEFT JOIN towns t ON t.id = p.town_id`;
    let pat, booking = null;
    if (bookingId) {
        const { rows: [b] } = await pool.query('SELECT id, status, practitioner_id, patient_id FROM bookings WHERE id = $1', [bookingId]);
        if (!b || b.practitioner_id !== req.user.id) throw notFound('Booking not found.');
        // Owner's rule (November 2026): the assessment form has no restrictions; a record can be started
        // from any of your bookings, at any time. A cancelled or missed visit simply is not linked.
        booking = ['cancelled', 'no_show'].includes(b.status) ? null : b.id;
        ({ rows: [pat] } = await pool.query(PATIENT_SQL + ' WHERE p.id = $1', [b.patient_id]));
    } else {
        ({ rows: [pat] } = await pool.query(PATIENT_SQL + ' WHERE p.id = $1', [patientId]));
        if (!pat) throw notFound('Patient not found.');
        // A walk-in with someone you also have an open booking with today is linked to that booking
        const { rows: [b] } = await pool.query(
            `SELECT b.id FROM bookings b
             WHERE b.practitioner_id = $1 AND b.patient_id = $2 AND b.status IN ('confirmed', 'in_progress')
               AND (b.starts_at AT TIME ZONE 'Africa/Lusaka')::date = (now() AT TIME ZONE 'Africa/Lusaka')::date
             ORDER BY b.starts_at LIMIT 1`, [req.user.id, pat.patient_id]);
        booking = b ? b.id : null;
    }
    const { rows: [me] } = await pool.query('SELECT practitioner_is_approved($1) AS ok', [req.user.id]);
    if (!me.ok) throw forbidden('Your profile must be approved (licence and pledge) before you can see patients.');

    const form = workspace.getForm(formId);
    // The card's patient details start from the last visit's card, then the patient's profile
    const details = { ...(pat.last_details || {}) };
    for (const [k, val] of Object.entries({ address: pat.address, district: pat.district, next_of_kin_name: pat.next_of_kin_name })) {
        if (!details[k] && val) details[k] = val;
    }
    const { rows: [e] } = await pool.query(
        `INSERT INTO encounters (patient_file_id, booking_id, practitioner_id, module_code, form_id, patient_details,
                                 started_latitude, started_longitude, location_status)
         VALUES ($1, $2, $3, 'workspace', $4, $5, $6, $7, $8) RETURNING id`,
        [pat.file_id, booking, req.user.id, form.id, details, located ? lat : null, located ? lng : null, locationStatus]);
    await audit(req, 'encounter.start', 'patient', pat.patient_id,
        { encounter_id: e.id, form: form.id, booking_id: booking, walk_in: !bookingId, location: locationStatus });
    res.status(201).json({ encounter_id: e.id, patient_id: pat.patient_id, form_id: form.id, location_status: locationStatus });
});

// ---------- Clinician workspace: save the answers (draft only) ----------
// PUT /api/encounters/:id/form  { values: { "<form>:<section>:<field>": value, ... } }
// Replaces the saved answers with these. Keys are described in src/lib/workspace.js.
router.put('/:id/form', async (req, res) => {
    const e = await loadOwn(req);
    if (e.module_code !== 'workspace') { mustBeDraft(e); throw conflict('This visit was recorded with an earlier format.'); }
    if (!e.is_open) throw conflict('This record closed one day after the visit. Add an amendment to correct it.');
    const { values, error } = workspace.cleanValues(e.form_id, req.body && req.body.values);
    if (error) throw badRequest(error);
    if (!e.signed_at) {
        await pool.query('UPDATE encounters SET form_values = $2 WHERE id = $1', [e.id, JSON.stringify(values)]);
        return res.json({ message: 'Draft saved.', saved_at: new Date().toISOString() });
    }
    // A signed record edited within its day: it must still have a diagnosis; the change is kept as a new version
    const problems = workspace.signingProblems(e.form_id, values);
    if (Object.keys(problems).length) throw badRequest('The record cannot be saved.', problems);
    const version = await transaction(async db => {
        await db.query('UPDATE encounters SET form_values = $2, edited_at = now() WHERE id = $1', [e.id, JSON.stringify(values)]);
        await mirrorWorkspace(db, req, e, values);
        const n = await addVersion(db, e.id, 'edited', values, req.user.id);
        await audit(req, 'encounter.edit', 'patient', e.patient_id, { encounter_id: e.id, version: n }, db);
        return n;
    });
    res.json({ message: `Changes saved (version ${version}). The record stays open until ${fmtLusaka(e.open_until)}.`, saved_at: new Date().toISOString(), version });
});

const fmtLusaka = d => new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lusaka' }).format(new Date(d));

async function addVersion(db, encounterId, kind, values, userId) {
    const { rows: [v] } = await db.query(
        `INSERT INTO encounter_versions (encounter_id, version, kind, form_values, saved_by)
         VALUES ($1, (SELECT coalesce(max(version), 0) + 1 FROM encounter_versions WHERE encounter_id = $1), $2, $3, $4)
         RETURNING version`, [encounterId, kind, JSON.stringify(values), userId]);
    return v.version;
}

// The diagnoses and vital signs of a workspace record are also kept in their own tables, for reports
// and the patient's charts. Rewritten on signing and on each change while the record is open.
async function mirrorWorkspace(db, req, e, values) {
    const form = workspace.getForm(e.form_id);
    await db.query('DELETE FROM diagnoses WHERE encounter_id = $1', [e.id]);
    const dx = workspace.diagnosesOf(form, values);
    for (const [i, d] of dx.entries()) {
        const ten = d.sys === 'ICD-10';
        await db.query(
            `INSERT INTO diagnoses (encounter_id, icd10_code, icd10_title, icd11_code, icd11_title, certainty, is_primary, notes)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [e.id, ten ? d.code : null, ten ? d.title : null, ten ? null : d.code, ten ? null : d.title,
             d.certainty === 'Confirmed' ? 'confirmed' : 'working', i === 0, d.basis || null]);
    }
    await db.query('DELETE FROM vitals WHERE encounter_id = $1', [e.id]);
    const vit = workspace.vitalsOf(form, values);
    if (vit) {
        const keys = Object.keys(vit).filter(k => vit[k] !== null);
        if (keys.length) await db.query(`INSERT INTO vitals (encounter_id, recorded_by, ${keys.join(', ')}) VALUES ($1, $2, ${keys.map((k, i) => '$' + (i + 3)).join(', ')})`,
            [e.id, req.user.id, ...keys.map(k => vit[k])]);
    }
}

// GET /api/encounters/:id  -> the draft or signed encounter with its parts
router.get('/:id', async (req, res) => {
    const e = await loadOwn(req);
    const { rows: vitals } = await pool.query('SELECT * FROM vitals WHERE encounter_id = $1 ORDER BY recorded_at', [e.id]);
    const { rows: [triage] } = await pool.query('SELECT * FROM triage_assessments WHERE encounter_id = $1', [e.id]);
    const { rows: diagnoses } = await pool.query(
        `SELECT d.*, s.stg_section, s.stg_page FROM diagnoses d LEFT JOIN stg_links s ON s.id = d.stg_link_id
         WHERE d.encounter_id = $1 ORDER BY d.is_primary DESC, d.id`, [e.id]);
    const { rows: amendments } = await pool.query('SELECT * FROM encounter_amendments WHERE encounter_id = $1 ORDER BY created_at', [e.id]);
    const { rows: [p] } = await pool.query(
        `SELECT p.full_name, p.patient_number, p.sex, p.date_of_birth, pp.full_name AS practitioner_name, c.name AS cadre_name
         FROM patients p, practitioner_profiles pp JOIN cadres c ON c.code = pp.cadre_code
         WHERE p.id = $1 AND pp.user_id = $2`, [e.patient_id, e.practitioner_id]);
    const { module_fields, module_standards, date_of_birth, is_open, open_until, ...rest } = e;
    // the documents this service's format follows (reference_documents, docs/references/)
    const { rows: standards } = await pool.query(
        'SELECT code, title, publisher, year FROM reference_documents WHERE code = ANY($1::text[]) ORDER BY sort_order', [module_standards || []]);
    // Workspace visits: the form, and the patient ribbon (from the patient's profile and their last card)
    let workspaceInfo = null;
    if (e.module_code === 'workspace') {
        const { rows: [pf] } = await pool.query(
            `SELECT concat_ws(', ', NULLIF(p.address_text, ''), t.name) AS address, d.name AS district,
                    p.next_of_kin_name, p.next_of_kin_phone, p.phone
             FROM patients p LEFT JOIN districts d ON d.id = p.district_id LEFT JOIN towns t ON t.id = p.town_id WHERE p.id = $1`, [e.patient_id]);
        const det = e.patient_details || {};
        workspaceInfo = {
            form: workspace.getForm(e.form_id),
            values: e.form_values || {},
            summary: workspace.summarise(e.form_id, e.form_values || {}, { dob: date_of_birth }),
            ribbon: [
                { label: 'Address', value: det.address || pf.address || null }, { label: 'Chief', value: det.chief || null },
                { label: 'District', value: det.district || pf.district || null }, { label: 'Religion', value: det.religion || null },
                { label: 'Next of kin', value: det.next_of_kin_name || pf.next_of_kin_name || null },
                { label: 'Next of kin address', value: det.next_of_kin_address || null },
            ],
            location_status: e.location_status,
        };
        const { rows: hist } = await pool.query(
            `SELECT v.version, v.kind, v.saved_at, v.form_values, pp.full_name AS saved_by_name
             FROM encounter_versions v LEFT JOIN practitioner_profiles pp ON pp.user_id = v.saved_by
             WHERE v.encounter_id = $1 ORDER BY v.version DESC`, [e.id]);
        workspaceInfo.history = hist.map(h => ({
            version: h.version, kind: h.kind, saved_at: h.saved_at, saved_by: h.saved_by_name,
            summary: workspace.summarise(e.form_id, h.form_values || {}, { dob: date_of_birth }),
        }));
    }
    res.json({
        encounter: { ...rest, status: e.signed_at ? 'signed' : 'draft', editable: is_open, open_until,
                     practitioner_name: p.practitioner_name, cadre_name: p.cadre_name, vitals, triage: triage || null, diagnoses, amendments },
        workspace: workspaceInfo,
        module_fields,
        standards,
        card: cardFor(e.patient_age),
        patient: { full_name: p.full_name, patient_number: p.patient_number, sex: p.sex, date_of_birth: p.date_of_birth, age_years: e.patient_age },
        staff: { name: p.practitioner_name, cadre: p.cadre_name },
        immunisations: IMMUNISATIONS,
        etat: { emergency: ETAT_EMERGENCY, priority: ETAT_PRIORITY }
    });
});

// ---------- Write the assessment (draft only) ----------
// PUT /api/encounters/:id
// { presenting_complaint, history_of_complaint, systems_review,
//   histories: { past_medical, ..., obs_gynae: {...}, paediatric: {...} },
//   examination: { respiratory: { status: normal|abnormal|not_examined, findings }, ... },
//   module_data: { ...fields of the module }, assessment_notes,
//   investigations: [{ test, reason?, status?, result? }], medications: [{ drug, dose, route, frequency, duration }],
//   plan, referral: { to_facility, reason, urgency } | null, follow_up_on }
// Only the sections sent are changed.
router.put('/:id', async (req, res) => {
    const e = await loadOwn(req);
    mustBeDraft(e);
    const body = req.body || {};
    const v = check(body);
    const set = {};
    for (const k of ['presenting_complaint', 'history_of_complaint', 'systems_review', 'examination_notes', 'assessment_notes', 'plan']) {
        if (k in body) set[k] = v.string(k, { max: 8000 });
    }
    if ('follow_up_on' in body) set.follow_up_on = v.date('follow_up_on', { label: 'Follow-up date' });

    if ('histories' in body) {
        if (!isPlainObject(body.histories)) v.fail('histories', 'Must be an object.');
        else {
            const h = pickText(body.histories, HISTORY_FIELDS);
            if (body.histories.obs_gynae) {
                if (e.patient_sex !== 'female') v.fail('histories', 'Obs & Gynae history is for female patients.');
                else h.obs_gynae = pickText(body.histories.obs_gynae, OBS_GYNAE_FIELDS);
            }
            if (body.histories.paediatric) {
                if (e.patient_age !== null && e.patient_age >= CHILD_AGE) v.fail('histories', 'Paediatric history is for children.');
                else {
                    h.paediatric = pickText(body.histories.paediatric, PAEDIATRIC_FIELDS);
                    const given = body.histories.paediatric.immunisations;
                    if (given !== undefined) {
                        if (!Array.isArray(given) || given.some(k => !IMMUNISATIONS[k])) v.fail('histories', `Immunisations: choose from ${Object.keys(IMMUNISATIONS).join(', ')}.`);
                        else h.paediatric.immunisations = Object.keys(IMMUNISATIONS).filter(k => given.includes(k));   // card order
                    }
                }
            }
            set.histories = JSON.stringify(h);
        }
    }
    if ('examination' in body) {
        if (!isPlainObject(body.examination)) v.fail('examination', 'Must be an object keyed by system.');
        else {
            const ex = {};
            for (const [sys, val] of Object.entries(body.examination)) {
                if (!EXAM_SYSTEMS[sys]) { v.fail('examination', `Unknown system "${sys}". Use: ${Object.keys(EXAM_SYSTEMS).join(', ')}.`); continue; }
                if (!isPlainObject(val) || !EXAM_STATUS.includes(val.status)) { v.fail('examination', `${EXAM_SYSTEMS[sys]}: status must be ${EXAM_STATUS.join(', ')}.`); continue; }
                if (val.status === 'abnormal' && !shortText(val.findings)) { v.fail('examination', `${EXAM_SYSTEMS[sys]}: describe the abnormal findings.`); continue; }
                ex[sys] = { status: val.status, findings: shortText(val.findings, 2000) };
            }
            set.examination = JSON.stringify(ex);
        }
    }
    if ('patient_details' in body) {
        if (!isPlainObject(body.patient_details)) v.fail('patient_details', 'Must be an object.');
        else set.patient_details = JSON.stringify(pickText(body.patient_details, PATIENT_DETAIL_FIELDS));
    }
    if ('outcome' in body) {
        if (!isPlainObject(body.outcome)) v.fail('outcome', 'Must be an object.');
        else set.outcome = JSON.stringify(pickText(body.outcome, OUTCOME_FIELDS));
    }
    if ('module_data' in body) {
        const { clean, errors } = validateModuleData(e.module_fields, body.module_data);
        for (const [k, msg] of Object.entries(errors)) v.fail('module_data.' + k, msg);
        set.module_data = JSON.stringify(clean);
    }
    if ('investigations' in body) {
        if (!Array.isArray(body.investigations) || body.investigations.length > 50) v.fail('investigations', 'Send a list of up to 50 investigations.');
        else set.investigations = JSON.stringify(body.investigations.map((i, n) => {
            if (!i || !shortText(i.test)) v.fail('investigations', `Investigation ${n + 1}: name the test.`);
            const status = ['requested', 'done', 'result_available'].includes(i && i.status) ? i.status : 'requested';
            return { test: shortText(i && i.test, 200), reason: shortText(i && i.reason, 500), status, result: shortText(i && i.result, 2000) };
        }));
    }
    if ('medications' in body) {
        if (!Array.isArray(body.medications) || body.medications.length > 30) v.fail('medications', 'Send a list of up to 30 medicines.');
        else set.medications = JSON.stringify(body.medications.map((m, n) => {
            if (!m || !shortText(m.drug)) v.fail('medications', `Medicine ${n + 1}: name the drug.`);
            const pick = k => shortText(m && m[k], 120);
            return { drug: pick('drug'), dose: pick('dose'), route: pick('route'), frequency: pick('frequency'), duration: pick('duration') };
        }));
    }
    if ('referral' in body) {
        if (body.referral === null) set.referral = null;
        else if (!isPlainObject(body.referral) || !shortText(body.referral.to_facility) || !shortText(body.referral.reason)) {
            v.fail('referral', 'A referral needs the facility and the reason.');
        } else {
            const urgency = ['routine', 'urgent', 'emergency'].includes(body.referral.urgency) ? body.referral.urgency : 'routine';
            set.referral = JSON.stringify({ to_facility: shortText(body.referral.to_facility, 200), reason: shortText(body.referral.reason, 1000), urgency });
        }
    }
    v.done();
    const keys = Object.keys(set);
    if (!keys.length) throw badRequest('Nothing to update.');
    await pool.query(`UPDATE encounters SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(', ')} WHERE id = $1`, [e.id, ...keys.map(k => set[k])]);
    res.json({ message: 'Saved.', updated: keys });
});

// POST /api/encounters/:id/vitals  { temperature_c, pulse_bpm, systolic_mmhg, diastolic_mmhg, resp_rate, spo2_pct,
//   weight_kg, height_cm, muac_cm, head_circumference_cm, abdominal_circumference_cm, glucose_mmol_l, pain_score }
router.post('/:id/vitals', async (req, res) => {
    const e = await loadOwn(req);
    mustBeDraft(e);
    const v = check(req.body);
    const F = {
        temperature_c: [25, 45], pulse_bpm: [20, 250, true], systolic_mmhg: [40, 300, true], diastolic_mmhg: [20, 200, true],
        resp_rate: [4, 80, true], spo2_pct: [50, 100, true], weight_kg: [0.3, 400], height_cm: [20, 250], muac_cm: [5, 60],
        head_circumference_cm: [20, 70], abdominal_circumference_cm: [20, 250], glucose_mmol_l: [0.5, 50], pain_score: [0, 10, true]
    };
    const vals = {};
    for (const [k, [min, max, integer]] of Object.entries(F)) vals[k] = v.number(k, { min, max, integer: !!integer });
    vals.glucose_test = v.oneOf('glucose_test', ['rbs', 'fbs'], { label: 'RBS or FBS' });
    vals.malaria_rdt = v.oneOf('malaria_rdt', ['positive', 'negative', 'invalid', 'not_done'], { label: 'RDT' });
    if (vals.glucose_test && vals.glucose_mmol_l === null) v.fail('glucose_mmol_l', 'Enter the blood glucose value.');
    if (vals.glucose_mmol_l !== null && !vals.glucose_test) vals.glucose_test = 'rbs';
    if (Object.entries(vals).every(([k, x]) => x === null || k === 'glucose_test')) v.fail('vitals', 'Record at least one measurement.');
    if (vals.systolic_mmhg !== null && vals.diastolic_mmhg !== null && vals.diastolic_mmhg >= vals.systolic_mmhg) v.fail('diastolic_mmhg', 'Diastolic must be lower than systolic.');
    v.done();
    const keys = Object.keys(vals).filter(k => vals[k] !== null);
    const { rows: [row] } = await pool.query(
        `INSERT INTO vitals (encounter_id, recorded_by, ${keys.join(', ')}) VALUES ($1, $2, ${keys.map((_, i) => '$' + (i + 3)).join(', ')}) RETURNING *`,
        [e.id, req.user.id, ...keys.map(k => vals[k])]);
    res.status(201).json({ vitals: row });
});

// PUT /api/encounters/:id/triage  { avpu: A|V|P|U, <ETAT sign>: true|false, ..., notes }
// The database works out the category (emergency / priority / non_urgent) and the reasons.
router.put('/:id/triage', async (req, res) => {
    const e = await loadOwn(req);
    mustBeDraft(e);
    const v = check(req.body);
    const avpu = v.oneOf('avpu', ['A', 'V', 'P', 'U'], { required: true, label: 'AVPU' });
    const signs = {};
    for (const k of [...Object.keys(ETAT_EMERGENCY), ...Object.keys(ETAT_PRIORITY)]) signs[k] = v.bool(k) === true;
    const notes = v.string('notes', { max: 1000 });
    for (const k of Object.keys(req.body || {})) {
        if (!(k in signs) && !['avpu', 'notes'].includes(k)) v.fail(k, 'Not an ETAT sign.');
    }
    v.done();
    const cols = ['avpu', ...Object.keys(signs), 'notes'];
    const vals = [avpu, ...Object.values(signs), notes];
    const { rows: [t] } = await pool.query(
        `INSERT INTO triage_assessments (encounter_id, recorded_by, ${cols.join(', ')})
         VALUES ($1, $2, ${cols.map((_, i) => '$' + (i + 3)).join(', ')})
         ON CONFLICT (encounter_id) DO UPDATE SET recorded_by = EXCLUDED.recorded_by,
             ${cols.map(c => `${c} = EXCLUDED.${c}`).join(', ')}
         RETURNING category, emergency_signs, priority_signs, recorded_at`,
        [e.id, req.user.id, ...vals]);
    const advice = {
        emergency: 'EMERGENCY: start emergency treatment now and call for help.',
        priority: 'PRIORITY: assess and treat promptly, ahead of the queue.',
        non_urgent: 'Non-urgent: continue the routine assessment.'
    };
    res.json({ triage: t, advice: advice[t.category] });
});

// POST /api/encounters/:id/diagnoses
//   { icd11_code?, icd11_title?, icd10_code?, icd10_title?, certainty: working|differential|confirmed, is_primary?, notes? }
// The card's "Provisional diagnosis" can be written in words (notes) without a code; certainty
// 'working' is the provisional diagnosis. A code is recommended for reporting.
// The matching Zambia treatment-guideline section is linked automatically when one is known.
router.post('/:id/diagnoses', async (req, res) => {
    const e = await loadOwn(req);
    mustBeDraft(e);
    const v = check(req.body);
    const d = {
        icd11_code: v.string('icd11_code', { max: 20, pattern: /^[0-9A-Z][0-9A-Z.&/]{1,19}$/i, label: 'ICD-11 code' }),
        icd11_title: v.string('icd11_title', { max: 300 }),
        icd10_code: v.string('icd10_code', { max: 10, pattern: /^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$/i, label: 'ICD-10 code' }),
        icd10_title: v.string('icd10_title', { max: 300 }),
        certainty: v.oneOf('certainty', ['working', 'differential', 'confirmed']) || 'working',
        is_primary: v.bool('is_primary') === true,
        notes: v.string('notes', { max: 1000 })
    };
    if (!d.icd11_code && !d.icd10_code && !d.notes) v.fail('notes', 'Write the diagnosis, or give an ICD-10 or ICD-11 code.');
    if (d.icd11_code && !d.icd11_title) v.fail('icd11_title', 'Give the ICD-11 title as well.');
    v.done();
    if (d.icd10_code) d.icd10_code = d.icd10_code.toUpperCase();
    const { rows: [link] } = await pool.query(
        `SELECT id FROM stg_links WHERE ($1::text IS NOT NULL AND icd11_code = $1) OR ($2::text IS NOT NULL AND icd10_code = $2) LIMIT 1`,
        [d.icd11_code, d.icd10_code]);
    const { rows: [row] } = await pool.query(
        `INSERT INTO diagnoses (encounter_id, icd11_code, icd11_title, icd10_code, icd10_title, stg_link_id, certainty, is_primary, notes)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
        [e.id, d.icd11_code, d.icd11_title, d.icd10_code, d.icd10_title, link ? link.id : null, d.certainty, d.is_primary, d.notes]);
    res.status(201).json({ diagnosis: row, treatment_guideline_linked: !!link });
});

// DELETE /api/encounters/:id/diagnoses/:dxId  (draft only)
router.delete('/:id/diagnoses/:dxId', async (req, res) => {
    const e = await loadOwn(req);
    mustBeDraft(e);
    const { rowCount } = await pool.query('DELETE FROM diagnoses WHERE id = $1 AND encounter_id = $2', [Number(req.params.dxId) || 0, e.id]);
    if (!rowCount) throw notFound('Diagnosis not found.');
    res.json({ message: 'Removed.' });
});

// POST /api/encounters/:id/sign
// Checks the assessment is complete, then locks it for good.
router.post('/:id/sign', async (req, res) => {
    const e = await loadOwn(req);
    mustBeDraft(e);
    if (e.module_code === 'workspace') return signWorkspace(req, res, e);
    const missing = {};
    if (!e.presenting_complaint) missing.presenting_complaint = 'Record the chief complaints.';
    const { rows: [counts] } = await pool.query(
        `SELECT (SELECT count(*) FROM vitals WHERE encounter_id = $1)::int AS vitals,
                (SELECT count(*) FROM diagnoses WHERE encounter_id = $1)::int AS diagnoses,
                (SELECT count(*) FROM diagnoses WHERE encounter_id = $1 AND is_primary)::int AS primary_dx,
                EXISTS (SELECT 1 FROM triage_assessments WHERE encounter_id = $1) AS triaged`, [e.id]);
    if (!counts.vitals) missing.vitals = 'Record vital signs.';
    if (!e.examination_notes && !Object.keys(e.examination || {}).length) missing.examination = 'Record the findings on examination.';
    if (!counts.diagnoses) missing.diagnoses = 'Add the provisional diagnosis.';
    else if (!counts.primary_dx) missing.diagnoses = 'Mark one diagnosis as primary.';
    if (!e.plan) missing.plan = 'Record the management.';
    if (e.patient_age !== null && e.patient_age < CHILD_AGE && !counts.triaged) missing.triage = 'Children must be triaged (WHO ETAT).';
    const { errors } = validateModuleData(e.module_fields, e.module_data, { forSigning: true });
    for (const [k, msg] of Object.entries(errors)) missing['module_data.' + k] = msg;
    if (Object.keys(missing).length) throw badRequest('The assessment is not complete.', missing);
    await pool.query('UPDATE encounters SET signed_at = now() WHERE id = $1', [e.id]);
    await audit(req, 'encounter.sign', 'patient', e.patient_id, { encounter_id: e.id });
    res.json({ message: 'Signed. The record can no longer be changed; add an amendment to correct it.' });
});

// Signing a workspace record: the clinician confirms it; it needs a diagnosis. Signing is version 1
// of the record's history.
async function signWorkspace(req, res, e) {
    const values = e.form_values || {};
    const problems = workspace.signingProblems(e.form_id, values);
    if (req.body?.confirm !== true) problems.confirm = 'Tick the box to confirm the record is accurate and will be kept confidential.';
    if (Object.keys(problems).length) throw badRequest('The record is not ready to sign.', problems);
    await transaction(async db => {
        await mirrorWorkspace(db, req, e, values);
        await db.query('UPDATE encounters SET signed_at = now() WHERE id = $1', [e.id]);
        await addVersion(db, e.id, 'signed', values, req.user.id);
        await audit(req, 'encounter.sign', 'patient', e.patient_id, { encounter_id: e.id, form: e.form_id }, db);
    });
    res.json({ message: `Signed and submitted to the patient's file. You can still edit it until ${fmtLusaka(e.open_until)}; every change is kept in its history. After that, add an amendment to correct it.` });
}

// POST /api/encounters/:id/amendments  { field, new_value, reason }   (signed encounters only)
router.post('/:id/amendments', async (req, res) => {
    const e = await loadOwn(req);
    if (!e.signed_at) throw conflict('This encounter is still a draft. Edit it directly.');
    const v = check(req.body);
    const field = v.string('field', { required: true, max: 60, label: 'Field' });
    const value = v.string('new_value', { required: true, max: 4000, label: 'Correction' });
    const reason = v.string('reason', { required: true, min: 5, max: 500, label: 'Reason' });
    v.done();
    const { rows: [a] } = await pool.query(
        `INSERT INTO encounter_amendments (encounter_id, author_id, reason, field, new_value) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [e.id, req.user.id, reason, field, value]);
    await audit(req, 'encounter.amend', 'patient', e.patient_id, { encounter_id: e.id, field });
    res.status(201).json({ amendment: a });
});

module.exports = router;
module.exports.ETAT_EMERGENCY = ETAT_EMERGENCY;
module.exports.ETAT_PRIORITY = ETAT_PRIORITY;
module.exports.EXAM_SYSTEMS = EXAM_SYSTEMS;
module.exports.IMMUNISATIONS = IMMUNISATIONS;
