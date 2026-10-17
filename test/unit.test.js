// Fast tests that need no database: helpers, validation, error mapping, uploads, and the HTTP
// layer (auth, roles, headers, rate limits) with the database replaced by a stand-in.
//   npm test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.JWT_SECRET = 'unit-test-secret-unit-test-secret-1234';
process.env.DATA_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
process.env.DATABASE_URL = 'postgres://unused/unused';
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-uploads-'));
process.env.CORS_ORIGINS = 'http://localhost:3000';

// ---- stand-in database ----
let handler = () => ({ rows: [] });
const fakePool = {
    query: async (sql, params) => handler(sql.replace(/\s+/g, ' ').trim(), params || []),
    connect: async () => ({ query: fakePool.query, release() {} }),
    on() {}, end: async () => {}
};
const poolPath = require.resolve('../db/pool');
require.cache[poolPath] = { id: poolPath, filename: poolPath, loaded: true, exports: fakePool };

const { encrypt, decrypt, mask } = require('../src/lib/crypto');
const { normalisePhone, check } = require('../src/lib/validate');
const { fromPg } = require('../src/lib/errors');
const { signatureMatches } = require('../src/middleware/upload');
const { issueToken } = require('../src/middleware/auth');
const bcrypt = require('bcryptjs');
const { createApp } = require('../src/app');

test('encryption round-trips and detects tampering', () => {
    const enc = encrypt('123456/78/1');
    assert.match(enc, /^v1:/);
    assert.notStrictEqual(enc, encrypt('123456/78/1'), 'random IV each time');
    assert.strictEqual(decrypt(enc), '123456/78/1');
    const raw = Buffer.from(enc.slice(3), 'base64'); raw[raw.length - 1] ^= 1;
    assert.throws(() => decrypt('v1:' + raw.toString('base64')));
    assert.strictEqual(mask('123456/78/1'), '********8/1');
    assert.strictEqual(encrypt(''), null);
});

test('Zambian phone numbers are normalised to +260', () => {
    assert.strictEqual(normalisePhone('0971234567'), '+260971234567');
    assert.strictEqual(normalisePhone('260 97 123 4567'), '+260971234567');
    assert.strictEqual(normalisePhone('+260-97-123-4567'), '+260971234567');
    assert.strictEqual(normalisePhone('12345'), undefined);
    assert.strictEqual(normalisePhone(''), null);
});

test('validator collects every field error', () => {
    const v = check({ email: 'not-an-email', password: 'short', dob: '2026-02-30', n: 'x' });
    v.email('email'); v.password('password'); v.date('dob'); v.number('n'); v.string('name', { required: true });
    assert.throws(() => v.done(), err => err.status === 400 && Object.keys(err.details).length === 5);
});

test('database errors become friendly answers', () => {
    assert.strictEqual(fromPg({ code: '23505', constraint: 'users_email_key' }).message, 'That email address is already registered.');
    assert.strictEqual(fromPg({ code: '23P01' }).status, 409);
    assert.strictEqual(fromPg({ code: '42501', message: 'Practitioner is not approved' }).status, 403);
    assert.strictEqual(fromPg({ code: '23514', message: 'A signed encounter cannot be changed' }).status, 409);
    assert.strictEqual(fromPg(new Error('x')), null);
});

