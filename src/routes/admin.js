// Administrator: create verifier accounts, suspend or reactivate accounts, read the audit log,
// and (owner's decision) open any patient file and share it with anyone. Every file view and
// share is written to the append-only audit log and the patient is notified.
const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../../db/pool');
const { check, isUuid } = require('../lib/validate');
const { notFound, conflict, badRequest } = require('../lib/errors');
const { audit, notify } = require('../lib/audit');
const { buildPatientFile } = require('../lib/patientFile');
const { readShare, createShare, SHARE_LIST_SQL } = require('../lib/shares');
const { requireAuth, requireRole } = require('../middleware/auth');

const router = express.Router();
router.use(requireAuth, requireRole('admin'));

// POST /api/admin/staff  { role: verifier|admin, phone?, email?, password }
router.post('/staff', async (req, res) => {
    const v = check(req.body);
    const role = v.oneOf('role', ['verifier', 'admin'], { required: true, label: 'Role' });
    const phone = v.phone('phone');
    const email = v.email('email');
    if (!phone && !email) v.fail('email', 'Enter a phone number or an email address.');
    const password = v.password('password');
    v.done();
    const { rows: [u] } = await pool.query(
        `INSERT INTO users (phone, email, password_hash, role, status) VALUES ($1, $2, $3, $4, 'active')
         RETURNING id, role, status, phone, email`, [phone, email, await bcrypt.hash(password, 12), role]);
    await audit(req, 'admin.create_staff', 'user', u.id, { role });
    res.status(201).json({ user: u });
});

// GET /api/admin/overview  -> the numbers for the administrator's dashboard
router.get('/overview', async (req, res) => {
    const { rows: [o] } = await pool.query(`
        SELECT
          (SELECT json_object_agg(role, n) FROM (SELECT role, count(*)::int AS n FROM users GROUP BY role) r)            AS users_by_role,
          (SELECT count(*)::int FROM users WHERE status = 'suspended')                                                  AS suspended,
          (SELECT count(*)::int FROM users WHERE created_at > now() - interval '7 days')                                AS new_users_7d,
          (SELECT count(*)::int FROM patients)                                                                          AS patients,
          (SELECT count(*)::int FROM practitioner_readiness WHERE approved)                                             AS practitioners_approved,
          (SELECT count(*)::int FROM practitioner_readiness WHERE bookable)                                             AS practitioners_bookable,
          (SELECT count(*)::int FROM credentials WHERE status IN ('pending', 'more_info'))                              AS documents_waiting,
          (SELECT count(*)::int FROM practitioner_equipment WHERE status = 'pending')                                   AS equipment_waiting,
          (SELECT count(*)::int FROM practitioner_profiles WHERE verification_status IN ('pending', 'more_info'))       AS profiles_waiting,
          (SELECT count(*)::int FROM credentials WHERE status = 'approved' AND expires_on < current_date + 30)           AS licences_expiring_30d,
          (SELECT count(*)::int FROM bookings WHERE (starts_at AT TIME ZONE 'Africa/Lusaka')::date = (now() AT TIME ZONE 'Africa/Lusaka')::date
                                                AND status NOT IN ('cancelled'))                                        AS bookings_today,
          (SELECT count(*)::int FROM bookings WHERE status = 'requested')                                               AS bookings_waiting,
          (SELECT count(*)::int FROM encounters WHERE signed_at > now() - interval '7 days')                            AS records_signed_7d,
          (SELECT count(*)::int FROM file_shares WHERE revoked_at IS NULL AND expires_at > now() AND view_count < max_views) AS active_shares,
          (SELECT count(*)::int FROM districts WHERE nrc_code IS NULL)                                                  AS districts_without_code,
          (SELECT count(*)::int FROM patients WHERE patient_number LIKE '%-00')                                         AS patients_without_district_code`);
    res.json({ overview: o });
});

