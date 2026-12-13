// The patient registry, for staff (clinical, pharmacy, laboratory and records).
//
//   GET  /api/registry/search?q=         find any registered patient by name, patient number, phone or NRC
//   POST /api/registry/patients          register a new patient (walk-in) — checks for duplicates first
//   GET  /api/registry/my-patients       patients you have seen, most recent first (paged)
//   GET  /api/registry/patients/:id      one patient's identity card + whether you can open the file
//
// Search shows IDENTITY details only (name, number, sex, age, district, masked phone). The file
// opens only for staff with access (a booked session, or having seen the patient — migration 013).
// Every search is written to the audit log; staff sign a pledge to search only for patients in
// their care. Built for a large registry: trigram (fuzzy) name index, exact NRC hash, paging.
const express = require('express');
const pool = require('../../db/pool');
const { check, isUuid, normalisePhone } = require('../lib/validate');
const { badRequest, notFound, conflict, forbidden } = require('../lib/errors');
const { audit, transaction } = require('../lib/audit');
const { encrypt, decrypt, mask, lookupHash, normaliseNrc, formatNrc } = require('../lib/crypto');
const { requireAuth, requireRole } = require('../middleware/auth');
const { rateLimit } = require('../middleware/security');

const router = express.Router();
router.use(requireAuth, requireRole('practitioner'));

// Only approved staff use the registry (licence, where needed, and the confidentiality pledge)
router.use(async (req, res, next) => {
    const { rows: [a] } = await pool.query('SELECT practitioner_is_approved($1) AS ok', [req.user.id]);
    if (!a.ok) throw forbidden('Your staff profile must be approved before you can search or register patients.');
    next();
});

// Generous for a busy front desk, but stops anyone from paging through the whole registry
const searchLimit = rateLimit({ windowMs: 10 * 60 * 1000, max: 300, key: req => 'registry|' + req.user.id,
    message: 'Too many searches. Please wait a few minutes.' });

const maskPhone = p => (p ? p.slice(0, 7) + '***' + p.slice(-3) : null);

// Identity columns shared by every list, plus your relationship to the patient
const IDENTITY_SQL = `
    SELECT p.id, p.patient_number, p.full_name, p.sex, p.date_of_birth,
           date_part('year', age(p.date_of_birth))::int AS age_years,
           p.phone, d.name AS district, t.name AS town, p.nrc_encrypted IS NOT NULL AS has_nrc,
           cr.first_seen_at, cr.last_seen_at, cr.visits,
           (cr.staff_id IS NOT NULL) AS my_patient,
           can_access_patient_file($1, p.id) AS can_open
    FROM patients p
    LEFT JOIN districts d ON d.id = p.district_id
    LEFT JOIN towns t ON t.id = p.town_id
    LEFT JOIN care_relationships cr ON cr.patient_id = p.id AND cr.staff_id = $1`;

/** The card shown in lists. The full phone number is shown only to staff who can open the file. */
const card = r => ({
    id: r.id, patient_number: r.patient_number, full_name: r.full_name, sex: r.sex,
    date_of_birth: r.date_of_birth, age_years: r.age_years, district: r.district, town: r.town,
    phone: r.can_open ? r.phone : maskPhone(r.phone), has_nrc: r.has_nrc,
    my_patient: r.my_patient, can_open: r.can_open,
    ...(r.my_patient ? { first_seen_at: r.first_seen_at, last_seen_at: r.last_seen_at, visits: r.visits } : {}),
    ...(r.score !== undefined ? { match: r.match } : {})
});