test('upload content must match its type', () => {
    const dir = process.env.UPLOAD_DIR;
    fs.writeFileSync(path.join(dir, 'a.pdf'), '%PDF-1.4 test');
    fs.writeFileSync(path.join(dir, 'b.pdf'), 'MZ fake exe');
    fs.writeFileSync(path.join(dir, 'c.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]));
    assert.ok(signatureMatches(path.join(dir, 'a.pdf'), 'application/pdf'));
    assert.ok(!signatureMatches(path.join(dir, 'b.pdf'), 'application/pdf'));
    assert.ok(signatureMatches(path.join(dir, 'c.png'), 'image/png'));
    assert.ok(!signatureMatches(path.join(dir, 'c.png'), 'image/jpeg'));
});

test('HTTP layer: auth, roles, validation, headers, CORS, rate limit', async t => {
    const server = createApp().listen(0);
    t.after(() => server.close());
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const hash = await bcrypt.hash('correct-horse-42', 4);
    const users = {
        u1: { id: '11111111-1111-4111-8111-111111111111', role: 'patient', status: 'active', phone: '+260971111111', email: 'pat@example.com', password_hash: hash },
        u2: { id: '22222222-2222-4222-8222-222222222222', role: 'practitioner', status: 'suspended', phone: null, email: 'sus@example.com', password_hash: hash }
    };
    handler = (sql, p) => {
        if (sql === 'SELECT 1') return { rows: [{}] };
        if (sql.startsWith('SELECT id, role, status, phone, email, password_hash FROM users')) {
            return { rows: Object.values(users).filter(u => u.email === p[0] || u.phone === p[1]) };
        }
        if (sql.startsWith('SELECT id, role, status, phone, email FROM users WHERE id')) {
            return { rows: Object.values(users).filter(u => u.id === p[0]) };
        }
        return { rows: [{ n: 0 }] };
    };

    let r = await fetch(base + '/health');
    assert.strictEqual(r.status, 200);
    assert.strictEqual(r.headers.get('x-content-type-options'), 'nosniff');
    assert.strictEqual(r.headers.get('cache-control'), 'no-store');
    assert.strictEqual(r.headers.get('x-powered-by'), null);

    r = await fetch(base + '/nope'); assert.strictEqual(r.status, 404); assert.deepStrictEqual(await r.json(), { error: 'No such endpoint.' });

    r = await fetch(base + '/auth/register/patient', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ phone: '123', password: 'abc' }) });
    assert.strictEqual(r.status, 400);
    const body = await r.json();
    assert.ok(body.details.full_name && body.details.phone && body.details.password, 'all field errors returned');

    r = await fetch(base + '/auth/register/patient', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad json' });
    assert.strictEqual(r.status, 400);

    const login = (identifier, password) => fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) });
    r = await login('pat@example.com', 'wrong-password-1'); assert.strictEqual(r.status, 401);
    r = await login('nobody@example.com', 'wrong-password-1'); assert.strictEqual(r.status, 401);
    r = await login('sus@example.com', 'correct-horse-42'); assert.strictEqual(r.status, 401, 'suspended account cannot sign in');
    r = await login('0971111111', 'correct-horse-42'); assert.strictEqual(r.status, 200, 'sign in with local phone format');
    const { token } = await r.json();
    assert.ok(token);

    r = await fetch(base + '/auth/me'); assert.strictEqual(r.status, 401);
    r = await fetch(base + '/bookings'); assert.strictEqual(r.status, 401, 'bookings need sign-in');
    r = await fetch(base + '/consents'); assert.strictEqual(r.status, 401, 'consents need sign-in');
    r = await fetch(base + '/auth/me', { headers: { Authorization: 'Bearer ' + token } }); assert.strictEqual(r.status, 200);
    r = await fetch(base + '/practitioner/profile', { headers: { Authorization: 'Bearer ' + token } }); assert.strictEqual(r.status, 403, 'patient blocked from practitioner area');
    r = await fetch(base + '/verification/queue', { headers: { Authorization: 'Bearer ' + token } }); assert.strictEqual(r.status, 403);
    r = await fetch(base + '/admin/users', { headers: { Authorization: 'Bearer ' + token } }); assert.strictEqual(r.status, 403);
    const suspendedToken = issueToken(users.u2);
    r = await fetch(base + '/practitioner/profile', { headers: { Authorization: 'Bearer ' + suspendedToken } }); assert.strictEqual(r.status, 401, 'suspension applies to existing tokens');
    r = await fetch(base + '/auth/me', { headers: { Authorization: 'Bearer ' + token.slice(0, -2) + 'xx' } }); assert.strictEqual(r.status, 401, 'tampered token');

    r = await fetch(base + '/practitioners/nearby?lat=200&lng=32'); assert.strictEqual(r.status, 400);
    r = await fetch(base + '/practitioners/not-a-uuid'); assert.strictEqual(r.status, 404);

    r = await fetch(base + '/health', { headers: { Origin: 'http://localhost:3000' } });
    assert.strictEqual(r.headers.get('access-control-allow-origin'), 'http://localhost:3000');
    r = await fetch(base + '/health', { headers: { Origin: 'http://evil.example' } });
    assert.strictEqual(r.headers.get('access-control-allow-origin'), null);

    let last;
    for (let i = 0; i < 11; i++) last = await login('ratelimit@example.com', 'wrong-password-1');
    assert.strictEqual(last.status, 429, 'login is rate limited');
});

// ---------- Reading documents (src/lib/documentScan.js) ----------
const scan = require('../src/lib/documentScan');

test('expiry date: the date after "valid until", written day first', () => {
    assert.strictEqual(scan.findExpiry('Issued 01/01/2026\nValid until: 31/12/2026'), '2026-12-31');
    assert.strictEqual(scan.findExpiry('Date of expiry 5 March 2027, issued 2 Jan 2026'), '2027-03-05');
    assert.strictEqual(scan.findExpiry('From 01-01-2026 to 30-06-2026'), '2026-06-30', 'no label: the latest date');
    assert.strictEqual(scan.findExpiry('31/02/2026'), null, 'impossible dates are ignored');
});

test('numbers are found despite spacing, slashes and common OCR slips', () => {
    assert.ok(scan.containsNumber('Reg No: CO / 2018 / 04567', 'CO/2018/04567'));
    assert.ok(scan.containsNumber('Licence No PL-2O26-1I8223', 'PL-2026-118223'), 'O for 0, I for 1');
    assert.ok(!scan.containsNumber('Licence No PL-2026-118224', 'PL-2026-118223'));
});

test('QR codes pointing at a council website are recognised', () => {
    assert.strictEqual(scan.describeQr('https://portal.hpcz.org.zm/x').council_site, true);
    assert.strictEqual(scan.describeQr('https://hpcz.org.zm.fake.com/x').council_site, false);
    assert.strictEqual(scan.describeQr('plain text').host, null);
});
