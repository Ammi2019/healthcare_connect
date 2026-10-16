// Creates the first administrator account.
//   npm run admin:create -- --email you@example.com --password 'a long password 123'
//   (or --phone 0971234567 instead of --email)
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../db/pool');
const { normalisePhone } = require('../src/lib/validate');

function arg(name) {
    const i = process.argv.indexOf('--' + name);
    return i > -1 ? process.argv[i + 1] : null;
}

(async () => {
    const email = arg('email') ? arg('email').toLowerCase() : null;
    const phone = arg('phone') ? normalisePhone(arg('phone')) : null;
    const password = arg('password') || '';
    if (!email && !phone) throw new Error('Give --email or --phone.');
    if (phone === undefined) throw new Error('That phone number is not valid.');
    if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        throw new Error('Password must be at least 10 characters with letters and numbers.');
    }
    const { rows: [u] } = await pool.query(
        `INSERT INTO users (email, phone, password_hash, role, status) VALUES ($1, $2, $3, 'admin', 'active') RETURNING id`,
        [email, phone, await bcrypt.hash(password, 12)]);
    await pool.query(`INSERT INTO audit_log (actor_id, action, object_type, object_id) VALUES ($1, 'admin.bootstrap', 'user', $1)`, [u.id]);
    console.log(`Administrator created (${email || phone}). Sign in with POST /api/auth/login.`);
})()
    .catch(err => { console.error(err.code === '23505' ? 'That email or phone is already registered.' : err.message); process.exitCode = 1; })
    .finally(() => pool.end());
