// Reference data for sign-up forms and checklists. Public, read-only.
const express = require('express');
const pool = require('../../db/pool');
const { notFound } = require('../lib/errors');

const router = express.Router();

// GET /api/reference/cadres  -> list of cadres (nurse, clinical officer, ...) and their council
router.get('/cadres', async (req, res) => {
    const { rows } = await pool.query('SELECT code, name, regulator FROM cadres WHERE active ORDER BY name');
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
        `SELECT code, name, category, description, sex, min_age_years, max_age_years, fields, clinically_reviewed
         FROM assessment_modules WHERE active ORDER BY sort_order`);
    res.json({ modules: rows });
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
