// End-to-end test of the API against a real PostgreSQL database.
//
//   1. createdb healthcare_connect_test
//   2. set TEST_DATABASE_URL in .env (see .env.example)
//   3. npm run test:api
//
// The TEST database is wiped and rebuilt every run. It refuses to run against DATABASE_URL.
require('dotenv').config();
const assert = require('assert');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const TEST_DB = process.env.TEST_DATABASE_URL;
if (!TEST_DB) { console.error('Set TEST_DATABASE_URL in .env to a separate, empty database (see .env.example).'); process.exit(1); }
if (TEST_DB === process.env.DATABASE_URL) { console.error('TEST_DATABASE_URL must be different from DATABASE_URL: the test database is wiped.'); process.exit(1); }
process.env.DATABASE_URL = TEST_DB;
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-secret-e2e-secret-e2e-secret-1234';
process.env.DATA_ENCRYPTION_KEY = process.env.DATA_ENCRYPTION_KEY || Buffer.alloc(32, 3).toString('base64');
process.env.UPLOAD_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'hc-e2e-uploads-'));

console.log('Rebuilding the test database ...');
execFileSync(process.execPath, [path.join(__dirname, '..', 'db', 'migrate.js'), 'reset'], { env: process.env, stdio: 'inherit' });

const bcrypt = require('bcryptjs');
const pool = require('../db/pool');
const { createApp } = require('../src/app');

const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a1c2a8f50000000049454e44ae426082', 'hex');
const inYear = n => `${new Date().getFullYear() + n}-12-31`;
let passed = 0;
const step = (label, fn) => fn().then(() => { passed++; console.log('  PASS ' + label); });

