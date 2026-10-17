// Bookings: a patient (or their guardian) requests a visit in one of a practitioner's free
// slots; the practitioner confirms, checks in, checks out, or marks a no-show; either side
// can cancel with a reason.
//
//   requested ──► confirmed ──► in_progress ──► completed
//       │             │  └────► no_show
//       └──► cancelled ◄┘
//
// The database enforces these moves (db/migrations/006_booking_rules.sql); this file adds
// who may make each move, the time windows, and what each side is allowed to see.
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid } = require('../lib/validate');
const { badRequest, notFound, conflict, forbidden } = require('../lib/errors');
const { audit, notify, transaction } = require('../lib/audit');
const { patientIdsFor, resolvePatient } = require('../lib/patients');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('patient', 'practitioner'));

const TYPES = ['clinic', 'home', 'tele'];
const OFFERS = { clinic: 'offers_clinic_visits', home: 'offers_home_visits', tele: 'offers_teleconsult' };
const TYPE_WORDS = { clinic: 'clinic visit', home: 'home visit', tele: 'teleconsultation' };
const LIVE = ['confirmed', 'in_progress'];   // contact details and the exact pin are shared only in these states

// One query used by every endpoint, so both sides always see consistent data.
const BOOKING_SQL = `
    SELECT b.*,
           pa.full_name AS patient_name, pa.patient_number, pa.sex AS patient_sex, pa.date_of_birth AS patient_dob,
           COALESCE(pa.phone, pu.phone) AS patient_phone, pa.user_id AS patient_user_id,
           pp.full_name AS practitioner_name, c.name AS cadre_name, pp.practice_address, pp.photo_path IS NOT NULL AS practitioner_has_photo,
           prac.phone AS practitioner_phone,
           CASE WHEN b.visit_latitude IS NOT NULL AND pp.latitude IS NOT NULL THEN
                round((earth_distance(ll_to_earth(pp.latitude, pp.longitude), ll_to_earth(b.visit_latitude, b.visit_longitude)) / 1000)::numeric, 1)
           END AS visit_distance_km,
           (now() >= b.starts_at - interval '30 minutes' AND now() <= b.ends_at) AS in_checkin_window,
           (now() > b.starts_at + interval '15 minutes') AS past_no_show_time
    FROM bookings b
    JOIN patients pa ON pa.id = b.patient_id
    LEFT JOIN users pu ON pu.id = pa.user_id
    JOIN practitioner_profiles pp ON pp.user_id = b.practitioner_id
    JOIN cadres c ON c.code = pp.cadre_code
    JOIN users prac ON prac.id = pp.user_id`;

const ageFrom = dob => {
    if (!dob) return null;
    const d = new Date(dob), now = new Date();
    return now.getFullYear() - d.getFullYear() - (now < new Date(now.getFullYear(), d.getMonth(), d.getDate()) ? 1 : 0);
};

/**
 * Shape a booking row for one side. A booking is visible to its practitioner and to
 * whoever may act for its patient; phone numbers and the exact home-visit pin are only
 * shared once the booking is confirmed, and stop being shared once it is closed.
 * @param {object} b     row from BOOKING_SQL
 * @param {'patient'|'practitioner'} side
 */
function shape(b, side) {
    const live = LIVE.includes(b.status);
    const out = {
        id: b.id, type: b.type, status: b.status, starts_at: b.starts_at, ends_at: b.ends_at,
        reason: b.reason, fee: b.fee, created_at: b.created_at,
        checkin_at: b.checkin_at, checkout_at: b.checkout_at, cancel_reason: b.cancel_reason
    };
    if (side === 'patient') {
        out.patient = { id: b.patient_id, number: b.patient_number, name: b.patient_name };
        out.practitioner = { id: b.practitioner_id, name: b.practitioner_name, cadre: b.cadre_name, has_photo: b.practitioner_has_photo };
        if (live) {
            out.practitioner.phone = b.practitioner_phone;
            if (b.type === 'clinic') out.practitioner.practice_address = b.practice_address;
        }
        if (b.type === 'home') out.visit = { latitude: b.visit_latitude, longitude: b.visit_longitude, landmarks: b.visit_landmarks };
    } else {
        out.patient = { id: b.patient_id, number: b.patient_number, name: b.patient_name, sex: b.patient_sex, age: ageFrom(b.patient_dob) };
        if (b.type === 'home') {
            out.visit = { distance_km: b.visit_distance_km };   // how far, before deciding to accept
            if (live) Object.assign(out.visit, { latitude: b.visit_latitude, longitude: b.visit_longitude, landmarks: b.visit_landmarks });
        }
        if (live) out.patient.phone = b.patient_phone;
    }
    return out;
}

/**
 * Load one booking and work out which side the signed-in user is on.
 * Anyone else gets 404, so the booking's existence is not revealed.
 * @returns {Promise<{ b: object, side: 'patient'|'practitioner' }>}
 */
