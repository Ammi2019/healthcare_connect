// Reference data for sign-up forms and checklists. Public, read-only.
const express = require('express');
const pool = require('../../db/pool');
const { notFound } = require('../lib/errors');

const router = express.Router();

// GET /api/reference/cadres  -> list of cadres (nurse, clinical officer, ...) and their council
router.get('/cadres', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT code, name, regulator, staff_group FROM cadres WHERE active
         ORDER BY array_position(ARRAY['clinical', 'pharmacy', 'laboratory', 'records'], staff_group::text), name`);
    res.json({ cadres: rows });
});

// GET /api/reference/cadres/:code/equipment  -> equipment checklist for one cadre
router.get('/cadres/:code/equipment', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT ei.id, ei.code, ei.name, ei.needs_serial_or_calibration, er.level FROM equipment_requirements er
         JOIN equipment_items ei ON ei.id = er.item_id AND ei.active WHERE er.cadre_code = $1 ORDER BY er.level, ei.name`,
        [req.params.code]);
    if (!rows.length) throw notFound('No checklist for that cadre.');
    res.json({ equipment: rows });
});

// GET /api/reference/pledges/:regulator  -> current pledge text for NMCZ or HPCZ
router.get('/pledges/:regulator', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT id, regulator, version, title, body, source_reference, effective_from FROM pledge_versions
         WHERE regulator = $1 AND status = 'active' ORDER BY version DESC LIMIT 1`, [String(req.params.regulator).toUpperCase()]);
    if (!rows.length) throw notFound('That council\'s pledge is not published yet.');
    res.json({ pledge: rows[0] });
});

// GET /api/reference/locations  -> the 10 provinces, each with its districts (and NRC code where known)
router.get('/locations', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT pr.id, pr.name, json_agg(json_build_object('id', d.id, 'name', d.name, 'nrc_code', d.nrc_code) ORDER BY d.name) AS districts
         FROM provinces pr JOIN districts d ON d.province_id = pr.id GROUP BY pr.id ORDER BY pr.name`);
    res.json({ provinces: rows });
});

// GET /api/reference/districts/:id/towns  -> towns already named in this district
router.get('/districts/:id/towns', async (req, res) => {
    const { rows } = await pool.query('SELECT id, name FROM towns WHERE district_id = $1 ORDER BY name', [Number(req.params.id) || 0]);
    res.json({ towns: rows });
});