// GET /api/admin/users?role=&status=&q=
router.get('/users', async (req, res) => {
    const v = check(req.query);
    const role = v.oneOf('role', ['patient', 'practitioner', 'facility_admin', 'verifier', 'admin']);
    const status = v.oneOf('status', ['pending', 'active', 'suspended', 'deactivated']);
    const q = v.string('q', { max: 100 });
    v.done();
    const { rows } = await pool.query(
        `SELECT u.id, u.role, u.status, u.phone, u.email, u.created_at, u.last_login_at,
                COALESCE(pp.full_name, pa.full_name) AS name, pa.id AS patient_id, pa.patient_number, pp.verification_status, pp.cadre_code
         FROM users u
         LEFT JOIN practitioner_profiles pp ON pp.user_id = u.id
         LEFT JOIN patients pa ON pa.user_id = u.id
         WHERE ($1::user_role IS NULL OR u.role = $1) AND ($2::account_status IS NULL OR u.status = $2)
           AND ($3::text IS NULL OR u.email ILIKE '%' || $3 || '%' OR u.phone LIKE '%' || $3 || '%'
                OR pp.full_name ILIKE '%' || $3 || '%' OR pa.full_name ILIKE '%' || $3 || '%')
         ORDER BY u.created_at DESC LIMIT 200`, [role, status, q]);
    res.json({ users: rows });
});

// PATCH /api/admin/users/:id/status  { status: active|suspended|deactivated, reason }
router.patch('/users/:id/status', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const v = check(req.body);
    const status = v.oneOf('status', ['active', 'suspended', 'deactivated'], { required: true, label: 'Status' });
    const reason = v.string('reason', { required: true, max: 500, label: 'Reason' });
    v.done();
    if (req.params.id === req.user.id) throw conflict('You cannot change your own account status.');
    const { rows: [u] } = await pool.query('UPDATE users SET status = $2 WHERE id = $1 RETURNING id, role, status', [req.params.id, status]);
    if (!u) throw notFound('User not found.');
    await audit(req, 'admin.set_status', 'user', u.id, { status, reason });
    if (status === 'active') await notify(u.id, 'Your account is active again', reason);
    res.json({ user: u, message: `Account ${status}.` });
});

// GET /api/admin/audit?object_type=&object_id=&actor_id=&action=
// action matches the start of the action name, e.g. "file." for every file view, export and change.
router.get('/audit', async (req, res) => {
    const v = check(req.query);
    const objectType = v.string('object_type', { max: 60 });
    const objectId = v.string('object_id', { max: 100 });
    const actor = v.string('actor_id', { max: 40 });
    const action = v.string('action', { max: 60 });
    v.done();
    if (actor && !isUuid(actor)) throw badRequest('actor_id is not valid.');
    const { rows } = await pool.query(
        `SELECT a.id, a.actor_id, a.action, a.object_type, a.object_id, a.details, a.ip, a.created_at,
                u.role AS actor_role, COALESCE(pp.full_name, pa.full_name, u.email, u.phone) AS actor_name
         FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
         LEFT JOIN practitioner_profiles pp ON pp.user_id = a.actor_id LEFT JOIN patients pa ON pa.user_id = a.actor_id
         WHERE ($1::text IS NULL OR a.object_type = $1) AND ($2::text IS NULL OR a.object_id = $2) AND ($3::uuid IS NULL OR a.actor_id = $3)
           AND ($4::text IS NULL OR a.action LIKE $4 || '%')
         ORDER BY a.created_at DESC LIMIT 300`, [objectType, objectId, actor, action]);
    res.json({ entries: rows });
});

// ---------- Districts: NRC codes ----------
// GET /api/admin/districts  -> every district, its NRC code (if entered) and how many patients live there
router.get('/districts', async (req, res) => {
    const { rows } = await pool.query(
        `SELECT d.id, pr.name AS province, d.name, d.nrc_code, count(p.id)::int AS patients
         FROM districts d JOIN provinces pr ON pr.id = d.province_id LEFT JOIN patients p ON p.district_id = d.id
         GROUP BY d.id, pr.name ORDER BY pr.name, d.name`);
    res.json({ districts: rows });
});

