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
const workspace = require('../lib/workspace');
const { check, isUuid } = require('../lib/validate');
const { badRequest, notFound, conflict, forbidden } = require('../lib/errors');
const { audit, notify, transaction } = require('../lib/audit');
const { patientIdsFor, resolvePatient } = require('../lib/patients');
const { inZambia } = require('../lib/validate');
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
    LEFT JOIN practitioner_profiles pp ON pp.user_id = b.practitioner_id   -- empty for an open request
    LEFT JOIN cadres c ON c.code = pp.cadre_code
    LEFT JOIN users prac ON prac.id = pp.user_id`;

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
        out.open_request = !b.practitioner_id;   // "any health worker near me", not taken yet
        out.practitioner = b.practitioner_id
            ? { id: b.practitioner_id, name: b.practitioner_name, cadre: b.cadre_name, has_photo: b.practitioner_has_photo }
            : null;
        if (live && out.practitioner) {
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

/**
 * Where the staff member is at check-in or check-out: captured automatically by the app when it can.
 * It NEVER stops the visit (owner's rule, migration 015): a missing point or one outside Zambia is
 * only recorded as such.
 */
function visitPoint(body) {
    const lat = Number(body && body.latitude), lng = Number(body && body.longitude);
    const ok = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
    return { latitude: ok ? lat : null, longitude: ok ? lng : null, status: !ok ? 'unavailable' : inZambia(lat, lng) ? 'captured' : 'outside_zambia' };
}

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
    if (lat !== null && lng !== null && !inZambia(lat, lng)) v.fail('visit_latitude', 'The visit location must be in Zambia.');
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
    // Owner's rule: a visit is not limited to the practitioner's service area, only to Zambia.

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

// ---------- Nearby requests: "any health worker near me" ----------
const GROUPS = ['clinical', 'pharmacy', 'laboratory', 'records'];

// POST /api/bookings/open
//   { type: home|clinic, starts_at, reason, visit_latitude, visit_longitude, visit_landmarks?,
//     staff_group?: clinical|pharmacy|laboratory|records (default clinical), patient_id? }
// Staff near the patient are notified; the first one to take it gets the booking.
router.post('/open', async (req, res) => {
    if (req.user.role !== 'patient') throw forbidden('Only patients and guardians can ask for a visit.');
    const v = check(req.body);
    const type = v.oneOf('type', ['home', 'clinic'], { required: true, label: 'Visit type' });
    const startsRaw = v.string('starts_at', { required: true, max: 40, label: 'When' });
    const reason = v.string('reason', { required: true, min: 3, max: 1000, label: 'Reason for the visit' });
    const lat = v.number('visit_latitude', { required: true, min: -90, max: 90, label: 'Your location' });
    const lng = v.number('visit_longitude', { required: true, min: -180, max: 180, label: 'Your location' });
    const landmarks = v.string('visit_landmarks', { max: 300, label: 'Landmarks' });
    const group = v.oneOf('staff_group', GROUPS) || 'clinical';
    const patientRequested = v.string('patient_id', { max: 40 });
    const startsAt = startsRaw ? new Date(startsRaw) : null;
    if (startsRaw && (isNaN(startsAt) || !/[zZ]|[+-]\d\d:?\d\d$/.test(startsRaw))) {
        v.fail('starts_at', 'Give the time with its time zone, e.g. 2026-10-19T08:00:00+02:00.');
    } else if (startsAt && startsAt < new Date(Date.now() - 5 * 60 * 1000)) v.fail('starts_at', 'Choose a time from now on.');
    if (lat !== null && lng !== null && !inZambia(lat, lng)) v.fail('visit_latitude', 'The visit location must be in Zambia.');
    v.done();
    const patientId = await resolvePatient(req.user.id, patientRequested);
    const ends = new Date(startsAt.getTime() + 60 * 60 * 1000);
    const { booking, told } = await transaction(async db => {
        const { rows: [b] } = await db.query(
            `INSERT INTO bookings (patient_id, practitioner_id, type, starts_at, ends_at, reason,
                                   visit_latitude, visit_longitude, visit_landmarks, wanted_staff_group, created_by)
             VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
            [patientId, type, startsAt.toISOString(), ends.toISOString(), reason, lat, lng, landmarks, group, req.user.id]);
        // One INSERT for everyone nearby, however many there are
        const { rowCount } = await db.query(
            `INSERT INTO notifications (user_id, title, body, link)
             SELECT n.staff_id, $1, $2 || ' · ' || n.distance_km || ' km away', $3
             FROM staff_near($4, $5, $6) n`,
            [`Nearby ${TYPE_WORDS[type]} request`, reason, `/work/nearby?booking=${b.id}`, lat, lng, group]);
        await audit(req, 'booking.open_request', 'booking', b.id, { type, staff_group: group, staff_told: rowCount }, db);
        return { booking: b, told: rowCount };
    });
    const { rows: [full] } = await pool.query(BOOKING_SQL + ' WHERE b.id = $1', [booking.id]);
    res.status(201).json({
        booking: shape(full, 'patient'), staff_told: told,
        message: told ? `Sent to ${told} health worker${told === 1 ? '' : 's'} near you. You will be told when one accepts.`
                      : 'No health worker is available near you right now. Your request stays open and anyone who comes near can take it.'
    });
});