// ---------- Search ----------
// GET /api/registry/search?q=Mary Banda&sex=female&born=1990&page=1
//   q: a name (fuzzy: "mery banda" finds "Mary Banda"), a patient number (HC000123 or HC000123-64),
//      a phone number (0971234567 or +260971234567) or an NRC (123456/78/9)
//   sex, born (year of birth): optional, narrow a common name
// 20 results per page, at most 5 pages.
router.get('/search', searchLimit, async (req, res) => {
    const v = check(req.query);
    const q = v.string('q', { required: true, min: 3, max: 80, label: 'Search' });   // 3+: the trigram index needs three letters
    const sex = v.oneOf('sex', ['female', 'male']);
    const born = v.number('born', { integer: true, min: 1900, max: new Date().getFullYear(), label: 'Year of birth' });
    const page = v.number('page', { integer: true, min: 1, max: 5, label: 'Page' }) || 1;
    v.done();
    const PER_PAGE = 20;
    const filters = 'AND ($3::sex IS NULL OR p.sex = $3) AND ($4::int IS NULL OR date_part(\'year\', p.date_of_birth) = $4)';
    const nrc = normaliseNrc(q);
    const phone = /^[+\d][\d\s-]{6,}$/.test(q) ? safePhone(q) : null;
    let kind, rows;
    if (nrc) {
        kind = 'nrc';
        ({ rows } = await pool.query(`${IDENTITY_SQL} WHERE p.nrc_hash = $2 ${filters}`, [req.user.id, lookupHash(nrc), sex, born]));
    } else if (/^hc\d{1,}(-\d{0,2})?$/i.test(q.replace(/\s/g, ''))) {
        kind = 'patient_number';
        ({ rows } = await pool.query(
            `${IDENTITY_SQL} WHERE p.patient_number LIKE $2 ${filters} ORDER BY p.patient_number LIMIT ${PER_PAGE} OFFSET $5`,
            [req.user.id, q.replace(/\s/g, '').toUpperCase() + '%', sex, born, (page - 1) * PER_PAGE]));
    } else if (phone) {
        kind = 'phone';
        ({ rows } = await pool.query(`${IDENTITY_SQL} WHERE (p.phone = $2 OR p.next_of_kin_phone = $2) ${filters} LIMIT 50`,
            [req.user.id, phone, sex, born]));
    } else {
        kind = 'name';
        // % uses the trigram index for fuzzy matches; LIKE catches part of a name ("band" -> "Banda").
        // The page is picked first from the index, then only those 20 rows get the access checks.
        ({ rows } = await pool.query(
            `WITH c AS (
                 SELECT p.id, similarity(lower(p.full_name), lower($2)) AS s, (cr.staff_id IS NOT NULL) AS mine, p.full_name
                 FROM patients p
                 LEFT JOIN care_relationships cr ON cr.patient_id = p.id AND cr.staff_id = $1
                 WHERE (lower(p.full_name) % lower($2) OR lower(p.full_name) LIKE '%' || lower($2) || '%') ${filters}
                 ORDER BY mine DESC, s DESC, p.full_name, p.id
                 LIMIT ${PER_PAGE} OFFSET $5)
             ${IDENTITY_SQL} JOIN c ON c.id = p.id
             ORDER BY c.mine DESC, c.s DESC, c.full_name, p.id`,
            [req.user.id, q, sex, born, (page - 1) * PER_PAGE]));
    }
    await audit(req, 'registry.search', null, null, { kind, q: kind === 'nrc' ? '[NRC]' : q, results: rows.length });
    res.json({ kind, page, more: rows.length === PER_PAGE && page < 5, patients: rows.map(card) });
});

const safePhone = q => normalisePhone(q) || null;   // undefined (not a phone number) -> null

// ---------- One patient ----------
// GET /api/registry/patients/:id
router.get('/patients/:id', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound('Patient not found.');
    const { rows: [r] } = await pool.query(`${IDENTITY_SQL} WHERE p.id = $2`, [req.user.id, req.params.id]);
    if (!r) throw notFound('Patient not found.');
    const out = card(r);
    if (r.can_open) {
        const { rows: [x] } = await pool.query(
            'SELECT nrc_encrypted, address_text, home_landmarks, next_of_kin_name, next_of_kin_phone FROM patients WHERE id = $1', [r.id]);
        Object.assign(out, { nrc: x.nrc_encrypted ? mask(decrypt(x.nrc_encrypted)) : null, address: x.address_text,
            landmarks: x.home_landmarks, next_of_kin_name: x.next_of_kin_name, next_of_kin_phone: x.next_of_kin_phone });
    }
    // Your bookings with this patient that are still open (to start the visit from)
    const { rows: bookings } = await pool.query(
        `SELECT id, type, status, starts_at FROM bookings
         WHERE practitioner_id = $1 AND patient_id = $2 AND status IN ('requested', 'confirmed', 'in_progress')
         ORDER BY starts_at LIMIT 10`, [req.user.id, r.id]);
    await audit(req, 'registry.view', 'patient', r.id, { can_open: r.can_open });
    res.json({ patient: out, open_bookings: bookings });
});

