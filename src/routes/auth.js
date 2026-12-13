// Accounts: register (patient or practitioner), sign in, my account, change password, notifications.
const express = require('express');
const bcrypt = require('bcryptjs');
const pool = require('../../db/pool');
const { check, normalisePhone } = require('../lib/validate');
const { badRequest, unauthorized, conflict } = require('../lib/errors');
const { audit, transaction } = require('../lib/audit');
const { issueToken, requireAuth } = require('../middleware/auth');
const { rateLimit } = require('../middleware/security');

const router = express.Router();
const BCRYPT_COST = 12;
// Compared against when the account does not exist, so both cases take the same time
const DECOY_HASH = bcrypt.hashSync('decoy-password-not-used', BCRYPT_COST);
const signupLimit = rateLimit({ windowMs: 60 * 60 * 1000, max: 20 });
const loginLimit = rateLimit({
    windowMs: 15 * 60 * 1000, max: 10,
    key: req => req.ip + '|' + String((req.body && req.body.identifier) || '').toLowerCase()
});

function contactFields(v) {
    const phone = v.phone('phone');
    const email = v.email('email');
    if (!phone && !email) v.fail('phone', 'Enter a phone number or an email address.');
    return { phone, email };
}

const publicUser = u => ({ id: u.id, role: u.role, status: u.status, phone: u.phone, email: u.email });

// POST /api/auth/register/patient
router.post('/register/patient', signupLimit, async (req, res) => {
    const v = check(req.body);
    const full_name = v.string('full_name', { required: true, max: 150, min: 2, label: 'Full name' });
    const { phone, email } = contactFields(v);
    const password = v.password('password');
    const date_of_birth = v.date('date_of_birth', { required: true, notFuture: true, label: 'Date of birth' });
    // Male or female: needed to pick the right assessment (e.g. Antenatal) and triage
    const sex = v.oneOf('sex', ['female', 'male'], { required: true, label: 'Sex' });
    // Where the patient lives: district (from the list) and town (from the list, or a new name)
    const district_id = v.number('district_id', { required: true, integer: true, min: 1, label: 'District' });
    const town_id = v.number('town_id', { integer: true, min: 1, label: 'Town' });
    const town_name = v.string('town_name', { max: 80, min: 2, label: 'Town' });
    if (!town_id && !town_name) v.fail('town_id', 'Choose your town, or type its name.');
    v.done();
    const { rows: [district] } = await pool.query('SELECT id FROM districts WHERE id = $1', [district_id]);
    if (!district) throw badRequest('Please correct the highlighted fields.', { district_id: 'Choose a district from the list.' });

    const hash = await bcrypt.hash(password, BCRYPT_COST);
    const user = await transaction(async db => {
        const { rows: [u] } = await db.query(
            `INSERT INTO users (phone, email, password_hash, role, status) VALUES ($1, $2, $3, 'patient', 'active')
             RETURNING id, role, status, phone, email`, [phone, email, hash]);
        // A typed town is added to the district's list (or matched to an existing one, any case)
        const town = town_id || (await db.query(
            `INSERT INTO towns (district_id, name, added_by) VALUES ($1, $2, $3)
             ON CONFLICT (district_id, lower(btrim(name))) DO UPDATE SET name = towns.name RETURNING id`,
            [district_id, town_name, u.id])).rows[0].id;
        // The database gives the patient number (HC000001-64) from the district
        const { rows: [p] } = await db.query(
            `INSERT INTO patients (user_id, full_name, date_of_birth, sex, phone, district_id, town_id, created_by)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $1) RETURNING id`, [u.id, full_name, date_of_birth, sex, phone, district_id, town]);
        await db.query('INSERT INTO patient_files (patient_id, updated_by) VALUES ($1, $2)', [p.id, u.id]);
        req.user = u;
        await audit(req, 'account.register', 'user', u.id, { role: 'patient' }, db);
        return u;
    });
    res.status(201).json({ token: issueToken(user), user: publicUser(user) });
});

// POST /api/auth/register/practitioner
router.post('/register/practitioner', signupLimit, async (req, res) => {
    const v = check(req.body);
    const full_name = v.string('full_name', { required: true, max: 150, min: 2, label: 'Full name (as on your council registration)' });
    const phone = v.phone('phone');
    const email = v.email('email', { required: true, label: 'Email' });   // health workers must have an email
    const password = v.password('password');
    const cadre_code = v.string('cadre_code', { required: true, max: 40, label: 'Cadre' });
    const registration_number = v.string('registration_number', { max: 60, label: 'Council registration number' });
    v.done();

    const { rows: cadre } = await pool.query('SELECT code, regulator FROM cadres WHERE code = $1 AND active', [cadre_code]);
    if (!cadre.length) throw badRequest('Please correct the highlighted fields.', { cadre_code: 'Choose a cadre from the list.' });
    // Council-registered staff give their registration number; records / front-desk staff have none
    if (cadre[0].regulator && !registration_number) {
        throw badRequest('Please correct the highlighted fields.', { registration_number: 'Council registration number is required.' });
    }

    const hash = await bcrypt.hash(password, BCRYPT_COST);
    const user = await transaction(async db => {
        const { rows: [u] } = await db.query(
            `INSERT INTO users (phone, email, password_hash, role, status) VALUES ($1, $2, $3, 'practitioner', 'active')
             RETURNING id, role, status, phone, email`, [phone, email, hash]);
        await db.query(
            `INSERT INTO practitioner_profiles (user_id, full_name, cadre_code, registration_number)
             VALUES ($1, $2, $3, $4)`, [u.id, full_name, cadre_code, registration_number]);
        req.user = u;
        await audit(req, 'account.register', 'user', u.id, { role: 'practitioner', cadre_code }, db);
        return u;
    });
    res.status(201).json({
        token: issueToken(user),
        user: publicUser(user),
        next: cadre[0].regulator
            ? 'Upload your practising licence and national ID, sign the confidentiality pledge, and add your equipment. A verifier will then review your profile.'
            : 'Upload your national ID and sign the staff confidentiality pledge. A verifier will then review your profile.'
    });
});