(async () => {
    const server = createApp().listen(0);
    const base = `http://127.0.0.1:${server.address().port}/api`;
    const call = async (method, url, { token, json, form } = {}) => {
        const headers = token ? { Authorization: 'Bearer ' + token } : {};
        let body;
        if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
        if (form) { body = new FormData(); for (const [k, v] of Object.entries(form)) body.append(k, v); }
        const r = await fetch(base + url, { method, headers, body });
        const text = await r.text();
        let data; try { data = JSON.parse(text); } catch { data = text; }
        return { status: r.status, data };
    };
    const file = (buf, type, name) => new Blob([buf], { type });
    const S = {};

    try {
        console.log('\nRunning API checks ...');

        await step('admin bootstrap and sign-in', async () => {
            await pool.query(`INSERT INTO users (email, password_hash, role, status) VALUES ('admin@test.zm', $1, 'admin', 'active')`, [await bcrypt.hash('Admin-pass-123', 4)]);
            const r = await call('POST', '/auth/login', { json: { identifier: 'admin@test.zm', password: 'Admin-pass-123' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data)); S.admin = r.data.token;
        });

        await step('admin creates a verifier', async () => {
            let r = await call('POST', '/admin/staff', { token: S.admin, json: { role: 'verifier', email: 'verifier@test.zm', password: 'Verify-pass-123' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            r = await call('POST', '/auth/login', { json: { identifier: 'verifier@test.zm', password: 'Verify-pass-123' } });
            S.verifier = r.data.token;
        });

        await step('reference data: cadres, checklist, NMCZ pledge', async () => {
            let r = await call('GET', '/reference/cadres'); assert.ok(r.data.cadres.find(c => c.code === 'nurse'));
            r = await call('GET', '/reference/cadres/nurse/equipment'); assert.ok(r.data.equipment.length >= 7);
            r = await call('GET', '/reference/pledges/NMCZ'); assert.strictEqual(r.status, 200);
            r = await call('GET', '/reference/pledges/HPCZ'); assert.strictEqual(r.status, 404, 'HPCZ pledge is still a draft');
        });

        await step('nurse registers (local phone format) and duplicates are refused', async () => {
            let r = await call('POST', '/auth/register/practitioner', { json: { full_name: 'Mary Banda', phone: '0971000001', password: 'Nurse-pass-123', cadre_code: 'nurse', registration_number: 'NMCZ/RN/12345' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.nurse = r.data.token; S.nurseId = r.data.user.id;
            assert.strictEqual(r.data.user.phone, '+260971000001');
            r = await call('POST', '/auth/register/practitioner', { json: { full_name: 'Copy', phone: '+260971000001', password: 'Nurse-pass-123', cadre_code: 'nurse', registration_number: 'X' } });
            assert.strictEqual(r.status, 409);
            r = await call('POST', '/auth/register/practitioner', { json: { full_name: 'Bad Cadre', email: 'x@test.zm', password: 'Nurse-pass-123', cadre_code: 'wizard', registration_number: 'X' } });
            assert.strictEqual(r.status, 400);
        });

        await step('readiness lists what is missing', async () => {
            const r = await call('GET', '/practitioner/readiness', { token: S.nurse });
            assert.strictEqual(r.data.approved, false);
            const steps = r.data.next_steps.map(s => s.step);
            for (const s of ['upload_practising_licence', 'upload_national_id', 'sign_pledge', 'add_equipment']) assert.ok(steps.includes(s), s);
        });

        await step('profile update with location in Chipata', async () => {
            const r = await call('PUT', '/practitioner/profile', { token: S.nurse, json: { latitude: -13.6357, longitude: 32.6447, offers_home_visits: true, consultation_fee: 150, languages: ['English', 'Nyanja'] } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
        });

        await step('credential uploads: validation, fake file rejected, licence and NRC accepted', async () => {
            let r = await call('POST', '/practitioner/credentials', { token: S.nurse, form: { type: 'practising_licence', number: 'L-1', file: file(PDF, 'application/pdf', 'l.pdf') } });
            assert.strictEqual(r.status, 400, 'licence needs an expiry date');
            r = await call('POST', '/practitioner/credentials', { token: S.nurse, form: { type: 'practising_licence', number: 'L-1', expires_on: inYear(1), file: file(Buffer.from('MZ not a pdf'), 'application/pdf', 'l.pdf') } });
            assert.strictEqual(r.status, 400, 'content must match type');
            r = await call('POST', '/practitioner/credentials', { token: S.nurse, form: { type: 'practising_licence', number: 'NMCZ-PL-2026-001', issuer: 'NMCZ', expires_on: inYear(1), file: file(PDF, 'application/pdf', 'licence.pdf') } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.licence = r.data.credential.id;
            r = await call('POST', '/practitioner/credentials', { token: S.nurse, form: { type: 'national_id', number: '123456/78/1', file: file(PNG, 'image/png', 'nrc.png') } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.nrc = r.data.credential.id;
            assert.strictEqual(r.data.credential.number, '********8/1', 'NRC masked for the owner');
            const { rows: [c] } = await pool.query('SELECT number FROM credentials WHERE id = $1', [S.nrc]);
            assert.match(c.number, /^v1:/, 'NRC encrypted in the database');
        });

        await step('pledge: wrong name refused, correct signature recorded', async () => {
            let r = await call('GET', '/practitioner/pledge', { token: S.nurse }); S.pledgeId = r.data.pledge.id;
            r = await call('POST', '/practitioner/pledge/sign', { token: S.nurse, json: { pledge_version_id: S.pledgeId, typed_name: 'Someone Else', agree: true } });
            assert.strictEqual(r.status, 400);
            r = await call('POST', '/practitioner/pledge/sign', { token: S.nurse, json: { pledge_version_id: S.pledgeId, typed_name: 'mary  banda', agree: true } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            r = await call('POST', '/practitioner/pledge/sign', { token: S.nurse, json: { pledge_version_id: S.pledgeId, typed_name: 'Mary Banda', agree: true } });
            assert.strictEqual(r.status, 409, 'cannot sign twice');
        });

        await step('equipment: evidence required, serial needed for calibrated items, all essentials submitted', async () => {
            const { data: { equipment } } = await call('GET', '/practitioner/equipment', { token: S.nurse });
            const essentials = equipment.filter(e => e.level === 'essential');
            const bp = essentials.find(e => e.code === 'bp_machine');
            let r = await call('PUT', `/practitioner/equipment/${bp.item_id}`, { token: S.nurse, form: { file: file(PNG, 'image/png', 'bp.png') } });
            assert.strictEqual(r.status, 400, 'BP machine needs serial or calibration');
            for (const e of essentials) {
                const form = { file: file(PNG, 'image/png', e.code + '.png') };
                if (e.needs_serial_or_calibration) form.serial_number = 'SN-' + e.code;
                r = await call('PUT', `/practitioner/equipment/${e.item_id}`, { token: S.nurse, form });
                assert.strictEqual(r.status, 200, e.code + ' ' + JSON.stringify(r.data));
            }
            S.essentials = essentials.length;
        });

        await step('patients and the public cannot see an unverified nurse', async () => {
            const r = await call('GET', `/practitioners/${S.nurseId}`); assert.strictEqual(r.status, 404);
            const n = await call('GET', '/practitioners/nearby?lat=-13.63&lng=32.64'); assert.strictEqual(n.data.count, 0);
        });

        await step('verifier queue shows the documents, equipment and profile', async () => {
            const r = await call('GET', '/verification/queue', { token: S.verifier });
            assert.strictEqual(r.data.counts.credentials, 2);
            assert.strictEqual(r.data.counts.equipment, S.essentials);
            assert.ok(r.data.profiles.find(p => p.practitioner_id === S.nurseId));
            S.equipmentIds = r.data.equipment.filter(e => e.practitioner_id === S.nurseId).map(e => e.id);
        });

        await step('profile cannot be approved before the documents', async () => {
            const r = await call('POST', `/verification/practitioners/${S.nurseId}/review`, { token: S.verifier, json: { decision: 'approved' } });
            assert.strictEqual(r.status, 409);
        });

        await step('verifier sees the full NRC number and can open the file (audited)', async () => {
            let r = await call('GET', `/verification/practitioners/${S.nurseId}`, { token: S.verifier });
            assert.strictEqual(r.data.credentials.find(c => c.type === 'national_id').number, '123456/78/1');
            r = await call('GET', `/verification/files/credential/${S.licence}`, { token: S.verifier });
            assert.strictEqual(r.status, 200);
            r = await call('GET', `/verification/files/credential/${S.licence}`, { token: S.nurse });
            assert.strictEqual(r.status, 403, 'practitioners cannot use the verifier file route');
        });

        await step('reject needs a reason; NRC returned then re-uploaded and approved', async () => {
            let r = await call('POST', `/verification/credentials/${S.nrc}/review`, { token: S.verifier, json: { decision: 'more_info' } });
            assert.strictEqual(r.status, 400, 'reason required');
            r = await call('POST', `/verification/credentials/${S.nrc}/review`, { token: S.verifier, json: { decision: 'more_info', note: 'Photo is blurry, please upload a clearer one.' } });
            assert.strictEqual(r.status, 200);
            r = await call('GET', '/auth/notifications', { token: S.nurse });
            assert.ok(r.data.notifications.some(n => /more information/.test(n.title)), 'nurse notified');
            r = await call('POST', '/practitioner/credentials', { token: S.nurse, form: { type: 'national_id', number: '123456/78/1', file: file(PNG, 'image/png', 'nrc2.png') } });
            S.nrc = r.data.credential.id;
            for (const id of [S.licence, S.nrc]) {
                r = await call('POST', `/verification/credentials/${id}/review`, { token: S.verifier, json: { decision: 'approved' } });
                assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            }
        });

        await step('profile approved: approved but not bookable until equipment is checked', async () => {
            let r = await call('POST', `/verification/practitioners/${S.nurseId}/review`, { token: S.verifier, json: { decision: 'approved' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.strictEqual(r.data.approved, true);
            assert.strictEqual(r.data.bookable, false);
        });

        await step('equipment approved (valid 12 months): nurse becomes bookable', async () => {
            for (const id of S.equipmentIds) {
                const r = await call('POST', `/verification/equipment/${id}/review`, { token: S.verifier, json: { decision: 'approved' } });
                assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            }
            const { rows: [e] } = await pool.query(`SELECT expires_on FROM practitioner_equipment WHERE id = $1`, [S.equipmentIds[0]]);
            assert.ok(new Date(e.expires_on) > new Date(Date.now() + 300 * 864e5), 'about a year of validity');
            const r = await call('GET', '/practitioner/readiness', { token: S.nurse });
            assert.strictEqual(r.data.bookable, true, JSON.stringify(r.data.next_steps));
            assert.strictEqual(r.data.next_steps.length, 0);
        });

        await step('verified name is locked', async () => {
            const r = await call('PUT', '/practitioner/profile', { token: S.nurse, json: { full_name: 'Mary Phiri' } });
            assert.strictEqual(r.status, 409);
        });

        await step('availability: overlap refused, weekly slots saved', async () => {
            let r = await call('PUT', '/practitioner/availability', { token: S.nurse, json: { slots: [{ weekday: 1, start_time: '08:00', end_time: '12:00' }, { weekday: 1, start_time: '11:00', end_time: '13:00' }] } });
            assert.strictEqual(r.status, 400);
            r = await call('PUT', '/practitioner/availability', { token: S.nurse, json: { slots: [{ weekday: 1, start_time: '08:00', end_time: '12:00' }, { weekday: 3, start_time: '14:00', end_time: '17:00', slot_minutes: 45 }] } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
        });

        await step('public search finds the nurse with an approximate location only', async () => {
            let r = await call('GET', '/practitioners/nearby?lat=-13.64&lng=32.65&radius_km=5&home_visit=true');
            assert.strictEqual(r.data.count, 1, JSON.stringify(r.data));
            const p = r.data.practitioners[0];
            assert.strictEqual(Number(p.approx_latitude), -13.64);
            r = await call('GET', `/practitioners/${S.nurseId}`);
            assert.strictEqual(r.status, 200);
            assert.strictEqual(r.data.availability.length, 2);
            assert.ok(!('phone' in r.data.practitioner) && !('latitude' in r.data.practitioner), 'no private contact or exact location');
            r = await call('GET', '/practitioners/nearby?lat=-15.41&lng=28.28&radius_km=10');
            assert.strictEqual(r.data.count, 0, 'not shown in Lusaka');
        });

        await step('clinical officer (HPCZ) cannot sign the draft pledge', async () => {
            let r = await call('POST', '/auth/register/practitioner', { json: { full_name: 'John Phiri', email: 'co@test.zm', password: 'Clinic-pass-123', cadre_code: 'clinical_officer', registration_number: 'HPCZ/CO/1' } });
            const t = r.data.token;
            r = await call('GET', '/practitioner/pledge', { token: t }); assert.strictEqual(r.data.pledge, null);
            r = await call('POST', '/practitioner/pledge/sign', { token: t, json: { pledge_version_id: 2, typed_name: 'John Phiri', agree: true } });
            assert.strictEqual(r.status, 409);
            r = await call('GET', '/practitioner/readiness', { token: t });
            assert.ok(r.data.next_steps.some(s => s.step === 'pledge_unavailable'));
        });

        await step('patient registers with a file, and is kept out of practitioner and verifier areas', async () => {
            let r = await call('POST', '/auth/register/patient', { json: { full_name: 'Grace Tembo', email: 'grace@test.zm', password: 'Patient-pass-1', date_of_birth: '1990-05-01', sex: 'female' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.patient = r.data.token;
            const { rows } = await pool.query(`SELECT f.id FROM patient_files f JOIN patients p ON p.id = f.patient_id JOIN users u ON u.id = p.user_id WHERE u.email = 'grace@test.zm'`);
            assert.strictEqual(rows.length, 1, 'patient file created');
            assert.strictEqual((await call('GET', '/practitioner/profile', { token: S.patient })).status, 403);
            assert.strictEqual((await call('GET', '/verification/queue', { token: S.patient })).status, 403);
            r = await call('GET', '/auth/me', { token: S.patient }); assert.strictEqual(r.data.patient.full_name, 'Grace Tembo');
        });

        // ---------- Bookings and consent ----------
        await step('free slots: weekly availability becomes bookable times', async () => {
            const { rows: [{ d }] } = await pool.query(`SELECT date_trunc('week', (now() AT TIME ZONE 'Africa/Lusaka')::date + 7)::date::text AS d`);
            S.monday = d;   // a Monday at least a day ahead
            S.at = hhmm => `${S.monday}T${hhmm}:00+02:00`;
            let r = await call('GET', `/practitioners/${S.nurseId}/slots?date=${S.monday}`);
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.deepStrictEqual(r.data.slots.map(s => s.local_time), ['08:00', '08:30', '09:00', '09:30', '10:00', '10:30', '11:00', '11:30']);
            const tuesday = new Date(Date.parse(S.monday) + 864e5).toISOString().slice(0, 10);
            r = await call('GET', `/practitioners/${S.nurseId}/slots?date=${tuesday}`);
            assert.strictEqual(r.data.slots.length, 0, 'no availability on Tuesdays');
            r = await call('GET', `/practitioners/${S.nurseId}/slots?date=2020-01-06`);
            assert.strictEqual(r.status, 400, 'past dates refused');
        });

        await step('booking: pin required, only free slots, outside the service area refused', async () => {
            const base = { practitioner_id: S.nurseId, type: 'home', reason: 'Wound dressing after surgery' };
            let r = await call('POST', '/bookings', { token: S.patient, json: { ...base, starts_at: S.at('08:00') } });
            assert.strictEqual(r.status, 400); assert.ok(r.data.details.visit_latitude, 'home visit needs a pin');
            r = await call('POST', '/bookings', { token: S.patient, json: { ...base, starts_at: `${S.monday}T08:00:00`, visit_latitude: -13.64, visit_longitude: 32.65 } });
            assert.strictEqual(r.status, 400, 'time zone required');
            r = await call('POST', '/bookings', { token: S.patient, json: { ...base, starts_at: S.at('08:10'), visit_latitude: -13.64, visit_longitude: 32.65 } });
            assert.strictEqual(r.status, 409, 'not a slot start');
            r = await call('POST', '/bookings', { token: S.patient, json: { ...base, type: 'tele', starts_at: S.at('08:00') } });
            assert.strictEqual(r.status, 409, 'nurse does not offer teleconsultations');
            r = await call('PUT', '/practitioner/profile', { token: S.nurse, json: { service_radius_km: 15 } });
            assert.strictEqual(r.status, 200);
            r = await call('POST', '/bookings', { token: S.patient, json: { ...base, starts_at: S.at('08:00'), visit_latitude: -15.41, visit_longitude: 28.28 } });
            assert.strictEqual(r.status, 409, 'Lusaka is outside the 15 km Chipata area'); assert.match(r.data.error, /outside/);
            r = await call('POST', '/bookings', { token: S.nurse, json: { ...base, starts_at: S.at('08:00'), visit_latitude: -13.64, visit_longitude: 32.65 } });
            assert.strictEqual(r.status, 403, 'practitioners cannot book');
        });

        await step('patient books a home visit; the slot is taken and the nurse is notified', async () => {
            let r = await call('POST', '/bookings', { token: S.patient, json: { practitioner_id: S.nurseId, type: 'home', reason: 'Wound dressing after surgery', starts_at: S.at('08:00'), visit_latitude: -13.6402, visit_longitude: 32.6518, visit_landmarks: 'Blue gate opposite the market', share_file: 'single_visit' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            const b = r.data.booking; S.booking = b.id;
            assert.strictEqual(b.status, 'requested'); assert.strictEqual(Number(b.fee), 150);
            assert.ok(!b.practitioner.phone, 'no phone number before confirmation');
            r = await call('GET', `/practitioners/${S.nurseId}/slots?date=${S.monday}`);
            assert.ok(!r.data.slots.some(s => s.local_time === '08:00'), '08:00 no longer offered');
            r = await call('POST', '/bookings', { token: S.patient, json: { practitioner_id: S.nurseId, type: 'home', starts_at: S.at('08:00'), visit_latitude: -13.64, visit_longitude: 32.65 } });
            assert.strictEqual(r.status, 409, 'double booking refused');
            r = await call('GET', '/auth/notifications', { token: S.nurse });
            assert.ok(r.data.notifications.some(n => n.title === 'New home visit request'));
        });

        await step('nurse sees the request with distance only; patient cannot confirm', async () => {
            let r = await call('GET', '/bookings?when=upcoming', { token: S.nurse });
            assert.strictEqual(r.data.bookings.length, 1);
            const b = r.data.bookings[0];
            assert.strictEqual(b.patient.name, 'Grace Tembo');
            assert.ok(b.visit.distance_km >= 0 && b.visit.distance_km < 2, JSON.stringify(b.visit));
            assert.ok(!('latitude' in b.visit) && !b.patient.phone, 'exact pin and phone hidden until confirmed');
            r = await call('POST', `/bookings/${S.booking}/confirm`, { token: S.patient });
            assert.strictEqual(r.status, 403);
        });

        await step('confirming shares the pin and contact details', async () => {
            let r = await call('POST', `/bookings/${S.booking}/confirm`, { token: S.nurse });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            r = await call('POST', `/bookings/${S.booking}/confirm`, { token: S.nurse });
            assert.strictEqual(r.status, 409, 'cannot confirm twice');
            r = await call('GET', `/bookings/${S.booking}`, { token: S.nurse });
            assert.strictEqual(r.data.booking.visit.landmarks, 'Blue gate opposite the market');
            assert.strictEqual(r.data.booking.visit.latitude, -13.6402);
            r = await call('GET', `/bookings/${S.booking}`, { token: S.patient });
            assert.strictEqual(r.data.booking.practitioner.phone, '+260971000001');
        });

        await step('consent: ongoing access opens the file, withdrawing closes it', async () => {
            const { rows: [pt] } = await pool.query(`SELECT p.id FROM patients p JOIN users u ON u.id = p.user_id WHERE u.email = 'grace@test.zm'`);
            S.patientId = pt.id;
            let r = await call('GET', '/consents', { token: S.patient });
            assert.strictEqual(r.data.consents.length, 1); assert.strictEqual(r.data.consents[0].scope, 'single_visit');
            r = await call('POST', '/consents', { token: S.patient, json: { practitioner_id: S.nurseId, scope: 'ongoing' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.consent = r.data.consent.id;
            assert.strictEqual(r.data.consent.file_open_now, true);
            r = await call('POST', '/consents', { token: S.patient, json: { practitioner_id: S.nurseId, scope: 'ongoing' } });
            assert.strictEqual(r.status, 409, 'one ongoing consent at a time');
            r = await call('GET', `/bookings/${S.booking}`, { token: S.nurse });
            assert.strictEqual(r.data.booking.file_access, true);
            r = await call('POST', '/consents', { token: S.nurse, json: { practitioner_id: S.nurseId, scope: 'ongoing' } });
            assert.strictEqual(r.status, 403, 'a practitioner cannot consent for a patient');
            r = await call('POST', `/consents/${S.consent}/withdraw`, { token: S.patient });
            assert.strictEqual(r.status, 200);
            r = await call('POST', `/consents/${S.consent}/withdraw`, { token: S.patient });
            assert.strictEqual(r.status, 409);
            const { rows: [a] } = await pool.query('SELECT can_access_patient_file($1, $2) AS ok', [S.nurseId, S.patientId]);
            const { rows: [w] } = await pool.query(`SELECT now() BETWEEN starts_at - interval '1 day' AND ends_at + interval '1 day' AS inside FROM bookings WHERE id = $1`, [S.booking]);
            assert.strictEqual(a.ok, w.inside, 'after withdrawal only the single-visit window can give access');
            await assert.rejects(pool.query('DELETE FROM consents WHERE id = $1', [S.consent]), /kept as history/);
            await assert.rejects(pool.query(`UPDATE consents SET withdrawn_at = NULL WHERE id = $1`, [S.consent]), /already withdrawn/);
        });

        await step('visit: check-in window, location required, lifecycle enforced by the database', async () => {
            let r = await call('POST', `/bookings/${S.booking}/check-in`, { token: S.nurse, json: { latitude: -13.6402, longitude: 32.6518 } });
            assert.strictEqual(r.status, 409, 'too early to check in');
            await assert.rejects(pool.query(`UPDATE bookings SET starts_at = starts_at + interval '1 hour' WHERE id = $1`, [S.booking]), /cannot be changed/);
            // Move the visit to now. Only a test may do this: the rule trigger is switched off for one statement.
            await pool.query('ALTER TABLE bookings DISABLE TRIGGER bookings_lifecycle');
            await pool.query(`UPDATE bookings SET starts_at = now() + interval '10 minutes', ends_at = now() + interval '40 minutes' WHERE id = $1`, [S.booking]);
            await pool.query('ALTER TABLE bookings ENABLE TRIGGER bookings_lifecycle');
            r = await call('POST', `/bookings/${S.booking}/no-show`, { token: S.nurse });
            assert.strictEqual(r.status, 409, 'too early for a no-show');
            r = await call('POST', `/bookings/${S.booking}/check-in`, { token: S.nurse, json: {} });
            assert.strictEqual(r.status, 400, 'home visit check-in needs a location');
            r = await call('POST', `/bookings/${S.booking}/check-in`, { token: S.nurse, json: { latitude: -13.6403, longitude: 32.6519 } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.ok(Number(r.data.distance_from_visit_km) < 0.1, 'arrived at the pin');
            await assert.rejects(pool.query(`UPDATE bookings SET status = 'requested' WHERE id = $1`, [S.booking]), /cannot go from in_progress to requested/);
            r = await call('POST', `/bookings/${S.booking}/cancel`, { token: S.patient, json: { reason: 'Changed my mind' } });
            assert.strictEqual(r.status, 409, 'cannot cancel a visit in progress');
            r = await call('POST', `/bookings/${S.booking}/check-out`, { token: S.nurse, json: { latitude: -13.6403, longitude: 32.6519 } });
            assert.strictEqual(r.status, 200);
            r = await call('GET', `/bookings/${S.booking}`, { token: S.patient });
            assert.strictEqual(r.data.booking.status, 'completed');
            assert.ok(!r.data.booking.practitioner.phone, 'phone no longer shared after the visit');
            await assert.rejects(pool.query(`UPDATE bookings SET reason = 'x' WHERE id = $1`, [S.booking]), /closed/);
            await assert.rejects(pool.query('DELETE FROM bookings WHERE id = $1', [S.booking]), /cannot be deleted/);
        });

        await step('cancel needs a reason, frees the slot and tells the other side', async () => {
            let r = await call('POST', '/bookings', { token: S.patient, json: { practitioner_id: S.nurseId, type: 'clinic', starts_at: S.at('09:00'), reason: 'Blood pressure check' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); const id = r.data.booking.id;
            r = await call('POST', `/bookings/${id}/cancel`, { token: S.patient, json: {} });
            assert.strictEqual(r.status, 400);
            r = await call('POST', `/bookings/${id}/cancel`, { token: S.patient, json: { reason: 'I am travelling' } });
            assert.strictEqual(r.status, 200);
            r = await call('GET', `/practitioners/${S.nurseId}/slots?date=${S.monday}`);
            assert.ok(r.data.slots.some(s => s.local_time === '09:00'), '09:00 free again');
            r = await call('GET', '/auth/notifications', { token: S.nurse });
            assert.ok(r.data.notifications.some(n => /cancelled/.test(n.title)));
            r = await call('POST', '/bookings', { token: S.patient, json: { practitioner_id: S.nurseId, type: 'clinic', starts_at: S.at('09:30') } });
            r = await call('POST', `/bookings/${r.data.booking.id}/cancel`, { token: S.nurse, json: { reason: 'Called to an emergency' } });
            assert.strictEqual(r.status, 200, 'the nurse can decline a request');
        });

        await step('other people cannot see or touch a booking', async () => {
            let r = await call('POST', '/auth/register/patient', { json: { full_name: 'Peter Zulu', phone: '0961000002', password: 'Patient-pass-2' } });
            const other = r.data.token;
            r = await call('GET', `/bookings/${S.booking}`, { token: other });
            assert.strictEqual(r.status, 404);
            r = await call('GET', '/bookings', { token: other });
            assert.strictEqual(r.data.bookings.length, 0);
            r = await call('POST', '/bookings', { token: other, json: { practitioner_id: S.nurseId, type: 'clinic', starts_at: S.at('10:00'), patient_id: S.patientId } });
            assert.strictEqual(r.status, 403, 'cannot book for someone you do not care for');
            r = await call('GET', `/bookings/${S.booking}`, { token: S.verifier });
            assert.strictEqual(r.status, 403, 'verifiers have no booking access');
            r = await call('GET', `/admin/audit?object_type=booking&object_id=${S.booking}`, { token: S.admin });
            const actions = r.data.entries.map(e => e.action);
            for (const a of ['booking.create', 'booking.confirm', 'booking.checkin', 'booking.checkout']) assert.ok(actions.includes(a), a);
        });

        await step('suspension: nurse is signed out and disappears from search', async () => {
            let r = await call('PATCH', `/admin/users/${S.nurseId}/status`, { token: S.admin, json: { status: 'suspended', reason: 'Complaint under investigation' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.strictEqual((await call('GET', '/practitioner/profile', { token: S.nurse })).status, 401);
            r = await call('GET', '/practitioners/nearby?lat=-13.64&lng=32.65&radius_km=5');
            assert.strictEqual(r.data.count, 0);
            r = await call('PATCH', `/admin/users/${S.nurseId}/status`, { token: S.admin, json: { status: 'active', reason: 'Investigation closed' } });
            assert.strictEqual(r.status, 200);
        });

        await step('lapsed licence: housekeeping expires it and the nurse is no longer bookable', async () => {
            await pool.query(`UPDATE credentials SET expires_on = current_date - 1 WHERE id = $1`, [S.licence]);
            const { rows: [x] } = await pool.query('SELECT expire_lapsed_approvals() AS n');
            assert.ok(x.n >= 1);
            const r = await call('GET', '/practitioner/readiness', { token: S.nurse });
            assert.strictEqual(r.data.approved, false);
            assert.ok(r.data.next_steps.some(s => s.step === 'fix_practising_licence'));
        });

        await step('audit log recorded the important actions and cannot be altered', async () => {
            const r = await call('GET', `/admin/audit?object_type=credential&object_id=${S.licence}`, { token: S.admin });
            const actions = r.data.entries.map(e => e.action);
            for (const a of ['credential.upload', 'credential.review', 'credential.file_view']) assert.ok(actions.includes(a), a);
            await assert.rejects(pool.query('DELETE FROM audit_log'), /append-only/);
        });

        console.log(`\nAll ${passed} API checks passed.`);
    } catch (err) {
        console.error(`\nFAILED after ${passed} passing checks:\n`, err.message);
        process.exitCode = 1;
    } finally {
        server.close();
        await pool.end();
        fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
    }
})();