// GET /api/reference/assessment-modules  -> SmartCare-style modules and their fields
router.get('/assessment-modules', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT code, name, category, description, sex, min_age_years, max_age_years, fields, clinically_reviewed, service_group, standards
         FROM assessment_modules WHERE active ORDER BY sort_order`);
    res.json({ modules: rows });
});

// GET /api/reference/services?sex=female&age=0.1  -> the clinician's Services menu: groups, each with
// its services (assessment modules) and the standards they follow. With sex and/or age (years,
// decimals allowed), services that do not fit the patient are marked fits: false with the reason.
router.get('/services', async (req, res) => {
    const { moduleFitsPatient } = require('../lib/modules');
    const sex = ['female', 'male'].includes(req.query.sex) ? req.query.sex : null;
    const age = req.query.age !== undefined && req.query.age !== '' && Number.isFinite(Number(req.query.age)) ? Number(req.query.age) : null;
    const { rows: groups } = await pool.query('SELECT code, name FROM service_groups WHERE active ORDER BY sort_order');
    const { rows: modules } = await pool.query(
        `SELECT code, name, description, sex, min_age_years, max_age_years, service_group, standards, clinically_reviewed
         FROM assessment_modules WHERE active AND service_group IS NOT NULL ORDER BY sort_order`);
    const { rows: docs } = await pool.query('SELECT code, title, publisher, year FROM reference_documents');
    const byCode = Object.fromEntries(docs.map(d => [d.code, d]));
    res.json({
        groups: groups.map(g => ({
            ...g,
            services: modules.filter(m => m.service_group === g.code).map(m => {
                // unknown sex or age: do not rule the service out on that ground
                const reason = moduleFitsPatient(m, { sex: sex || m.sex, age_years: age });
                return {
                    code: m.code, name: m.name, description: m.description, clinically_reviewed: m.clinically_reviewed,
                    fits: !reason, reason: reason || null,
                    standards: m.standards.map(c => byCode[c] || { code: c, title: c }),
                };
            }),
        })).filter(g => g.services.length),
    });
});

// GET /api/reference/formulary?q=amox&category=  -> medicines (max 50) with their standard formulations
router.get('/formulary', async (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 60);
    const category = String(req.query.category || '').trim().slice(0, 60);
    const { rows } = await pool.query(
        `SELECT m.id, m.code, m.name, m.category, m.controlled, m.on_eml,
                json_agg(json_build_object('id', f.id, 'code', f.code, 'dosage_form', f.dosage_form, 'strength', f.strength,
                         'route', f.route, 'unit', f.unit, 'countable', f.countable) ORDER BY f.id) AS formulations
         FROM medicines m JOIN medicine_formulations f ON f.medicine_id = m.id AND f.active
         WHERE m.active AND ($1 = '' OR m.name ILIKE '%' || $1 || '%' OR m.category ILIKE '%' || $1 || '%')
           AND ($2 = '' OR m.category = $2)
         GROUP BY m.id ORDER BY m.category, m.name LIMIT 200`, [q, category]);
    const { rows: cats } = await pool.query('SELECT DISTINCT category FROM medicines WHERE active ORDER BY category');
    res.json({
        medicines: q || category ? rows.slice(0, 50) : rows,
        categories: cats.map(c => c.category),
        frequencies: require('../lib/prescriptions').FREQUENCIES,
    });
});

// GET /api/reference/documents  -> every guideline, law and classification the system follows
router.get('/documents', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT d.code, d.kind, d.title, d.publisher, d.year, d.edition, d.url, d.used_for,
                COALESCE((SELECT array_agg(m.name ORDER BY m.sort_order) FROM assessment_modules m WHERE d.code = ANY(m.standards)), '{}') AS services
         FROM reference_documents d ORDER BY d.sort_order`);
    res.json({ documents: rows });
});

// GET /api/reference/workspace  -> the clinician workspace: services menu, every form with its sections and
// fields, the laboratory test catalogue and the immunisation schedule (src/data/workspace-forms.json)
router.get('/workspace', (req, res) => {
    const workspace = require('../lib/workspace');
    res.set('Cache-Control', 'private, max-age=3600');
    res.json({
        groups: workspace.catalogue.groups.map(g => ({ name: g.name, forms: g.forms.map(f => workspace.getForm(f.id)) })),
        lab: workspace.catalogue.lab,
        immunisation: workspace.catalogue.immunisation,
    });
});

// GET /api/reference/triage  -> the WHO ETAT signs, for building the triage form
router.get('/triage', (req, res) => {
    const { ETAT_EMERGENCY, ETAT_PRIORITY, EXAM_SYSTEMS } = require('./encounters');
    res.json({
        scale: 'WHO Emergency Triage Assessment and Treatment (ETAT), children',
        avpu: { A: 'Alert', V: 'Responds to voice', P: 'Responds to pain only (coma)', U: 'Unresponsive (coma)' },
        emergency_signs: ETAT_EMERGENCY,
        emergency_rules: ['Shock = cold hands + capillary refill > 3 s + weak, fast pulse', 'Severe dehydration = diarrhoea + any two of: lethargic/unconscious, sunken eyes, very slow skin pinch', 'AVPU P or U = coma'],
        priority_signs: ETAT_PRIORITY,
        priority_rules: ['Tiny baby (under 2 months) is worked out from the date of birth', 'AVPU V (lethargic) is a priority sign'],
        categories: { emergency: 'Treat immediately', priority: 'Assess and treat promptly, ahead of the queue', non_urgent: 'Wait in the queue' },
        exam_systems: EXAM_SYSTEMS
    });
});

module.exports = router;