async function loadBooking(req) {
    if (!isUuid(req.params.id)) throw notFound('Booking not found.');
    const { rows: [b] } = await pool.query(BOOKING_SQL + ' WHERE b.id = $1', [req.params.id]);
    if (!b) throw notFound('Booking not found.');
    if (req.user.role === 'practitioner' && b.practitioner_id === req.user.id) return { b, side: 'practitioner' };
    if (req.user.role === 'patient' && (await patientIdsFor(req.user.id)).includes(b.patient_id)) return { b, side: 'patient' };
    throw notFound('Booking not found.');
}

const onlyPractitioner = side => { if (side !== 'practitioner') throw forbidden('Only the practitioner can do this.'); };

/** Who to tell on the patient side: the account that made the booking, or the patient's own account. */
const patientContact = b => b.created_by || b.patient_user_id;

/** Read an optional/required GPS point from the body. */
function readPoint(v, required, label) {
    const latitude = v.number('latitude', { min: -90, max: 90, required, label: 'Latitude' });
    const longitude = v.number('longitude', { min: -180, max: 180, required, label: 'Longitude' });
    if ((latitude === null) !== (longitude === null)) v.fail('latitude', `Give both latitude and longitude ${label}.`);
    return { latitude, longitude };
}

// ---------- Create ----------
// POST /api/bookings
//   { practitioner_id, type: clinic|home|tele, starts_at: "2026-10-19T08:00:00+02:00", reason?,
//     visit_latitude?, visit_longitude?, visit_landmarks?   (required for home visits)
//     patient_id?        (only when booking for someone you are a guardian of) }
// Booking does NOT open the patient file: the practitioner asks for access separately
// (POST /api/bookings/:id/request-access) and the patient decides.
router.post('/', async (req, res) => {
    if (req.user.role !== 'patient') throw forbidden('Only patients and guardians can make bookings.');
    const v = check(req.body);
    const practitionerId = v.string('practitioner_id', { required: true, max: 40, label: 'Practitioner' });
    const type = v.oneOf('type', TYPES, { required: true, label: 'Visit type' });
    const startsRaw = v.string('starts_at', { required: true, max: 40, label: 'Start time' });
    const reason = v.string('reason', { max: 1000, label: 'Reason for the visit' });
    const patientRequested = v.string('patient_id', { max: 40 });
    const lat = v.number('visit_latitude', { min: -90, max: 90, label: 'Visit latitude' });
    const lng = v.number('visit_longitude', { min: -180, max: 180, label: 'Visit longitude' });
    const landmarks = v.string('visit_landmarks', { max: 300, label: 'Landmarks' });
    if (practitionerId && !isUuid(practitionerId)) v.fail('practitioner_id', 'Choose a practitioner from the search results.');
    const startsAt = startsRaw ? new Date(startsRaw) : null;
    if (startsRaw && (isNaN(startsAt) || !/[zZ]|[+-]\d\d:?\d\d$/.test(startsRaw))) {
        v.fail('starts_at', 'Give the start time with its time zone, e.g. 2026-10-19T08:00:00+02:00.');
    }
    if (type === 'home' && (lat === null || lng === null)) v.fail('visit_latitude', 'Pin the location for a home visit.');
    v.done();

    const patientId = await resolvePatient(req.user.id, patientRequested);
    const { rows: [p] } = await pool.query(
        `SELECT pp.user_id, pp.full_name, pp.offers_clinic_visits, pp.offers_home_visits, pp.offers_teleconsult,
                pp.consultation_fee, pp.service_radius_km, practitioner_is_bookable(pp.user_id) AS bookable,
                CASE WHEN $2::float8 IS NOT NULL AND pp.latitude IS NOT NULL THEN
                     earth_distance(ll_to_earth(pp.latitude, pp.longitude), ll_to_earth($2, $3)) / 1000 END AS distance_km
         FROM practitioner_profiles pp WHERE pp.user_id = $1`, [practitionerId, lat, lng]);
    if (!p || !p.bookable) throw notFound('This practitioner is not available for booking.');
    if (!p[OFFERS[type]]) throw conflict(`${p.full_name} does not offer ${TYPE_WORDS[type]}s.`);
    if (type === 'home' && p.service_radius_km && p.distance_km > Number(p.service_radius_km)) {
        throw conflict(`That location is ${p.distance_km.toFixed(1)} km away, outside the ${p.service_radius_km} km ${p.full_name} covers.`);
    }

    const { rows: [slot] } = await pool.query(
        `SELECT starts_at, ends_at FROM practitioner_free_slots($1, ($2::timestamptz AT TIME ZONE 'Africa/Lusaka')::date)
         WHERE starts_at = $2::timestamptz`, [p.user_id, startsAt.toISOString()]);
    if (!slot) throw conflict('That time is not free. Choose one of the times listed for this practitioner.');

    const booking = await transaction(async db => {
        const { rows: [b] } = await db.query(
            `INSERT INTO bookings (patient_id, practitioner_id, type, starts_at, ends_at, reason, fee,
                                   visit_latitude, visit_longitude, visit_landmarks, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
            [patientId, p.user_id, type, slot.starts_at, slot.ends_at, reason, p.consultation_fee,
             type === 'home' ? lat : null, type === 'home' ? lng : null, type === 'home' ? landmarks : null, req.user.id]);
        await notify(p.user_id, `New ${TYPE_WORDS[type]} request`, reason, `/practitioner/bookings/${b.id}`, db);
        await audit(req, 'booking.create', 'booking', b.id, { practitioner_id: p.user_id, type }, db);
        return b;
    });
    const { rows: [full] } = await pool.query(BOOKING_SQL + ' WHERE b.id = $1', [booking.id]);
    res.status(201).json({ booking: shape(full, 'patient'), message: `Requested. ${p.full_name} will confirm.` });
});

// ---------- Read ----------
// GET /api/bookings?status=&when=upcoming|past
// Patients see bookings for everyone they act for; practitioners see their own.
router.get('/', async (req, res) => {
    const v = check(req.query);
    const status = v.oneOf('status', ['requested', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show']);
    const when = v.oneOf('when', ['upcoming', 'past']);
    v.done();
    const side = req.user.role;
    const who = side === 'practitioner'
        ? { sql: 'b.practitioner_id = $1', value: req.user.id }
        : { sql: 'b.patient_id = ANY($1::uuid[])', value: await patientIdsFor(req.user.id) };
    const { rows } = await pool.query(
        `${BOOKING_SQL}
         WHERE ${who.sql}
           AND ($2::booking_status IS NULL OR b.status = $2)
           AND ($3::text IS NULL OR ($3 = 'upcoming' AND b.ends_at >= now()) OR ($3 = 'past' AND b.ends_at < now()))
         ORDER BY b.starts_at ${when === 'past' ? 'DESC' : 'ASC'} LIMIT 200`, [who.value, status, when]);
    res.json({ bookings: rows.map(b => shape(b, side)) });
});

// GET /api/bookings/:id
// The practitioner also sees whether they can open the patient's file right now.
router.get('/:id', async (req, res) => {
    const { b, side } = await loadBooking(req);
    const out = shape(b, side);
    if (side === 'practitioner') {
        const { rows: [a] } = await pool.query(
            `SELECT can_access_patient_file($1, $2) AS ok,
                    (SELECT json_build_object('id', id, 'signed', signed_at IS NOT NULL) FROM encounters WHERE booking_id = $3) AS encounter`,
            [b.practitioner_id, b.patient_id, b.id]);
        out.file_access = a.ok;
        out.encounter = a.encounter;   // the assessment (record card) for this visit, if started
    }
    res.json({ booking: out });
});

// ---------- Practitioner moves ----------
// POST /api/bookings/:id/confirm
router.post('/:id/confirm', async (req, res) => {
    const { b, side } = await loadBooking(req);
    onlyPractitioner(side);
    if (b.status !== 'requested') throw conflict(`This booking is ${b.status.replace('_', ' ')}, not waiting for confirmation.`);
    await transaction(async db => {
        await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [b.id]);
        await notify(patientContact(b), `${b.practitioner_name} confirmed your ${TYPE_WORDS[b.type]}`, null, `/bookings/${b.id}`, db);
        await audit(req, 'booking.confirm', 'booking', b.id, null, db);
    });
    res.json({ message: 'Confirmed.' });
});

// POST /api/bookings/:id/check-in  { latitude, longitude }   (location required for home visits)
// Allowed from 30 minutes before the start until the booked end time.
router.post('/:id/check-in', async (req, res) => {
    const { b, side } = await loadBooking(req);
    onlyPractitioner(side);
    const v = check(req.body);
    const pt = readPoint(v, b.type === 'home', 'for the check-in');
    v.done();
    if (b.status !== 'confirmed') throw conflict('Only a confirmed booking can be checked in.');
    if (!b.in_checkin_window) throw conflict('Check-in opens 30 minutes before the visit and closes at its end time.');
    const { rows: [u] } = await pool.query(
        `UPDATE bookings SET status = 'in_progress', checkin_at = now(), checkin_latitude = $2, checkin_longitude = $3
         WHERE id = $1
         RETURNING CASE WHEN visit_latitude IS NOT NULL AND $2::float8 IS NOT NULL THEN
             round((earth_distance(ll_to_earth(visit_latitude, visit_longitude), ll_to_earth($2, $3)) / 1000)::numeric, 2) END AS km`,
        [b.id, pt.latitude, pt.longitude]);
    await audit(req, 'booking.checkin', 'booking', b.id, { distance_from_visit_km: u.km });
    await notify(patientContact(b), `${b.practitioner_name} has started your visit`, null, `/bookings/${b.id}`);
    res.json({ message: 'Checked in.', distance_from_visit_km: u.km });
});

// POST /api/bookings/:id/check-out  { latitude, longitude }   (location required for home visits)
router.post('/:id/check-out', async (req, res) => {
    const { b, side } = await loadBooking(req);
    onlyPractitioner(side);
    const v = check(req.body);
    const pt = readPoint(v, b.type === 'home', 'for the check-out');
    v.done();
    if (b.status !== 'in_progress') throw conflict('Only a visit in progress can be checked out.');
    await pool.query(
        `UPDATE bookings SET status = 'completed', checkout_at = now(), checkout_latitude = $2, checkout_longitude = $3 WHERE id = $1`,
        [b.id, pt.latitude, pt.longitude]);
    await audit(req, 'booking.checkout', 'booking', b.id);
    await notify(patientContact(b), `Your visit with ${b.practitioner_name} is complete`, null, `/bookings/${b.id}`);
    res.json({ message: 'Visit completed.' });
});

// POST /api/bookings/:id/no-show   (from 15 minutes after the start time)
router.post('/:id/no-show', async (req, res) => {
    const { b, side } = await loadBooking(req);
    onlyPractitioner(side);
    if (b.status !== 'confirmed') throw conflict('Only a confirmed booking can be marked as a no-show.');
    if (!b.past_no_show_time) throw conflict('You can mark a no-show from 15 minutes after the start time.');
    await pool.query(`UPDATE bookings SET status = 'no_show' WHERE id = $1`, [b.id]);
    await audit(req, 'booking.no_show', 'booking', b.id);
    await notify(patientContact(b), 'Visit marked as missed', `${b.practitioner_name} recorded that the visit did not take place.`, `/bookings/${b.id}`);
    res.json({ message: 'Marked as a no-show.' });
});

// POST /api/bookings/:id/request-access  { reason, scope?: single_visit|ongoing }
// Ask the patient to let you open their file. The patient approves or declines in /api/my-file/requests.
router.post('/:id/request-access', async (req, res) => {
    const { b, side } = await loadBooking(req);
    onlyPractitioner(side);
    const v = check(req.body);
    const reason = v.string('reason', { required: true, min: 5, max: 500, label: 'Why you need the file' });
    const scope = v.oneOf('scope', ['single_visit', 'ongoing']) || 'single_visit';
    v.done();
    const { rows: [a] } = await pool.query('SELECT can_access_patient_file($1, $2) AS ok', [b.practitioner_id, b.patient_id]);
    if (a.ok) throw conflict('You already have access to this patient\'s file.');
    const { rows: [r] } = await pool.query(
        `INSERT INTO file_access_requests (patient_id, practitioner_id, booking_id, scope_requested, reason)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`, [b.patient_id, b.practitioner_id, b.id, scope, reason]);
    await notify(patientContact(b), `${b.practitioner_name} asks to open your patient file`, reason, '/my-file/requests');
    await audit(req, 'consent.request', 'patient', b.patient_id, { request_id: r.id, booking_id: b.id, scope });
    res.status(201).json({ request_id: r.id, message: 'Request sent. The patient will approve or decline it.' });
});

// ---------- Either side ----------
// POST /api/bookings/:id/cancel  { reason }
// Patients can cancel requested or confirmed bookings; practitioners can decline a request
// or cancel a confirmed booking. The time slot becomes free again straight away.
router.post('/:id/cancel', async (req, res) => {
    const { b, side } = await loadBooking(req);
    const v = check(req.body);
    const reason = v.string('reason', { required: true, min: 3, max: 500, label: 'Reason' });
    v.done();
    if (!['requested', 'confirmed'].includes(b.status)) throw conflict(`A ${b.status.replace('_', ' ')} booking cannot be cancelled.`);
    await transaction(async db => {
        await db.query(`UPDATE bookings SET status = 'cancelled', cancelled_by = $2, cancel_reason = $3 WHERE id = $1`, [b.id, req.user.id, reason]);
        if (side === 'practitioner') {
            await notify(patientContact(b), `${b.practitioner_name} cancelled your ${TYPE_WORDS[b.type]}`, reason, `/bookings/${b.id}`, db);
        } else {
            await notify(b.practitioner_id, `${b.patient_name} cancelled a ${TYPE_WORDS[b.type]}`, reason, `/practitioner/bookings/${b.id}`, db);
        }
        await audit(req, 'booking.cancel', 'booking', b.id, { by: side, reason }, db);
    });
    res.json({ message: 'Cancelled.' });
});

module.exports = router;
