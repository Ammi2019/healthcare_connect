// Administrator: create verifier accounts, suspend or reactivate accounts, read the audit log.
const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../../db/pool');
const { check, isUuid } = require('../lib/validate');
const { notFound, conflict, badRequest } = require('../lib/errors');
const { audit, notify } = require('../lib/audit');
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

// GET /api/admin/users?role=&status=&q=
router.get('/users', async (req, res) => {
    const v = check(req.query);
    const role = v.oneOf('role', ['patient', 'practitioner', 'facility_admin', 'verifier', 'admin']);
    const status = v.oneOf('status', ['pending', 'active', 'suspended', 'deactivated']);
    const q = v.string('q', { max: 100 });
    v.done();
    const { rows } = await pool.query(
        `SELECT u.id, u.role, u.status, u.phone, u.email, u.created_at, u.last_login_at,
                COALESCE(pp.full_name, pa.full_name) AS name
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

// GET /api/admin/audit?object_type=&object_id=&actor_id=
router.get('/audit', async (req, res) => {
    const v = check(req.query);
    const objectType = v.string('object_type', { max: 60 });
    const objectId = v.string('object_id', { max: 100 });
    const actor = v.string('actor_id', { max: 40 });
    v.done();
    if (actor && !isUuid(actor)) throw badRequest('actor_id is not valid.');
    const { rows } = await pool.query(
        `SELECT id, actor_id, action, object_type, object_id, details, ip, created_at FROM audit_log
         WHERE ($1::text IS NULL OR object_type = $1) AND ($2::text IS NULL OR object_id = $2) AND ($3::uuid IS NULL OR actor_id = $3)
         ORDER BY created_at DESC LIMIT 300`, [objectType, objectId, actor]);
    res.json({ entries: rows });
});

module.exports = router;