// GET /api/bookings/nearby?latitude=&longitude=   (staff)
// Open requests near you. Sending your position also updates where you are, so you are told about
// new requests around you for the next 12 hours.
router.get('/nearby', requireRole('practitioner'), async (req, res) => {
    const v = check(req.query);
    const pt = readPoint(v, false, 'for your position');
    v.done();
    if (pt.latitude !== null) {
        await pool.query(
            `UPDATE practitioner_profiles SET last_latitude = $2, last_longitude = $3, last_located_at = now() WHERE user_id = $1`,
            [req.user.id, pt.latitude, pt.longitude]);
    }
    const { rows: [me] } = await pool.query(
        `SELECT pp.latitude, pp.longitude, pp.last_latitude, pp.last_longitude, pp.last_located_at > now() - interval '12 hours' AS fresh,
                COALESCE(pp.service_radius_km, 25)::float AS radius_km, c.staff_group
         FROM practitioner_profiles pp JOIN cadres c ON c.code = pp.cadre_code WHERE pp.user_id = $1`, [req.user.id]);
    const from = me && me.fresh && me.last_latitude !== null ? [me.last_latitude, me.last_longitude]
        : me && me.latitude !== null ? [me.latitude, me.longitude] : null;
    if (!from) return res.json({ requests: [], radius_km: me ? me.radius_km : 25, located: false });
    const { rows } = await pool.query(
        `SELECT b.id, b.type, b.starts_at, b.reason, b.visit_landmarks, b.wanted_staff_group, b.created_at,
                pa.sex AS patient_sex, pa.date_of_birth AS patient_dob,
                round((earth_distance(ll_to_earth($1, $2), ll_to_earth(b.visit_latitude, b.visit_longitude)) / 1000)::numeric, 1)::float AS distance_km
         FROM bookings b JOIN patients pa ON pa.id = b.patient_id
         WHERE b.practitioner_id IS NULL AND b.status = 'requested' AND b.ends_at > now()
           AND (b.wanted_staff_group IS NULL OR b.wanted_staff_group = $4)
           AND earth_box(ll_to_earth($1, $2), $3 * 1000) @> ll_to_earth(b.visit_latitude, b.visit_longitude)
           AND earth_distance(ll_to_earth($1, $2), ll_to_earth(b.visit_latitude, b.visit_longitude)) <= $3 * 1000
         ORDER BY distance_km, b.starts_at LIMIT 50`, [from[0], from[1], me.radius_km, me.staff_group]);
    res.json({
        located: true, radius_km: me.radius_km,
        // the exact pin and the patient's name are shared only with the staff member who takes the request
        requests: rows.map(r => ({ id: r.id, type: r.type, starts_at: r.starts_at, reason: r.reason, staff_group: r.wanted_staff_group,
            distance_km: r.distance_km, landmarks: r.visit_landmarks, created_at: r.created_at,
            patient: { sex: r.patient_sex, age: ageFrom(r.patient_dob) } }))
    });
});