// PUT /api/admin/districts/:id  { nrc_code: "64" }
// Enter a district's NRC code (from the Department of National Registration's list). Patient numbers
// in that district ending "-00" take the code straight away. A code cannot be changed once set.
router.put('/districts/:id', async (req, res) => {
    const v = check(req.body);
    const code = v.string('nrc_code', { required: true, pattern: /^[1-9][0-9]$/, label: 'NRC district code' });
    v.done();
    const { rows: [d] } = await pool.query('SELECT id, name, nrc_code FROM districts WHERE id = $1', [Number(req.params.id) || 0]);
    if (!d) throw notFound('District not found.');
    if (d.nrc_code === code) return res.json({ message: 'No change.' });
    await pool.query('UPDATE districts SET nrc_code = $2 WHERE id = $1', [d.id, code]);
    await audit(req, 'admin.district_code', 'district', d.id, { name: d.name, nrc_code: code });
    res.json({ message: `${d.name} now uses code ${code}.` });
});

// ---------- Patient files ----------
async function patientUser(patientId) {
    const { rows: [p] } = await pool.query('SELECT id, user_id FROM patients WHERE id = $1', [patientId]);
    if (!p) throw notFound('Patient not found.');
    return p;
}

// GET /api/admin/patients?q=  -> find a patient by patient number (HC00001), name or phone
router.get('/patients', async (req, res) => {
    const v = check(req.query);
    const q = v.string('q', { required: true, min: 2, max: 100, label: 'Search' });
    v.done();
    const { rows } = await pool.query(
        `SELECT p.id, p.patient_number, p.full_name, p.date_of_birth, p.sex, COALESCE(p.phone, u.phone) AS phone
         FROM patients p LEFT JOIN users u ON u.id = p.user_id
         WHERE upper(p.patient_number) = upper($1) OR p.full_name ILIKE '%' || $1 || '%'
            OR p.phone LIKE '%' || $1 || '%' OR u.phone LIKE '%' || $1 || '%'
         ORDER BY p.full_name LIMIT 50`, [q]);
    await audit(req, 'admin.patient_search', null, null, { q });
    res.json({ patients: rows });
});

// GET /api/admin/patients/:id/file  -> the whole file (signed visits). Audited; the patient is told.
router.get('/patients/:id/file', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const p = await patientUser(req.params.id);
    const file = await buildPatientFile(p.id);
    await audit(req, 'file.view', 'patient', p.id, { by: 'admin' });
    if (p.user_id) await notify(p.user_id, 'An administrator opened your file', 'You can see every opening in your access log.', '/my-file/access-log');
    res.json({ file });
});

// POST /api/admin/patients/:id/shares  { recipient_name, recipient_contact, recipient_organisation?, lawful_basis?, note?,
//                                         expires_in_days? (1-90, default 7), max_views? (1-50, default 3) }
router.post('/patients/:id/shares', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const p = await patientUser(req.params.id);
    const { v, out } = readShare(req.body, 'admin');
    v.done();
    const result = await createShare(p.id, req.user.id, out);
    await audit(req, 'share.create', 'patient', p.id, { share_id: result.share.id, by: 'admin', recipient: out.recipient_name, basis: out.lawful_basis });
    if (p.user_id) await notify(p.user_id, 'An administrator shared your file', `Shared with ${out.recipient_name}${out.recipient_organisation ? ' (' + out.recipient_organisation + ')' : ''}.`, '/my-file/shares');
    res.status(201).json({ ...result, message: 'Share link created. It is shown only once: copy it now.' });
});

// GET /api/admin/patients/:id/shares, POST /api/admin/shares/:shareId/revoke
router.get('/patients/:id/shares', async (req, res) => {
    if (!isUuid(req.params.id)) throw notFound();
    const { rows } = await pool.query(SHARE_LIST_SQL + ' WHERE s.patient_id = $1 ORDER BY s.created_at DESC', [req.params.id]);
    res.json({ shares: rows });
});
router.post('/shares/:shareId/revoke', async (req, res) => {
    if (!isUuid(req.params.shareId)) throw notFound();
    const { rows: [s] } = await pool.query(
        'UPDATE file_shares SET revoked_at = now(), revoked_by = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING patient_id',
        [req.params.shareId, req.user.id]);
    if (!s) throw notFound('Share not found or already revoked.');
    await audit(req, 'share.revoke', 'patient', s.patient_id, { share_id: req.params.shareId, by: 'admin' });
    res.json({ message: 'Link revoked.' });
});

module.exports = router;
