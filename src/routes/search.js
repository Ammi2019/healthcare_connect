// Public search: find bookable practitioners near a point, and view one practitioner's public profile.
// Only verified, pledged and equipped practitioners are shown, and only an approximate location (~1 km).
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid } = require('../lib/validate');
const { notFound, badRequest } = require('../lib/errors');
const { rateLimit } = require('../middleware/security');
const { absolute } = require('../middleware/upload');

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
    const { rows } = await pool.query(
        `SELECT n.*, pp.photo_path IS NOT NULL AS has_photo FROM nearby_practitioners($1, $2, $3, $4, $5) n
         JOIN practitioner_profiles pp ON pp.user_id = n.practitioner_id ORDER BY n.distance_km`, [lat, lng, radius, cadre, home]);
    res.json({ count: rows.length, practitioners: rows });
});

// GET /api/practitioners/:id/slots?date=2026-10-19 — free times on one day (Zambian local time)
// Slots come from the weekly availability, minus past times and live bookings
// (database function practitioner_free_slots). Booking needs one of these exact start times.
router.get('/:id/slots', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const v = check(req.query);
    const date = v.date('date', { required: true, label: 'Date' });
    v.done();
    const { rows: [{ today }] } = await pool.query(`SELECT (now() AT TIME ZONE 'Africa/Lusaka')::date::text AS today`);
    const days = (new Date(date) - new Date(today)) / 864e5;
    if (days < 0 || days > 60) throw badRequest('Choose a date from today up to 60 days ahead.', { date: 'Out of range.' });
    const { rows: [p] } = await pool.query('SELECT practitioner_is_bookable($1) AS ok', [req.params.id]);
    if (!p || !p.ok) throw notFound('This practitioner is not available for booking.');
    const { rows } = await pool.query(
        `SELECT starts_at, ends_at, to_char(starts_at AT TIME ZONE 'Africa/Lusaka', 'HH24:MI') AS local_time
         FROM practitioner_free_slots($1, $2::date)`, [req.params.id, date]);
    res.json({ date, time_zone: 'Africa/Lusaka', slots: rows });
});

// GET /api/practitioners/:id/photo — the approved profile photo of an approved health worker.
// Public, like the profile itself: patients see who will come.
router.get('/:id/photo', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const { rows: [p] } = await pool.query(
        `SELECT photo_path FROM practitioner_profiles WHERE user_id = $1 AND verification_status = 'approved' AND photo_path IS NOT NULL`, [req.params.id]);
    if (!p) throw notFound('No photo.');
    res.set('Cache-Control', 'public, max-age=300');
    res.sendFile(absolute(p.photo_path));
});

// GET /api/practitioners/:id — public profile (bookable practitioners only)
router.get('/:id', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const { rows: [p] } = await pool.query(
        `SELECT pp.user_id AS id, pp.full_name, c.name AS cadre, c.regulator, pp.registration_number,
                pp.specialties, pp.languages, pp.bio, pp.offers_clinic_visits, pp.offers_home_visits, pp.offers_teleconsult,
                pp.consultation_fee, pp.service_radius_km,
                round(pp.latitude::numeric, 2) AS approx_latitude, round(pp.longitude::numeric, 2) AS approx_longitude,
                pp.verified_at, pp.photo_path IS NOT NULL AS has_photo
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