// POST /api/auth/login  { identifier: phone or email, password }
router.post('/login', loginLimit, async (req, res) => {
    const v = check(req.body);
    const identifier = v.string('identifier', { required: true, max: 254, label: 'Phone or email' });
    const password = v.string('password', { required: true, max: 200, label: 'Password' });
    v.done();

    const phone = normalisePhone(identifier);
    const { rows } = await pool.query(
        'SELECT id, role, status, phone, email, password_hash FROM users WHERE email = $1 OR ($2::text IS NOT NULL AND phone = $2)',
        [identifier.toLowerCase(), phone || null]);
    const u = rows[0];
    // Always run bcrypt so a wrong identifier takes as long as a wrong password
    const ok = await bcrypt.compare(password, u ? u.password_hash : DECOY_HASH);
    if (!u || !ok) {
        await audit(req, 'login.failed', 'user', u ? u.id : null, { identifier: identifier.slice(0, 60) });
        throw unauthorized('Wrong phone/email or password.');
    }
    if (u.status !== 'active') throw unauthorized(`Your account is ${u.status}. Please contact support.`);
    await pool.query('UPDATE users SET last_login_at = now() WHERE id = $1', [u.id]);
    req.user = u;
    await audit(req, 'login', 'user', u.id);
    res.json({ token: issueToken(u), user: publicUser(u) });
});

// GET /api/auth/me
router.get('/me', requireAuth, async (req, res) => {
    const out = { user: publicUser(req.user) };
    if (req.user.role === 'practitioner') {
        const { rows } = await pool.query(
            `SELECT r.*, c.name AS cadre_name, c.staff_group, c.can_prescribe, c.can_dispense FROM practitioner_readiness r JOIN cadres c ON c.code = r.cadre_code
             WHERE r.practitioner_id = $1`, [req.user.id]);
        out.practitioner = rows[0] || null;
    }
    if (req.user.role === 'patient') {
        const { rows } = await pool.query(
            `SELECT p.id, p.patient_number, p.full_name, p.date_of_birth, p.sex, pr.name AS province, d.name AS district, t.name AS town
             FROM patients p LEFT JOIN districts d ON d.id = p.district_id LEFT JOIN provinces pr ON pr.id = d.province_id
             LEFT JOIN towns t ON t.id = p.town_id WHERE p.user_id = $1`, [req.user.id]);
        out.patient = rows[0] || null;
    }
    const { rows: [{ n }] } = await pool.query('SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [req.user.id]);
    out.unread_notifications = n;
    res.json(out);
});

// POST /api/auth/password  { current_password, new_password }
router.post('/password', requireAuth, async (req, res) => {
    const v = check(req.body);
    const current = v.string('current_password', { required: true, max: 200, label: 'Current password' });
    const next = v.password('new_password');
    v.done();
    const { rows: [u] } = await pool.query('SELECT password_hash FROM users WHERE id = $1', [req.user.id]);
    if (!(await bcrypt.compare(current, u.password_hash))) throw badRequest('Please correct the highlighted fields.', { current_password: 'Current password is wrong.' });
    if (current === next) throw conflict('Choose a new password that is different from the current one.');
    await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [await bcrypt.hash(next, BCRYPT_COST), req.user.id]);
    await audit(req, 'account.password_change', 'user', req.user.id);
    res.json({ message: 'Password changed.' });
});

// GET /api/auth/notifications, POST /api/auth/notifications/:id/read
// PUT /api/auth/email  { email }  -> add or change my email address (health workers cannot remove theirs)
router.put('/email', requireAuth, async (req, res) => {
    const v = check(req.body);
    const email = v.email('email', { required: req.user.role === 'practitioner', label: 'Email' });
    v.done();
    const { rows: [u] } = await pool.query('UPDATE users SET email = $2 WHERE id = $1 RETURNING id, role, status, phone, email', [req.user.id, email]);
    await audit(req, 'account.email_change', 'user', req.user.id, null);
    res.json({ user: publicUser(u), message: email ? 'Email saved.' : 'Email removed.' });
});

router.get('/notifications', requireAuth, async (req, res) => {
    const { rows } = await pool.query(
        'SELECT id, title, body, link, read_at, created_at FROM notifications WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100',
        [req.user.id]);
    res.json({ notifications: rows });
});
router.post('/notifications/:id/read', requireAuth, async (req, res) => {
    await pool.query('UPDATE notifications SET read_at = now() WHERE id = $1 AND user_id = $2 AND read_at IS NULL',
        [Number(req.params.id) || 0, req.user.id]);
    res.json({ message: 'Marked as read.' });
});

module.exports = router;