// POST /api/bookings/:id/take   (staff)  -> the open request becomes your confirmed booking
router.post('/:id/take', requireRole('practitioner'), async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound('Request not found.');
    const b = await transaction(async db => {
        // Lock the row so two staff members cannot take the same request
        const { rows: [r] } = await db.query(
            `SELECT b.id, b.type, b.status, b.practitioner_id, b.wanted_staff_group, b.ends_at, b.created_by, pa.user_id AS patient_user_id
             FROM bookings b JOIN patients pa ON pa.id = b.patient_id WHERE b.id = $1 FOR UPDATE OF b`, [req.params.id]);
        if (!r) throw notFound('Request not found.');
        if (r.practitioner_id) throw conflict(r.practitioner_id === req.user.id ? 'You have already taken this request.' : 'Another health worker has already taken this request.');
        if (r.status !== 'requested' || r.ends_at < new Date()) throw conflict('This request is no longer open.');
        await db.query(`UPDATE bookings SET practitioner_id = $2, claimed_at = now() WHERE id = $1`, [r.id, req.user.id]);
        await db.query(`UPDATE bookings SET status = 'confirmed' WHERE id = $1`, [r.id]);
        await audit(req, 'booking.take', 'booking', r.id, null, db);
        return r;
    });
    const { rows: [full] } = await pool.query(BOOKING_SQL + ' WHERE b.id = $1', [b.id]);
    await notify(patientContact(b), `${full.practitioner_name} accepted your ${TYPE_WORDS[b.type]} request`, null, `/bookings/${b.id}`);
    res.json({ booking: shape(full, 'practitioner'), message: 'Taken. The booking is confirmed and the patient has been told.' });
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
        const { rows: [a] } = await pool.query('SELECT can_access_patient_file($1, $2) AS ok', [b.practitioner_id, b.patient_id]);
        out.file_access = a.ok;
        // The assessments for this visit (there can be several, migration 017), each with its date,
        // time and the health care provider who made it
        const { rows: list } = await pool.query(
            `SELECT e.id, e.form_id, m.name AS module_name, e.encounter_at, e.signed_at, e.edited_at,
                    e.practitioner_id, pp.full_name AS practitioner_name, c.name AS cadre_name,
                    (e.signed_at IS NULL OR now() < encounter_open_until(e.encounter_at)) AS open
             FROM encounters e JOIN assessment_modules m ON m.code = e.module_code
             JOIN practitioner_profiles pp ON pp.user_id = e.practitioner_id JOIN cadres c ON c.code = pp.cadre_code
             WHERE e.booking_id = $1 ORDER BY e.encounter_at`, [b.id]);
        out.encounters = list.map(e => {
            const form = e.form_id ? workspace.getForm(e.form_id) : null;
            return { id: e.id, title: form ? `${form.group} › ${form.name}` : e.module_name, encounter_at: e.encounter_at,
                     signed: !!e.signed_at, signed_at: e.signed_at, edited_at: e.edited_at, open: e.open && !!e.form_id,   // earlier formats are read-only
                     practitioner_name: e.practitioner_name, cadre_name: e.cadre_name, mine: e.practitioner_id === req.user.id };
        });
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

// POST /api/bookings/:id/check-in  { latitude?, longitude? }   (captured by the app when it can; never required)
// Owner's rule (November 2026): no time restriction. A confirmed visit can be started whenever the
// staff member and the patient are ready, before or after the booked time.
router.post('/:id/check-in', async (req, res) => {
    const { b, side } = await loadBooking(req);
    onlyPractitioner(side);
    const pt = visitPoint(req.body);
    if (b.status !== 'confirmed') throw conflict('Only a confirmed booking can be checked in.');
    const { rows: [u] } = await pool.query(
        `UPDATE bookings SET status = 'in_progress', checkin_at = now(), checkin_latitude = $2, checkin_longitude = $3, checkin_location_status = $4
         WHERE id = $1
         RETURNING CASE WHEN visit_latitude IS NOT NULL AND $2::float8 IS NOT NULL THEN
             round((earth_distance(ll_to_earth(visit_latitude, visit_longitude), ll_to_earth($2, $3)) / 1000)::numeric, 2) END AS km`,
        [b.id, pt.latitude, pt.longitude, pt.status]);
    await audit(req, 'booking.checkin', 'booking', b.id, { distance_from_visit_km: u.km, location: pt.status });
    await notify(patientContact(b), `${b.practitioner_name} has started your visit`, null, `/bookings/${b.id}`);
    res.json({ message: 'Checked in.', distance_from_visit_km: u.km });
});

// POST /api/bookings/:id/check-out  { latitude?, longitude? }   (captured by the app when it can; never required)
router.post('/:id/check-out', async (req, res) => {
    const { b, side } = await loadBooking(req);
    onlyPractitioner(side);
    const pt = visitPoint(req.body);
    if (b.status !== 'in_progress') throw conflict('Only a visit in progress can be checked out.');
    await pool.query(
        `UPDATE bookings SET status = 'completed', checkout_at = now(), checkout_latitude = $2, checkout_longitude = $3, checkout_location_status = $4 WHERE id = $1`,
        [b.id, pt.latitude, pt.longitude, pt.status]);
    await audit(req, 'booking.checkout', 'booking', b.id, { location: pt.status });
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
        } else if (b.practitioner_id) {
            await notify(b.practitioner_id, `${b.patient_name} cancelled a ${TYPE_WORDS[b.type]}`, reason, `/practitioner/bookings/${b.id}`, db);
        }
        await audit(req, 'booking.cancel', 'booking', b.id, { by: side, reason }, db);
    });
    res.json({ message: 'Cancelled.' });
});

module.exports = router;