// ---------- Register ----------
// POST /api/registry/patients
//   { full_name, date_of_birth, sex, phone?, nrc?, district_id, town_id | town_name,
//     address_text?, next_of_kin_name?, next_of_kin_phone?, confirm_new?: true }
// Possible duplicates (same NRC, or a very similar name with the same date of birth) are returned
// first; send confirm_new: true to register anyway (never for the same NRC).
router.post('/patients', async (req, res) => {
    const v = check(req.body);
    const full_name = v.string('full_name', { required: true, max: 150, min: 2, label: 'Full name' });
    const date_of_birth = v.date('date_of_birth', { required: true, notFuture: true, label: 'Date of birth' });
    const sex = v.oneOf('sex', ['female', 'male'], { required: true, label: 'Sex' });
    const phone = v.phone('phone');
    const nrcRaw = v.string('nrc', { max: 20, label: 'NRC' });
    const district_id = v.number('district_id', { required: true, integer: true, min: 1, label: 'District' });
    const town_id = v.number('town_id', { integer: true, min: 1, label: 'Town' });
    const town_name = v.string('town_name', { max: 80, min: 2, label: 'Town' });
    const address_text = v.string('address_text', { max: 500, label: 'Address' });
    const next_of_kin_name = v.string('next_of_kin_name', { max: 150, label: 'Next of kin' });
    const next_of_kin_phone = v.phone('next_of_kin_phone');
    const confirmNew = req.body && req.body.confirm_new === true;
    if (!town_id && !town_name) v.fail('town_id', 'Choose the town, or type its name.');
    const nrc = nrcRaw ? normaliseNrc(nrcRaw) : null;
    if (nrcRaw && !nrc) v.fail('nrc', 'Write the NRC as 123456/78/9.');
    v.done();
    const { rows: [district] } = await pool.query('SELECT id FROM districts WHERE id = $1', [district_id]);
    if (!district) throw badRequest('Please correct the highlighted fields.', { district_id: 'Choose a district from the list.' });

    if (nrc) {
        const { rows: [same] } = await pool.query('SELECT patient_number, full_name FROM patients WHERE nrc_hash = $1', [lookupHash(nrc)]);
        if (same) throw conflict(`This NRC is already registered to ${same.full_name} (${same.patient_number}). Search for them instead.`);
    }
    if (!confirmNew) {
        const { rows } = await pool.query(
            `${IDENTITY_SQL} WHERE p.date_of_birth = $2 AND similarity(lower(p.full_name), lower($3)) > 0.5 LIMIT 5`,
            [req.user.id, date_of_birth, full_name]);
        if (rows.length) {
            return res.status(409).json({
                error: 'This patient may already be registered. Check the list; if none of them is the patient, register anyway.',
                possible_matches: rows.map(card)
            });
        }
    }

    const patient = await transaction(async db => {
        const town = town_id || (await db.query(
            `INSERT INTO towns (district_id, name, added_by) VALUES ($1, $2, $3)
             ON CONFLICT (district_id, lower(btrim(name))) DO UPDATE SET name = towns.name RETURNING id`,
            [district_id, town_name, req.user.id])).rows[0].id;
        if (town_id) {
            const { rows: [t] } = await db.query('SELECT 1 FROM towns WHERE id = $1 AND district_id = $2', [town_id, district_id]);
            if (!t) throw badRequest('Please correct the highlighted fields.', { town_id: 'That town is not in the chosen district.' });
        }
        // The database gives the patient number (HC000001-64) from the district
        const { rows: [p] } = await db.query(
            `INSERT INTO patients (full_name, date_of_birth, sex, phone, district_id, town_id, address_text,
                                   next_of_kin_name, next_of_kin_phone, nrc_encrypted, nrc_hash, created_by, registered_by_staff)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, true) RETURNING id, patient_number`,
            [full_name, date_of_birth, sex, phone, district_id, town, address_text, next_of_kin_name, next_of_kin_phone,
             nrc ? encrypt(formatNrc(nrc)) : null, nrc ? lookupHash(nrc) : null, req.user.id]);
        await db.query('INSERT INTO patient_files (patient_id, updated_by) VALUES ($1, $2)', [p.id, req.user.id]);
        await audit(req, 'patient.register', 'patient', p.id, { by: 'staff' }, db);
        return p;
    });
    const { rows: [r] } = await pool.query(`${IDENTITY_SQL} WHERE p.id = $2`, [req.user.id, patient.id]);
    res.status(201).json({ patient: card(r), message: `Registered as ${patient.patient_number}. Start a visit to open their file.` });
});

// ---------- My patients ----------
// GET /api/registry/my-patients?q=&cursor=
// Everyone you have seen, most recent first. 30 per page; pass next_cursor to get the next page.
router.get('/my-patients', async (req, res) => {
    const v = check(req.query);
    const q = v.string('q', { max: 80 });
    const cursor = v.string('cursor', { max: 100 });
    v.done();
    let after = null;
    if (cursor) {
        const [ts, id] = cursor.split('|');
        if (!ts || !isUuid(id) || isNaN(Date.parse(ts))) throw badRequest('Not a valid page cursor.');
        after = { ts, id };
    }
    const { rows } = await pool.query(
        `${IDENTITY_SQL}
         WHERE cr.staff_id = $1
           AND ($2::text IS NULL OR lower(p.full_name) LIKE '%' || lower($2) || '%' OR p.patient_number ILIKE $2 || '%')
           AND ($3::timestamptz IS NULL OR (cr.last_seen_at, p.id) < ($3::timestamptz, $4::uuid))
         ORDER BY cr.last_seen_at DESC, p.id DESC
         LIMIT 31`,
        [req.user.id, q, after ? after.ts : null, after ? after.id : null]);
    const more = rows.length > 30;
    const page = rows.slice(0, 30);
    const last = page[page.length - 1];
    const { rows: [count] } = await pool.query('SELECT count(*)::int AS n FROM care_relationships WHERE staff_id = $1', [req.user.id]);
    res.json({
        total: count.n,
        patients: page.map(card),
        next_cursor: more && last ? `${new Date(last.last_seen_at).toISOString()}|${last.id}` : null
    });
});

module.exports = router;
