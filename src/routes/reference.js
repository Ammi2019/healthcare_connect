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

module.exports = router;
