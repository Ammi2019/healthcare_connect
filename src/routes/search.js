// Public search: find bookable practitioners near a point, and view one practitioner's public profile.
// Only verified, pledged and equipped practitioners are shown, and only an approximate location (~1 km).
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid } = require('../lib/validate');
const { notFound } = require('../lib/errors');
const { rateLimit } = require('../middleware/security');

const router = express.Router();
router.use(rateLimit({ windowMs: 60 * 1000, max: 60 }));

// GET /api/practitioners/nearby?lat=-13.63&lng=32.64&radius_km=10&cadre=nurse&home_visit=true
router.get('/nearby', async (req, res) => {
    const v = check(req.query);
    const lat = v.number('lat', { required: true, min: -90, max: 90, label: 'Latitude' });
    const lng = v.number('lng', { required: true, min: -180, max: 180, label: 'Longitude' });
    const radius = v.number('radius_km', { min: 0.5, max: 100, label: 'Radius' }) || 10;
    const cadre = v.string('cadre', { max: 40 });
    const home = v.bool('home_visit');
    v.done();
    const { rows } = await pool.query('SELECT * FROM nearby_practitioners($1, $2, $3, $4, $5)', [lat, lng, radius, cadre, home]);
    res.json({ count: rows.length, practitioners: rows });
});

// GET /api/practitioners/:id — public profile (bookable practitioners only)
router.get('/:id', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const { rows: [p] } = await pool.query(
        `SELECT pp.user_id AS id, pp.full_name, c.name AS cadre, c.regulator, pp.registration_number,
                pp.specialties, pp.languages, pp.bio, pp.offers_clinic_visits, pp.offers_home_visits, pp.offers_teleconsult,
                pp.consultation_fee, pp.service_radius_km,
                round(pp.latitude::numeric, 2) AS approx_latitude, round(pp.longitude::numeric, 2) AS approx_longitude,
                pp.verified_at
         FROM practitioner_profiles pp JOIN cadres c ON c.code = pp.cadre_code
         WHERE pp.user_id = $1 AND practitioner_is_bookable(pp.user_id)`, [req.params.id]);
    if (!p) throw notFound('This practitioner is not available for booking.');
    const { rows: slots } = await pool.query(
        `SELECT weekday, to_char(start_time, 'HH24:MI') AS start_time, to_char(end_time, 'HH24:MI') AS end_time, slot_minutes
         FROM availability_slots WHERE practitioner_id = $1 ORDER BY weekday, start_time`, [p.id]);
    const { rows: [rating] } = await pool.query(
        `SELECT round(avg(r.rating)::numeric, 1) AS average, count(*)::int AS count FROM reviews r
         JOIN bookings b ON b.id = r.booking_id WHERE b.practitioner_id = $1 AND r.moderation_status = 'published'`, [p.id]);
    res.json({ practitioner: { ...p, badges: ['Council licence verified', 'Confidentiality pledge signed', 'Essential equipment checked'] }, availability: slots, rating });
});

module.exports = router;
