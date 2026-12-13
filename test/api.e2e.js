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
const LICENCE_PDF = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample-licence.pdf'));          // text PDF, Mary Banda, NMCZ
const LICENCE_PHOTO = fs.readFileSync(path.join(__dirname, 'fixtures', 'sample-licence-photo.png')); // photo, someone else, with QR code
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
            assert.strictEqual(r.status, 400, 'health workers must give an email');
            assert.ok(r.data.details.email);
            r = await call('POST', '/auth/register/practitioner', { json: { full_name: 'Mary Banda', phone: '0971000001', email: 'mary@test.zm', password: 'Nurse-pass-123', cadre_code: 'nurse', registration_number: 'NMCZ/RN/12345' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.nurse = r.data.token; S.nurseId = r.data.user.id;
            assert.strictEqual(r.data.user.phone, '+260971000001');
            r = await call('POST', '/auth/register/practitioner', { json: { full_name: 'Copy', phone: '+260971000001', email: 'copy@test.zm', password: 'Nurse-pass-123', cadre_code: 'nurse', registration_number: 'X' } });
            assert.strictEqual(r.status, 409);
            r = await call('POST', '/auth/register/practitioner', { json: { full_name: 'Bad Cadre', email: 'x@test.zm', password: 'Nurse-pass-123', cadre_code: 'wizard', registration_number: 'X' } });
            assert.strictEqual(r.status, 400);
        });

        await step('readiness lists what is missing', async () => {
            const r = await call('GET', '/practitioner/readiness', { token: S.nurse });
            assert.strictEqual(r.data.approved, false);
            const steps = r.data.next_steps.map(s => s.step);
            for (const s of ['upload_practising_licence', 'upload_national_id', 'sign_pledge', 'add_equipment', 'add_photo']) assert.ok(steps.includes(s), s);
            assert.ok(!steps.includes('add_email'), 'email given at registration');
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
            r = await call('POST', '/practitioner/credentials', { token: S.nurse, form: { type: 'practising_licence', number: 'NMCZ-PL-2026-001', issuer: 'NMCZ', expires_on: '2099-12-31', file: file(LICENCE_PDF, 'application/pdf', 'licence.pdf') } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.licence = r.data.credential.id;
            r = await call('POST', '/practitioner/credentials', { token: S.nurse, form: { type: 'national_id', number: '123456/78/1', file: file(PNG, 'image/png', 'nrc.png') } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.nrc = r.data.credential.id;
            assert.strictEqual(r.data.credential.number, '********8/1', 'NRC masked for the owner');
            const { rows: [c] } = await pool.query('SELECT number FROM credentials WHERE id = $1', [S.nrc]);
            assert.match(c.number, /^v1:/, 'NRC encrypted in the database');
        });

        await step('documents are read automatically after upload: licence matches, tiny NRC photo unreadable', async () => {
            const until = Date.now() + 60000;
            let creds;
            do {
                await new Promise(r => setTimeout(r, 300));
                creds = (await call('GET', '/practitioner/credentials', { token: S.nurse })).data.credentials;
            } while (creds.some(c => !c.scan) && Date.now() < until);
            const lic = creds.find(c => c.id === S.licence), nrc = creds.find(c => c.id === S.nrc);
            assert.strictEqual(lic.scan.outcome, 'match', JSON.stringify(lic.scan));
            for (const f of ['name', 'number', 'registration_number', 'council', 'expires_on', 'in_date']) {
                assert.ok(lic.scan.checks.find(c => c.field === f && c.ok), f);
            }
            assert.strictEqual(nrc.scan.outcome, 'unreadable');
            assert.ok(nrc.scan.hint);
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

        await step('reviewer sees the scan; council register not connected; manual council check recorded', async () => {
            let r = await call('GET', `/verification/practitioners/${S.nurseId}`, { token: S.verifier });
            const lic = r.data.credentials.find(c => c.id === S.licence);
            assert.strictEqual(lic.checks[0].kind, 'scan');
            assert.match(lic.checks[0].details.excerpt, /MARY BANDA/);
            assert.strictEqual(r.data.council.portal, 'https://www.gnc.org.zm');
            const nrc = r.data.credentials.find(c => c.id === S.nrc);
            assert.ok(!nrc.checks[0].details.excerpt, 'no text kept from a national ID');
            r = await call('POST', `/verification/credentials/${S.licence}/scan`, { token: S.verifier });
            assert.strictEqual(r.data.check.outcome, 'match');
            r = await call('POST', `/verification/credentials/${S.licence}/council-check`, { token: S.verifier, json: {} });
            assert.strictEqual(r.data.check.outcome, 'not_connected');
            assert.ok(r.data.check.details.portal);
            r = await call('POST', `/verification/credentials/${S.licence}/review`, { token: S.verifier, json: { decision: 'approved' } });
            assert.strictEqual(r.status, 400, 'a licence approval must say how it was confirmed');
            r = await call('POST', `/verification/credentials/${S.licence}/review`, { token: S.verifier, json: { decision: 'approved', basis: 'council' } });
            assert.strictEqual(r.status, 409, 'no valid council check yet');
            r = await call('POST', `/verification/credentials/${S.licence}/council-check`, { token: S.verifier, json: { method: 'phone', outcome: 'valid' } });
            assert.strictEqual(r.status, 400, 'reference needed');
            r = await call('POST', `/verification/credentials/${S.licence}/council-check`, { token: S.verifier, json: { method: 'phone', outcome: 'valid', reference: 'NMCZ registry office, call ref 4471' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            await assert.rejects(pool.query(`UPDATE credential_checks SET outcome = 'valid'`), /append-only/);
        });

        await step('a photo of someone else\'s licence is read by OCR and flagged, QR code reported', async () => {
            let r = await call('POST', '/practitioner/credentials', { token: S.nurse, form: { type: 'registration_certificate', file: file(LICENCE_PHOTO, 'image/png', 'photo.png') } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            const id = r.data.credential.id;
            r = await call('POST', `/verification/credentials/${id}/scan`, { token: S.verifier });
            assert.strictEqual(r.data.check.method, 'ocr');
            assert.strictEqual(r.data.check.outcome, 'mismatch');
            assert.strictEqual(r.data.check.details.checks.find(c => c.field === 'name').ok, false);
            assert.ok(r.data.check.details.qr && r.data.check.details.qr.text, 'QR code read');
            r = await call('POST', `/verification/credentials/${id}/review`, { token: S.verifier, json: { decision: 'rejected', note: 'This certificate is for another person.' } });
            assert.strictEqual(r.status, 200);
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
            r = await call('POST', `/verification/credentials/${S.licence}/review`, { token: S.verifier, json: { decision: 'approved', basis: 'council' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            r = await call('POST', `/verification/credentials/${S.nrc}/review`, { token: S.verifier, json: { decision: 'approved' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            const { rows: [lic] } = await pool.query('SELECT approval_basis FROM credentials WHERE id = $1', [S.licence]);
            assert.strictEqual(lic.approval_basis, 'council');
        });

        await step('profile cannot be approved without a photo; photos only, then waits for the verifier', async () => {
            let r = await call('POST', `/verification/practitioners/${S.nurseId}/review`, { token: S.verifier, json: { decision: 'approved' } });
            assert.strictEqual(r.status, 409); assert.match(r.data.error, /photo/);
            r = await call('PUT', '/practitioner/photo', { token: S.nurse, form: { file: file(PDF, 'application/pdf', 'me.pdf') } });
            assert.strictEqual(r.status, 400, 'a PDF is not a photo');
            r = await call('PUT', '/practitioner/photo', { token: S.nurse, form: { file: file(PNG, 'image/png', 'me.png') } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            r = await call('GET', '/practitioner/profile', { token: S.nurse });
            assert.strictEqual(r.data.profile.photo_pending, true); assert.strictEqual(r.data.profile.has_photo, false);
            assert.ok(!('photo_path' in r.data.profile), 'file paths are not exposed');
            assert.strictEqual((await call('GET', `/practitioners/${S.nurseId}/photo`)).status, 404, 'not public before approval');
            assert.strictEqual((await call('GET', `/verification/files/photo/${S.nurseId}`, { token: S.verifier })).status, 200);
        });

        await step('profile approved: approved but not bookable until equipment is checked', async () => {
            let r = await call('POST', `/verification/practitioners/${S.nurseId}/review`, { token: S.verifier, json: { decision: 'approved' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.strictEqual(r.data.approved, true);
            assert.strictEqual(r.data.bookable, false);
            assert.strictEqual((await call('GET', `/practitioners/${S.nurseId}/photo`)).status, 200, 'approving the profile approved the photo');
        });

        await step('a new photo after approval waits for a verifier; email cannot be removed', async () => {
            let r = await call('PUT', '/practitioner/photo', { token: S.nurse, form: { file: file(PNG, 'image/png', 'new.png') } });
            assert.strictEqual(r.status, 200); assert.match(r.data.message, /previous photo/);
            r = await call('GET', '/verification/queue', { token: S.verifier });
            assert.ok(r.data.photos.some(p => p.practitioner_id === S.nurseId));
            r = await call('GET', '/practitioner/readiness', { token: S.nurse });
            assert.ok(r.data.next_steps.some(s => s.step === 'photo_review' && s.waiting));
            r = await call('POST', `/verification/practitioners/${S.nurseId}/photo`, { token: S.verifier, json: { decision: 'rejected' } });
            assert.strictEqual(r.status, 400, 'a rejection needs a reason');
            r = await call('POST', `/verification/practitioners/${S.nurseId}/photo`, { token: S.verifier, json: { decision: 'approved' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.strictEqual((await call('POST', `/verification/practitioners/${S.nurseId}/photo`, { token: S.verifier, json: { decision: 'approved' } })).status, 409, 'nothing waiting');
            r = await call('PUT', '/auth/email', { token: S.nurse, json: {} });
            assert.strictEqual(r.status, 400, 'a health worker cannot remove their email');
            await assert.rejects(pool.query(`UPDATE users SET email = NULL WHERE id = $1`, [S.nurseId]), /email/);
            r = await call('PUT', '/auth/email', { token: S.nurse, json: { email: 'Mary.Banda@Test.zm' } });
            assert.strictEqual(r.status, 200); assert.strictEqual(r.data.user.email, 'mary.banda@test.zm');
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
            let r = await call('GET', '/reference/locations');
            assert.strictEqual(r.data.provinces.length, 10);
            const districts = Object.fromEntries(r.data.provinces.flatMap(p => p.districts).map(d => [d.name, d]));
            assert.strictEqual(Object.keys(districts).length, 116, 'all 116 districts');
            assert.strictEqual(districts.Chingola.nrc_code, '64');
            S.district = districts;
            r = await call('POST', '/auth/register/patient', { json: { full_name: 'Grace Tembo', email: 'grace@test.zm', password: 'Patient-pass-1', sex: 'other' } });
            assert.strictEqual(r.status, 400, 'sex must be male or female, and date of birth is required');
            assert.ok(r.data.details.sex && r.data.details.date_of_birth && r.data.details.district_id && r.data.details.town_id, JSON.stringify(r.data.details));
            r = await call('POST', '/auth/register/patient', { json: { full_name: 'Grace Tembo', email: 'grace@test.zm', password: 'Patient-pass-1', date_of_birth: '1990-05-01', sex: 'female',
                district_id: S.district.Chipata.id, town_name: 'Kapata' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.patient = r.data.token;
            const { rows } = await pool.query(`SELECT f.id FROM patient_files f JOIN patients p ON p.id = f.patient_id JOIN users u ON u.id = p.user_id WHERE u.email = 'grace@test.zm'`);
            assert.strictEqual(rows.length, 1, 'patient file created');
            assert.strictEqual((await call('GET', '/practitioner/profile', { token: S.patient })).status, 403);
            assert.strictEqual((await call('GET', '/verification/queue', { token: S.patient })).status, 403);
            r = await call('GET', '/auth/me', { token: S.patient }); assert.strictEqual(r.data.patient.full_name, 'Grace Tembo');
            assert.strictEqual(r.data.patient.patient_number, 'HC000001-00', 'first patient; Chipata has no NRC code entered yet');
            assert.deepStrictEqual([r.data.patient.province, r.data.patient.district, r.data.patient.town], ['Eastern Province', 'Chipata', 'Kapata']);
            r = await call('GET', `/reference/districts/${S.district.Chipata.id}/towns`);
            assert.deepStrictEqual(r.data.towns.map(t => t.name), ['Kapata'], 'a typed town is offered to the next person');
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
            // Owner's rule (013): a visit is not limited to the service area, only to Zambia
            r = await call('POST', '/bookings', { token: S.patient, json: { ...base, starts_at: S.at('08:00'), visit_latitude: -1.29, visit_longitude: 36.82 } });
            assert.strictEqual(r.status, 400, 'Nairobi is outside Zambia'); assert.match(r.data.details.visit_latitude, /Zambia/);
            r = await call('POST', '/bookings', { token: S.nurse, json: { ...base, starts_at: S.at('08:00'), visit_latitude: -13.64, visit_longitude: 32.65 } });
            assert.strictEqual(r.status, 403, 'practitioners cannot book');
        });

        await step('patient books a home visit; the slot is taken and the nurse is notified', async () => {
            let r = await call('POST', '/bookings', { token: S.patient, json: { practitioner_id: S.nurseId, type: 'home', reason: 'Wound dressing after surgery', starts_at: S.at('08:00'), visit_latitude: -13.6402, visit_longitude: 32.6518, visit_landmarks: 'Blue gate opposite the market' } });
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

        await step('file access by care: a confirmed booking opens the file, no request needed', async () => {
            const { rows: [pt] } = await pool.query(`SELECT p.id FROM patients p JOIN users u ON u.id = p.user_id WHERE u.email = 'grace@test.zm'`);
            S.patientId = pt.id;
            let r = await call('GET', '/consents', { token: S.patient });
            assert.strictEqual(r.data.consents.length, 0, 'no consent was asked for');
            r = await call('GET', `/patients/${S.patientId}/file`, { token: S.nurse });
            assert.strictEqual(r.status, 200, 'owner\'s rule (013): a booked session opens the file');
            assert.strictEqual((await call('GET', `/patients/${S.patientId}/file`, { token: S.verifier })).status, 403, 'other roles cannot');
            // the authorised health worker edits the details and the health summary
            r = await call('PUT', `/patients/${S.patientId}/details`, { token: S.nurse, json: { full_name: 'Someone Else' } });
            assert.strictEqual(r.status, 400, 'identity details are the patient\'s to change');
            r = await call('PUT', `/patients/${S.patientId}/details`, { token: S.nurse, json: { address_text: 'House 4, Kapata', next_of_kin_name: 'John Tembo', next_of_kin_phone: '0977000111', home_landmarks: '' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            r = await call('PUT', `/patients/${S.patientId}/file`, { token: S.nurse, json: { allergies: 'Penicillin (rash)', chronic_conditions: 'Hypertension' } });
            assert.strictEqual(r.status, 200);
            r = await call('PUT', `/patients/${S.patientId}/file`, { token: S.nurse, json: { chronic_conditions: '' } });
            assert.strictEqual(r.status, 200, 'a field can be cleared');
            r = await call('GET', `/patients/${S.patientId}/file`, { token: S.nurse });
            assert.strictEqual(r.data.file.patient.next_of_kin_phone, '+260977000111');
            assert.strictEqual(r.data.file.standing_history.allergies, 'Penicillin (rash)');
            assert.strictEqual(r.data.file.standing_history.chronic_conditions, null);
            assert.strictEqual(r.data.file.standing_history.updated_by_name, 'Mary Banda');
            assert.strictEqual(r.data.file.standing_history.updated_by_designation, 'Nurse');
            r = await call('GET', `/bookings/${S.booking}`, { token: S.nurse });
            assert.strictEqual(r.data.booking.file_access, true);
            r = await call('POST', `/bookings/${S.booking}/request-access`, { token: S.nurse, json: { reason: 'Asking for the file anyway' } });
            assert.strictEqual(r.status, 409, 'already has access');
            await assert.rejects(pool.query(`INSERT INTO consents (patient_id, practitioner_id, scope, granted_by)
                SELECT p.id, $1, 'ongoing', p.user_id FROM patients p WHERE p.id = $2`, [S.nurseId, S.patientId]), /must first request access/);
        });

        await step('clinician workspace: the mockup\'s forms are the only assessment; draft saved, incomplete record cannot be signed', async () => {
            let r = await call('GET', '/reference/workspace', { token: S.nurse });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            const groups = r.data.groups.map(g => g.name);
            assert.deepStrictEqual(groups.slice(0, 3), ['General Cases', 'Emergency / Casualty', 'Maternity']);
            const adults = r.data.groups[0].forms.find(f => f.id === 'gen-adults');
            assert.strictEqual(adults.sections[0].title, 'Triage & vital signs', 'clinical forms start with triage and vitals');
            assert.strictEqual(adults.sections[adults.sections.length - 1].title, 'Diagnosis & plan', 'and end with diagnosis and plan');
            assert.ok(!JSON.stringify(r.data).includes('Chipata District Hospital'), 'no hospital tag on the forms');
            assert.ok(r.data.lab.find(d => d.name === 'Haematology').tests[0].comps.length > 10, 'FBC has its component tests');
            r = await call('GET', '/reference/assessment-modules');
            assert.deepStrictEqual(r.data.modules.map(m => m.code), ['workspace'], 'earlier formats can no longer be started');
            r = await call('POST', '/encounters', { token: S.nurse, json: { booking_id: S.booking } });
            assert.strictEqual(r.status, 400, 'a service must be chosen'); assert.ok(r.data.details.form_id);
            r = await call('POST', '/encounters', { token: S.nurse, json: { booking_id: S.booking, form_id: 'opd' } });
            assert.strictEqual(r.status, 400, 'the old OPD card is gone');
            // Location is never a rule: Nairobi is recorded, not refused
            r = await call('POST', '/encounters', { token: S.nurse, json: { booking_id: S.booking, form_id: 'gen-adults', latitude: -1.29, longitude: 36.82 } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.enc = r.data.encounter_id;
            assert.strictEqual(r.data.location_status, 'outside_zambia');
            // A visit can have more than one assessment (017), each with its date, time and provider
            r = await call('POST', '/encounters', { token: S.nurse, json: { booking_id: S.booking, form_id: 'gen-adults' } });
            assert.strictEqual(r.status, 201, 'a second assessment for the same visit'); S.enc2 = r.data.encounter_id;
            r = await call('GET', `/bookings/${S.booking}`, { token: S.nurse });
            assert.strictEqual(r.data.booking.encounters.length, 2);
            assert.ok(r.data.booking.encounters.every(a => a.encounter_at && a.practitioner_name === 'Mary Banda' && a.cadre_name), 'each shows date, time and provider');
            assert.strictEqual((await call('GET', `/encounters/${S.enc2}`, { token: S.nurse })).data.encounter.practitioner_name, 'Mary Banda');
            await pool.query('DELETE FROM encounters WHERE id = $1', [S.enc2]);   // a draft may be thrown away; the rest of the test uses the first
            const E = `/encounters/${S.enc}`;
            r = await call('GET', E, { token: S.nurse });
            assert.strictEqual(r.data.workspace.form.id, 'gen-adults');
            assert.ok(r.data.workspace.ribbon.find(x => x.label === 'District').value, 'the ribbon starts from the patient profile');
            assert.match(r.data.patient.patient_number, /^HC\d{6}-\d{2}$/);
            r = await call('GET', `/bookings/${S.booking}`, { token: S.nurse });
            assert.strictEqual(r.data.booking.encounters[0].id, S.enc, 'the booking links to its record');
            const F = 'gen-adults';
            const values = {
                [`${F}:0:0`]: 'Priority – yellow', [`${F}:0:1`]: '37.9', [`${F}:0:2`]: '96', [`${F}:0:4`]: '118/76', [`${F}:0:5`]: '98', [`${F}:0:6`]: '64',
                [`${F}:1:0`]: 'Painful, discharging abdominal wound for 3 days', [`${F}:1:4`]: 'None known', [`${F}:1:2:7`]: true,
                [`${F}:2:0`]: 'Complaints present', [`${F}:2:0:f0`]: true, [`${F}:2:2`]: 'No complaints',
                [`${F}:3:6`]: 'Abnormal', [`${F}:3:6:f1`]: true, [`${F}:3:6:n`]: '4 cm erythema around the incision, purulent discharge',
                [`${F}:5:1:lab:0:0`]: true, [`${F}:5:1:lab:0:0:r0`]: '9.2',
                [`${F}:5:2:i0:urg`]: 'Routine', [`${F}:5:2:i0:site`]: 'Abdomen',
                [`${F}:5:3`]: 'Clean and dress daily; review in 3 days', [`${F}:3:comment`]: 'Wound photographed',
                'other-form:0:0': 'ignored', 'bad key!': 'ignored',
            };
            r = await call('PUT', `${E}/form`, { token: S.nurse, json: { values } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            const { rows: [saved] } = await pool.query('SELECT form_values FROM encounters WHERE id = $1', [S.enc]);
            assert.ok(!('other-form:0:0' in saved.form_values) && !('bad key!' in saved.form_values), 'only this form\'s answers are kept');
            r = await call('POST', `${E}/sign`, { token: S.nurse, json: { confirm: true } });
            assert.strictEqual(r.status, 400); assert.ok(r.data.details.diagnosis, 'a record always needs a diagnosis');
            // The diagnosis is the only required answer; one without a status is kept as a working diagnosis
            values[`${F}:5:0:list`] = [{ sys: 'ICD-10', code: 'T81.4', title: 'Infection following a procedure, not elsewhere classified', certainty: 'Confirmed' },
                                        { sys: 'ICD-11', code: 'NE81.2', title: 'Infection following a procedure', certainty: '', basis: 'clinical' }];
            await call('PUT', `${E}/form`, { token: S.nurse, json: { values } });
            r = await call('POST', `${E}/sign`, { token: S.nurse, json: {} });
            assert.strictEqual(r.status, 400); assert.ok(r.data.details.confirm, 'the clinician confirms the record');
            r = await call('POST', `${E}/sign`, { token: S.nurse, json: { confirm: true } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            const { rows: dx } = await pool.query('SELECT icd10_code, icd11_code, certainty, is_primary FROM diagnoses WHERE encounter_id = $1 ORDER BY id', [S.enc]);
            assert.deepStrictEqual(dx.map(d => [d.icd10_code || d.icd11_code, d.certainty, d.is_primary]), [['T81.4', 'confirmed', true], ['NE81.2', 'working', false]]);
            const { rows: [vit] } = await pool.query('SELECT temperature_c, pulse_bpm, systolic_mmhg, diastolic_mmhg, weight_kg FROM vitals WHERE encounter_id = $1', [S.enc]);
            assert.deepStrictEqual([Number(vit.temperature_c), vit.pulse_bpm, vit.systolic_mmhg, vit.diastolic_mmhg, Number(vit.weight_kg)], [37.9, 96, 118, 76, 64], 'vitals copied for charts');
            // Owner's rule (016): open for editing for one day after the visit, every change kept as a version
            r = await call('GET', E, { token: S.nurse });
            assert.strictEqual(r.data.encounter.editable, true, 'open within the day');
            assert.deepStrictEqual(r.data.workspace.history.map(h => [h.version, h.kind]), [[1, 'signed']]);
            values[`${F}:5:0:list`][1].certainty = 'Confirmed';
            values[`${F}:5:3`] = 'Clean and dress daily; review in 2 days';
            r = await call('PUT', `${E}/form`, { token: S.nurse, json: { values } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data)); assert.strictEqual(r.data.version, 2);
            const { rows: dx2 } = await pool.query('SELECT coalesce(icd10_code, icd11_code) AS code, certainty FROM diagnoses WHERE encounter_id = $1 ORDER BY id', [S.enc]);
            assert.deepStrictEqual(dx2.map(d => [d.code, d.certainty]), [['T81.4', 'confirmed'], ['NE81.2', 'confirmed']], 'the diagnoses follow the edit');
            const { rows: [nv] } = await pool.query('SELECT count(*)::int AS n FROM vitals WHERE encounter_id = $1', [S.enc]);
            assert.strictEqual(nv.n, 1, 'vitals rewritten, not duplicated');
            r = await call('PUT', `${E}/form`, { token: S.nurse, json: { values: { ...values, [`${F}:5:0:list`]: [] } } });
            assert.strictEqual(r.status, 400); assert.ok(r.data.details.diagnosis, 'an edit cannot remove the last diagnosis');
            r = await call('GET', E, { token: S.nurse });
            assert.deepStrictEqual(r.data.workspace.history.map(h => [h.version, h.kind]), [[2, 'edited'], [1, 'signed']], 'history kept, newest first');
            const said = (h, re) => h.summary.some(sec => sec.items.some(i => re.test(i.value)));
            assert.ok(said(r.data.workspace.history[1], /review in 3 days/) && said(r.data.workspace.history[0], /review in 2 days/), 'each version shows the record as it was');
            await assert.rejects(pool.query('DELETE FROM encounter_versions WHERE encounter_id = $1', [S.enc]), /history/);
            // After the day it closes (only a test moves the visit back)
            await pool.query('ALTER TABLE encounters DISABLE TRIGGER encounters_guard');
            await pool.query(`UPDATE encounters SET encounter_at = encounter_at - interval '2 days' WHERE id = $1`, [S.enc]);
            await pool.query('ALTER TABLE encounters ENABLE TRIGGER encounters_guard');
            assert.strictEqual((await call('PUT', `${E}/form`, { token: S.nurse, json: { values } })).status, 409, 'closed after a day');
            assert.strictEqual((await call('GET', E, { token: S.nurse })).data.encounter.editable, false);
            await assert.rejects(pool.query(`UPDATE encounters SET form_values = '{}' WHERE id = $1`, [S.enc]), /closed one day/);
            r = await call('POST', `${E}/amendments`, { token: S.nurse, json: { field: 'plan', new_value: 'Review in 2 days', reason: 'Clinic closed on day 3' } });
            assert.strictEqual(r.status, 201);
        });

        await step('reference lists: documents and the formulary', async () => {
            let r = await call('GET', '/reference/documents');
            assert.ok(r.data.documents.length >= 30);
            r = await call('GET', '/reference/formulary?q=amox');
            assert.ok(r.data.medicines.find(m => m.name === 'Amoxicillin').formulations.find(f => f.strength === '500 mg' && f.countable));
            assert.ok(r.data.frequencies.TDS);
            r = await call('GET', '/reference/formulary');
            assert.ok(r.data.medicines.length > 100); assert.ok(r.data.medicines.find(m => m.name === 'Morphine').controlled);
        });

        await step('e-prescribing: draft, formulary only, quantity worked out, signed with the password, number given, then frozen', async () => {
            let r = await call('POST', '/prescriptions', { token: S.patient, json: { encounter_id: S.enc } });
            assert.strictEqual(r.status, 403, 'patients cannot prescribe');
            r = await call('POST', '/prescriptions', { token: S.nurse, json: { encounter_id: S.enc } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.rx = r.data.prescription.id;
            assert.strictEqual(r.data.prescription.status, 'draft'); assert.strictEqual(r.data.prescription.rx_number, null);
            assert.strictEqual((await call('POST', '/prescriptions', { token: S.nurse, json: { encounter_id: S.enc } })).data.prescription.id, S.rx, 'one draft per assessment');
            const RX = `/prescriptions/${S.rx}`;
            r = await call('POST', `${RX}/sign`, { token: S.nurse, json: { password: 'Nurse-pass-123' } });
            assert.strictEqual(r.status, 400, 'an empty prescription cannot be signed');
            const { data: { medicines } } = await call('GET', '/reference/formulary?q=fluclox');
            const fluclox = medicines[0].formulations.find(f => f.strength === '500 mg');
            const { data: { medicines: [para] } } = await call('GET', '/reference/formulary?q=paracetamol');
            const syrup = para.formulations.find(f => f.dosage_form === 'Syrup');
            const { data: { medicines: [morphine] } } = await call('GET', '/reference/formulary?q=morphine');
            r = await call('POST', `${RX}/items`, { token: S.nurse, json: { formulation_id: 999999, dose: '1', frequency: 'BD', duration_days: 5 } });
            assert.strictEqual(r.status, 400, 'only formulary medicines');
            r = await call('POST', `${RX}/items`, { token: S.nurse, json: { formulation_id: fluclox.id, dose: '1', frequency: 'QID' } });
            assert.strictEqual(r.status, 400, 'how many days?'); assert.ok(r.data.details.duration_days);
            r = await call('POST', `${RX}/items`, { token: S.nurse, json: { formulation_id: fluclox.id, dose: '1', frequency: 'QID', duration_days: 5, instructions: 'One hour before food' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            assert.strictEqual(r.data.prescription.items[0].quantity, 20, '1 capsule x 4 a day x 5 days');
            r = await call('POST', `${RX}/items`, { token: S.nurse, json: { formulation_id: syrup.id, dose: '10 mL', frequency: 'PRN' } });
            assert.strictEqual(r.status, 400, 'a liquid needs a quantity'); assert.ok(r.data.details.quantity);
            r = await call('POST', `${RX}/items`, { token: S.nurse, json: { formulation_id: morphine.formulations.find(f => f.dosage_form === 'Tablet').id, dose: '1', frequency: 'BD', duration_days: 2 } });
            assert.strictEqual(r.status, 201); assert.strictEqual(r.data.prescription.items[1].quantity, 4);
            r = await call('POST', `${RX}/sign`, { token: S.nurse, json: { password: 'wrong-password-1' } });
            assert.strictEqual(r.status, 400, 'signing needs the right password'); assert.ok(r.data.details.password);
            r = await call('POST', `${RX}/sign`, { token: S.nurse, json: { password: 'Nurse-pass-123' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            S.rxNumber = r.data.prescription.rx_number;
            assert.match(S.rxNumber, /^ZM-RX-\d{6}-\d{6}$/);
            assert.strictEqual(r.data.prescription.status, 'signed');
            assert.strictEqual(r.data.prescription.prescriber_name, 'Mary Banda');
            assert.strictEqual((await call('POST', `${RX}/items`, { token: S.nurse, json: { formulation_id: fluclox.id, dose: '1', frequency: 'OD', duration_days: 1 } })).status, 409, 'signed is frozen');
            await assert.rejects(pool.query(`UPDATE prescription_items SET quantity = 40 WHERE prescription_id = $1`, [S.rx]), /signed prescription cannot be changed/);
            await assert.rejects(pool.query(`UPDATE prescriptions SET rx_number = 'ZM-RX-000000-000001' WHERE id = $1`, [S.rx]), /cannot be changed/);
            await assert.rejects(pool.query(`DELETE FROM prescriptions WHERE id = $1`, [S.rx]), /cancel it instead/);
            r = await call('GET', '/my-file', { token: S.patient });
            const visit = r.data.file.encounters.find(e => e.id === S.enc);
            assert.strictEqual(visit.prescriptions[0].rx_number, S.rxNumber, 'the patient sees the prescription in their file');
        });

        await step('dispensing: pharmacists only, four checks, batch and expiry, controlled register, never more than prescribed', async () => {
            let r = await call('GET', `/pharmacy/prescriptions/${S.rxNumber}`, { token: S.nurse });
            assert.strictEqual(r.status, 403, 'a nurse cannot dispense');
            r = await call('POST', '/auth/register/practitioner', { json: { full_name: 'Peter Phiri', phone: '0971000009', email: 'peter@test.zm', password: 'Pharm-pass-123', cadre_code: 'pharmacist', registration_number: 'HPCZ/PH/0099' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.pharm = r.data.token; S.pharmId = r.data.user.id;
            r = await call('GET', `/pharmacy/prescriptions/${S.rxNumber}`, { token: S.pharm });
            assert.strictEqual(r.status, 403, 'not approved yet');
            // approve the pharmacist directly (the HPCZ pledge is still a draft in the seeds)
            await pool.query(`UPDATE pledge_versions SET status = 'active' WHERE regulator = 'HPCZ'`);
            await pool.query(`UPDATE practitioner_profiles SET photo_pending_path = 'photos/x.jpg' WHERE user_id = $1`, [S.pharmId]);
            await pool.query(`UPDATE practitioner_profiles SET verification_status = 'approved', verified_at = now() WHERE user_id = $1`, [S.pharmId]);
            await pool.query(`INSERT INTO credentials (practitioner_id, type, expires_on, file_path, status) VALUES ($1, 'practising_licence', current_date + 300, 'x.pdf', 'approved')`, [S.pharmId]);
            await pool.query(`INSERT INTO pledge_signatures (practitioner_id, pledge_version_id, typed_name) SELECT $1, id, 'Peter Phiri' FROM pledge_versions WHERE regulator = 'HPCZ' AND status = 'active'`, [S.pharmId]);
            r = await call('GET', '/pharmacy/prescriptions/ZM-RX-000000-999999', { token: S.pharm });
            assert.strictEqual(r.status, 404);
            r = await call('GET', `/pharmacy/prescriptions/${S.rxNumber.toLowerCase()}`, { token: S.pharm });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            const rx = r.data.prescription;
            assert.strictEqual(rx.patient_name, 'Grace Tembo');
            assert.ok(!('encounters' in rx), 'only the prescription, not the whole file');
            const [flu, mor] = rx.items;
            const good = { password: 'Pharm-pass-123', checks: { prescription_verified: true, identity_confirmed: true, allergies_checked: true, interactions_checked: true }, counselling: ['dose_timing', 'duration'] };
            r = await call('POST', `/pharmacy/prescriptions/${S.rxNumber}/dispense`, { token: S.pharm, json: { ...good, checks: { prescription_verified: true },
                items: [{ item_id: flu.id, outcome: 'dispensed', quantity: 20, batch_number: 'B123', expiry_date: inYear(1) }] } });
            assert.strictEqual(r.status, 400, 'all four checks'); assert.ok(r.data.details.checks);
            r = await call('POST', `/pharmacy/prescriptions/${S.rxNumber}/dispense`, { token: S.pharm, json: { ...good,
                items: [{ item_id: flu.id, outcome: 'dispensed', quantity: 30, batch_number: 'B123', expiry_date: inYear(1) }] } });
            assert.strictEqual(r.status, 400, 'more than prescribed');
            r = await call('POST', `/pharmacy/prescriptions/${S.rxNumber}/dispense`, { token: S.pharm, json: { ...good,
                items: [{ item_id: flu.id, outcome: 'dispensed', quantity: 20, batch_number: 'B123', expiry_date: '2020-01-01' }] } });
            assert.strictEqual(r.status, 400, 'expired stock');
            r = await call('POST', `/pharmacy/prescriptions/${S.rxNumber}/dispense`, { token: S.pharm, json: { ...good,
                items: [{ item_id: mor.id, outcome: 'dispensed', quantity: 4, batch_number: 'M1', expiry_date: inYear(1) }] } });
            assert.strictEqual(r.status, 400, 'controlled medicine needs the register entry');
            r = await call('POST', `/pharmacy/prescriptions/${S.rxNumber}/dispense`, { token: S.pharm, json: { ...good, password: 'nope-nope-123',
                items: [{ item_id: flu.id, outcome: 'dispensed', quantity: 20, batch_number: 'B123', expiry_date: inYear(1) }] } });
            assert.strictEqual(r.status, 400, 'password needed');
            r = await call('POST', `/pharmacy/prescriptions/${S.rxNumber}/dispense`, { token: S.pharm, json: { ...good,
                items: [{ item_id: flu.id, outcome: 'partial', quantity: 12, batch_number: 'B123', expiry_date: inYear(1) },
                        { item_id: mor.id, outcome: 'out_of_stock' }] } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            assert.match(r.data.dispensing_number, /^ZM-DS-\d{6}-\d{6}$/);
            assert.strictEqual(r.data.prescription.status, 'partially_dispensed');
            assert.strictEqual(r.data.prescription.items[0].remaining_quantity, 8);
            r = await call('POST', `/prescriptions/${S.rx}/cancel`, { token: S.nurse, json: { reason: 'Changed my mind' } });
            assert.strictEqual(r.status, 409, 'cannot cancel after dispensing started');
            await assert.rejects(pool.query(`INSERT INTO dispensing_items (dispensing_id, prescription_item_id, outcome, quantity, batch_number, expiry_date)
                SELECT id, $1, 'dispensed', 9, 'B9', current_date + 30 FROM dispensings LIMIT 1`, [flu.id]), /More than the prescribed quantity|already/);
            await assert.rejects(pool.query(`DELETE FROM dispensings`), /append-only/);
            r = await call('POST', `/pharmacy/prescriptions/${S.rxNumber}/dispense`, { token: S.pharm, json: { ...good,
                items: [{ item_id: flu.id, outcome: 'dispensed', quantity: 8, batch_number: 'B124', expiry_date: inYear(1) },
                        { item_id: mor.id, outcome: 'dispensed', quantity: 4, batch_number: 'M1', expiry_date: inYear(1), controlled_register_ref: 'CDR 14/2026' }] } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            assert.strictEqual(r.data.prescription.status, 'dispensed');
            assert.strictEqual(r.data.prescription.dispensings.length, 2);
            r = await call('POST', `/pharmacy/prescriptions/${S.rxNumber}/dispense`, { token: S.pharm, json: { ...good,
                items: [{ item_id: flu.id, outcome: 'dispensed', quantity: 1, batch_number: 'B', expiry_date: inYear(1) }] } });
            assert.strictEqual(r.status, 409, 'fully dispensed');
            r = await call('GET', '/pharmacy/dispensings', { token: S.pharm });
            assert.strictEqual(r.data.dispensings.length, 2);
            r = await call('GET', '/my-file', { token: S.patient });
            assert.strictEqual(r.data.file.encounters.find(e => e.id === S.enc).prescriptions[0].status, 'dispensed');
            const { rows } = await pool.query(`SELECT action FROM audit_log WHERE action LIKE 'prescription.%'`);
            for (const a of ['prescription.sign', 'prescription.pharmacy_view', 'prescription.dispense']) assert.ok(rows.find(x => x.action === a), a);
            await pool.query(`UPDATE pledge_versions SET status = 'draft' WHERE regulator = 'HPCZ'`).catch(() => {});
        });

        await step('child: Under-5 form with the immunisation schedule; guardian books, the booking opens the file', async () => {
            const { rows: [child] } = await pool.query(
                `INSERT INTO patients (full_name, date_of_birth, sex, created_by) SELECT 'Chanda Tembo', current_date - interval '300 days', 'male', p.user_id
                 FROM patients p WHERE p.id = $1 RETURNING id`, [S.patientId]);
            S.childId = child.id;
            await pool.query(`INSERT INTO patient_files (patient_id) VALUES ($1)`, [child.id]);
            await pool.query(`INSERT INTO patient_guardians (patient_id, user_id, relationship) SELECT $1, user_id, 'mother' FROM patients WHERE id = $2`, [child.id, S.patientId]);
            let r = await call('POST', '/bookings', { token: S.patient, json: { practitioner_id: S.nurseId, type: 'clinic', starts_at: S.at('10:30'), reason: 'Fever and cough', patient_id: child.id } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); const booking = r.data.booking.id;
            await call('POST', `/bookings/${booking}/confirm`, { token: S.nurse });
            r = await call('POST', '/encounters', { token: S.nurse, json: { booking_id: booking, form_id: 'u5' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); assert.strictEqual(r.data.location_status, 'unavailable', 'no location: the visit still starts');
            const E = `/encounters/${r.data.encounter_id}`, F = 'u5';
            // 300 days old: birth to 14-week doses are due or missed; record the first two visits as given
            const values = { [`${F}:2:0:imm:r:bcg`]: 'Given', [`${F}:2:0:imm:r:opv0`]: 'Given', [`${F}:2:0:imm:r:opv1`]: 'Given',
                [`${F}:2:0:imm:r:penta1`]: 'Not given', [`${F}:2:0:imm:why:penta1`]: 'Out of stock', [`${F}:1:1`]: '128',
                [`${F}:4:0:list`]: [{ sys: 'ICD-10', code: 'Z00.1', title: 'Routine child health examination', certainty: 'Confirmed' }] };
            r = await call('PUT', `${E}/form`, { token: S.nurse, json: { values } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            r = await call('GET', E, { token: S.nurse });
            const imm = r.data.workspace.summary.find(s => s.section === 'Immunisation schedule');
            assert.ok(imm.items.find(i => i.label === 'Immunisation: BCG' && /Given/.test(i.value)));
            assert.ok(imm.items.find(i => i.label === 'Immunisation: PCV 1' && /Missed/.test(i.value)), 'missed doses are flagged from the date of birth');
            r = await call('POST', `${E}/sign`, { token: S.nurse, json: { confirm: true } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
        });

        await step('the patient holds the file: view, export and see who opened it', async () => {
            let r = await call('GET', '/my-file', { token: S.patient });
            assert.strictEqual(r.status, 200);
            assert.strictEqual(r.data.file.encounters.length, 1);
            const enc = r.data.file.encounters[0];
            assert.strictEqual(enc.module_name, 'Adults', 'the workspace form\'s name');
            assert.ok(enc.form_summary.find(x => x.section === 'Examination').items.find(i => /erythema/.test(i.value)), 'the record in words');
            assert.ok(!('form_values' in enc), 'raw answers are not sent to the patient');
            assert.strictEqual(enc.diagnoses[0].icd10_code, 'T81.4');
            assert.strictEqual(enc.amendments.length, 1);
            assert.strictEqual(r.data.file.standing_history.allergies, 'Penicillin (rash)', 'the patient sees the summary their health worker updated');
            assert.strictEqual(r.data.file.standing_history.updated_by_name, 'Mary Banda');
            const res = await fetch(base + '/my-file/export', { headers: { Authorization: 'Bearer ' + S.patient } });
            assert.match(res.headers.get('content-disposition'), /attachment; filename="patient-file-/);
            r = await call('GET', `/my-file?patient_id=${S.childId}`, { token: S.patient });
            assert.strictEqual(r.data.file.encounters[0].module_name, 'Growth monitoring & immunisation', 'guardian sees the child\'s file');
            r = await call('GET', '/my-file/access-log', { token: S.patient });
            const seen = r.data.entries.map(e => `${e.action}:${e.by_name}`);
            assert.ok(seen.includes('file.view:Mary Banda'), JSON.stringify(seen));
            assert.ok(seen.includes('encounter.sign:Mary Banda'), JSON.stringify(seen));
        });

        await step('patient shares the file: limited views, revocable, and told when it is opened', async () => {
            let r = await call('POST', '/my-file/shares', { token: S.patient, json: { recipient_name: 'Dr Phiri', recipient_contact: 'phiri@clinic.zm', lawful_basis: 'court_order' } });
            assert.strictEqual(r.status, 400, 'a patient shares by their own request or a referral');
            r = await call('POST', '/my-file/shares', { token: S.patient, json: { recipient_name: 'Dr Phiri', recipient_organisation: 'Chipata Central Hospital', recipient_contact: 'phiri@clinic.zm', lawful_basis: 'referral_continuity_of_care', max_views: 2 } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            const link = r.data.link_path.replace('/api', '');
            const { rows: [stored] } = await pool.query('SELECT token_hash FROM file_shares WHERE id = $1', [r.data.share.id]);
            assert.ok(!link.includes(stored.token_hash), 'only the hash is stored');
            r = await call('GET', link); assert.strictEqual(r.status, 200); assert.strictEqual(r.data.views_left, 1);
            assert.strictEqual(r.data.file.patient.full_name, 'Grace Tembo');
            assert.strictEqual(r.data.file.patient.patient_number, 'HC000001-00');
            r = await call('GET', link); assert.strictEqual(r.data.views_left, 0);
            assert.strictEqual((await call('GET', link)).status, 404, 'used up');
            assert.strictEqual((await call('GET', '/shared/not-a-real-token-not-a-real-token-123456')).status, 404);
            r = await call('POST', '/my-file/shares', { token: S.patient, json: { recipient_name: 'Insurer', recipient_contact: '0977000000' } });
            const link2 = r.data.link_path.replace('/api', '');
            assert.strictEqual((await call('POST', `/my-file/shares/${r.data.share.id}/revoke`, { token: S.patient })).status, 200);
            assert.strictEqual((await call('GET', link2)).status, 404, 'revoked');
            r = await call('GET', '/auth/notifications', { token: S.patient });
            assert.ok(r.data.notifications.some(n => n.title === 'Your shared file was opened'));
        });

        await step('administrator: opens any file and shares it with anyone; audited and the patient is told', async () => {
            assert.strictEqual((await call('GET', `/admin/patients/${S.patientId}/file`, { token: S.verifier })).status, 403);
            let r = await call('GET', '/admin/patients?q=Tembo', { token: S.admin });
            assert.strictEqual(r.data.patients.length, 2);
            assert.match(r.data.patients.find(p => p.full_name === 'Chanda Tembo').patient_number, /^HC\d{6}-00$/, 'a child added later is numbered too');
            r = await call('GET', '/admin/patients?q=hc000001-00', { token: S.admin });
            assert.strictEqual(r.data.patients[0].full_name, 'Grace Tembo', 'find by patient number, any case');
            await assert.rejects(pool.query(`UPDATE patients SET patient_number = 'HC999999-00' WHERE patient_number = 'HC000001-00'`), /cannot be changed/);
            // Entering a district's NRC code fills it in on that district's "-00" numbers (35 is a TEST value, not Chipata's real code)
            r = await call('PUT', `/admin/districts/${S.district.Chipata.id}`, { token: S.admin, json: { nrc_code: '64' } });
            assert.strictEqual(r.status, 409, 'Chingola already uses 64');
            r = await call('PUT', `/admin/districts/${S.district.Chipata.id}`, { token: S.admin, json: { nrc_code: '35' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            r = await call('GET', '/auth/me', { token: S.patient });
            assert.strictEqual(r.data.patient.patient_number, 'HC000001-35', 'suffix filled in, six digits unchanged');
            r = await call('PUT', `/admin/districts/${S.district.Chipata.id}`, { token: S.admin, json: { nrc_code: '36' } });
            assert.strictEqual(r.status, 409, 'a code cannot be changed once set');
            r = await call('GET', '/admin/districts', { token: S.admin });
            assert.strictEqual(r.data.districts.find(d => d.name === 'Chipata').patients, 1);
            r = await call('GET', `/admin/patients/${S.patientId}/file`, { token: S.admin });
            assert.strictEqual(r.status, 200, 'no consent or reason needed');
            assert.strictEqual(r.data.file.encounters.length, 1);
            r = await call('POST', `/admin/patients/${S.patientId}/shares`, { token: S.admin, json: { recipient_name: 'Investigating officer', recipient_organisation: 'HPCZ', recipient_contact: 'inspector@hpcz.example', lawful_basis: 'regulator_investigation', expires_in_days: 30, max_views: 5 } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            const shareId = r.data.share.id, link = r.data.link_path.replace('/api', '');
            assert.strictEqual((await call('GET', link)).status, 200);
            r = await call('GET', '/my-file/shares', { token: S.patient });
            const adminShare = r.data.shares.find(s => s.id === shareId);
            assert.strictEqual(adminShare.created_by_role, 'admin', 'the patient sees administrator shares');
            assert.strictEqual((await call('POST', `/my-file/shares/${shareId}/revoke`, { token: S.patient })).status, 404, 'the administrator manages their own links');
            assert.strictEqual((await call('POST', `/admin/shares/${shareId}/revoke`, { token: S.admin })).status, 200);
            r = await call('GET', '/auth/notifications', { token: S.patient });
            for (const title of ['An administrator opened your file', 'An administrator shared your file']) assert.ok(r.data.notifications.some(n => n.title === title), title);
            r = await call('GET', '/my-file/access-log', { token: S.patient });
            const seen = r.data.entries.map(e => `${e.action}:${e.by_name}`);
            for (const x of ['file.view:Administrator', 'share.create:Administrator', 'share.view:Share link']) assert.ok(seen.includes(x), x);
            await assert.rejects(pool.query('DELETE FROM file_shares'), /permanent/);
            await assert.rejects(pool.query(`UPDATE file_shares SET recipient_name = 'Someone else'`), /not changed/);
        });

        await step('seeing a patient makes them yours: my patients, and access after the booking ends', async () => {
            let r = await call('GET', '/registry/my-patients', { token: S.nurse });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.ok(r.data.patients.some(p => p.id === S.patientId && p.my_patient && p.can_open), 'the adult patient is the nurse\'s');
            assert.ok(r.data.patients.some(p => p.id === S.childId), 'the child too');
            const { rows: [cr] } = await pool.query('SELECT visits FROM care_relationships WHERE staff_id = $1 AND patient_id = $2', [S.nurseId, S.patientId]);
            assert.ok(cr.visits >= 1);
        });

        await step('records officer: no council number needed, registry closed until approved', async () => {
            let r = await call('POST', '/auth/register/practitioner', { json: { full_name: 'Ruth Zulu', email: 'ruth@test.zm', password: 'Records-pass-1', cadre_code: 'records_officer' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.records = r.data.token; S.recordsId = r.data.user.id;
            assert.match(r.data.next, /staff confidentiality pledge/);
            r = await call('GET', '/practitioner/readiness', { token: S.records });
            assert.ok(!r.data.next_steps.some(x => x.step === 'upload_practising_licence'), 'no practising licence for records staff');
            r = await call('GET', '/practitioner/pledge', { token: S.records });
            assert.strictEqual(r.data.pledge.regulator, 'STAFF');
            assert.strictEqual((await call('GET', '/registry/search?q=grace', { token: S.records })).status, 403, 'not approved yet');
            r = await call('POST', '/practitioner/pledge/sign', { token: S.records, json: { pledge_version_id: r.data.pledge.id, typed_name: 'Ruth Zulu', agree: true } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            await pool.query(`UPDATE practitioner_profiles SET photo_pending_path = 'photos/r.jpg' WHERE user_id = $1`, [S.recordsId]);
            await pool.query(`UPDATE practitioner_profiles SET verification_status = 'approved', verified_at = now() WHERE user_id = $1`, [S.recordsId]);
            const { rows: [a] } = await pool.query('SELECT practitioner_is_approved($1) AS ok', [S.recordsId]);
            assert.strictEqual(a.ok, true, 'approved with no licence (no council)');
        });

        await step('patient registry: fuzzy name, number and phone search show identity only', async () => {
            let r = await call('GET', '/registry/search?q=grase tembo', { token: S.records });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data)); assert.strictEqual(r.data.kind, 'name');
            const g = r.data.patients.find(p => p.id === S.patientId);
            assert.ok(g, 'a misspelt name still finds Grace Tembo');
            assert.strictEqual(g.can_open, false); assert.strictEqual(g.my_patient, false);
            assert.ok(!('address' in g) && !('nrc' in g), 'identity details only');
            r = await call('GET', `/registry/search?q=${encodeURIComponent(g.patient_number.slice(0, 6))}`, { token: S.records });
            assert.strictEqual(r.data.kind, 'patient_number'); assert.ok(r.data.patients.some(p => p.id === S.patientId));
            r = await call('GET', '/registry/search?q=0977000111', { token: S.records });
            assert.strictEqual(r.data.kind, 'phone'); assert.ok(r.data.patients.some(p => p.id === S.patientId), 'next of kin phone finds the patient');
            assert.strictEqual((await call('GET', '/registry/search?q=ab', { token: S.records })).status, 400, 'at least 3 characters');
            r = await call('GET', `/registry/patients/${S.patientId}`, { token: S.records });
            assert.strictEqual(r.data.patient.can_open, false); assert.ok(!r.data.patient.address);
            assert.strictEqual((await call('GET', `/patients/${S.patientId}/file`, { token: S.records })).status, 403, 'file closed until seen');
            assert.strictEqual((await call('GET', '/registry/search?q=grace', { token: S.patient })).status, 403, 'patients cannot search');
            const { rows: [au] } = await pool.query(`SELECT count(*)::int AS n FROM audit_log WHERE action = 'registry.search' AND actor_id = $1`, [S.recordsId]);
            assert.ok(au.n >= 3, 'every search is audited');
        });

        await step('register a walk-in: NRC kept encrypted, duplicates caught', async () => {
            const base = { full_name: 'Joseph Mwale', date_of_birth: '1985-03-12', sex: 'male', district_id: S.district.Chipata.id, town_name: 'Kapata' };
            let r = await call('POST', '/registry/patients', { token: S.records, json: { ...base, nrc: '123456/78' } });
            assert.strictEqual(r.status, 400, 'NRC format');
            r = await call('POST', '/registry/patients', { token: S.records, json: { ...base, nrc: '123456/78/1', phone: '0966111222' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.walkIn = r.data.patient.id;
            assert.match(r.data.patient.patient_number, /^HC\d{6}-\d\d$/);
            const { rows: [x] } = await pool.query('SELECT nrc_encrypted, nrc_hash FROM patients WHERE id = $1', [S.walkIn]);
            assert.ok(x.nrc_encrypted.startsWith('v1:') && !x.nrc_encrypted.includes('123456'), 'NRC encrypted at rest');
            r = await call('POST', '/registry/patients', { token: S.records, json: { ...base, full_name: 'Someone Else', nrc: '123456 / 78 / 1' } });
            assert.strictEqual(r.status, 409, 'same NRC'); assert.match(r.data.error, /Joseph Mwale/);
            r = await call('POST', '/registry/patients', { token: S.records, json: { ...base, full_name: 'Josef Mwale' } });
            assert.strictEqual(r.status, 409); assert.ok(r.data.possible_matches.some(p => p.id === S.walkIn), 'similar name, same birthday');
            r = await call('POST', '/registry/patients', { token: S.records, json: { ...base, full_name: 'Josef Mwale', confirm_new: true } });
            assert.strictEqual(r.status, 201, 'registered anyway when confirmed');
            r = await call('GET', '/registry/search?q=123456/78/1', { token: S.records });
            assert.strictEqual(r.data.kind, 'nrc'); assert.deepStrictEqual(r.data.patients.map(p => p.id), [S.walkIn]);
            const { rows: [au] } = await pool.query(`SELECT details FROM audit_log WHERE action = 'registry.search' AND actor_id = $1 ORDER BY id DESC LIMIT 1`, [S.recordsId]);
            assert.strictEqual(au.details.q, '[NRC]', 'the NRC itself is not written to the audit log');
        });

        await step('walk-in visit, location never a rule: the patient becomes yours and the file opens', async () => {
            let r = await call('POST', '/encounters', { token: S.records, json: { patient_id: S.walkIn, form_id: 'gen-adults', latitude: -8.95, longitude: 28.89 } });
            assert.strictEqual(r.status, 201, 'far from anyone\'s base (Kawambwa): ' + JSON.stringify(r.data));
            assert.strictEqual(r.data.location_status, 'captured');
            r = await call('POST', '/encounters', { token: S.records, json: { patient_id: S.walkIn, form_id: 'lab-req' } });
            assert.strictEqual(r.status, 201, 'location is optional'); assert.strictEqual(r.data.location_status, 'unavailable');
            r = await call('GET', `/registry/patients/${S.walkIn}`, { token: S.records });
            assert.strictEqual(r.data.patient.can_open, true); assert.strictEqual(r.data.patient.my_patient, true);
            assert.strictEqual(r.data.patient.nrc, '********8/1', 'masked NRC once you can open the file');
            assert.strictEqual((await call('GET', `/patients/${S.walkIn}/file`, { token: S.records })).status, 200);
            r = await call('GET', '/registry/my-patients', { token: S.records });
            assert.strictEqual(r.data.total, 1); assert.strictEqual(r.data.patients[0].visits, 2);
            r = await call('GET', '/practitioner/home', { token: S.records });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.strictEqual(r.data.counts.my_patients, 1); assert.strictEqual(r.data.counts.drafts, 2);
            assert.strictEqual(r.data.recent_patients[0].id, S.walkIn);
        });

        await step('nearby requests: staff near the patient are told; the first to take it gets the booking', async () => {
            let r = await call('POST', '/bookings/open', { token: S.patient, json: { type: 'home', starts_at: S.at('15:00'), reason: 'Blood pressure check at home', visit_latitude: -13.6402, visit_longitude: 32.6518 } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.openReq = r.data.booking.id;
            assert.ok(r.data.staff_told >= 1, 'the nurse in Chipata is told'); assert.strictEqual(r.data.booking.open_request, true);
            r = await call('POST', '/bookings/open', { token: S.patient, json: { type: 'home', starts_at: S.at('15:00'), reason: 'Out of the country', visit_latitude: -1.29, visit_longitude: 36.82 } });
            assert.strictEqual(r.status, 400, 'must be in Zambia');
            r = await call('GET', '/auth/notifications', { token: S.nurse });
            assert.ok(r.data.notifications.some(n => /Nearby home visit request/.test(n.title) && /km away/.test(n.body)));
            r = await call('GET', '/bookings/nearby?latitude=-13.636&longitude=32.645', { token: S.nurse });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            const req1 = r.data.requests.find(x => x.id === S.openReq);
            assert.ok(req1 && req1.distance_km < 2, 'listed with its distance');
            assert.ok(!('visit' in req1) && !req1.patient.name, 'no pin or name before taking it');
            r = await call('GET', '/bookings/nearby', { token: S.records });
            assert.ok(!r.data.requests.some(x => x.id === S.openReq), 'a clinical request is not shown to records staff');
            r = await call('POST', `/bookings/${S.openReq}/take`, { token: S.nurse });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data)); assert.strictEqual(r.data.booking.status, 'confirmed');
            assert.strictEqual(r.data.booking.visit.latitude, -13.6402, 'pin shared once taken');
            r = await call('POST', `/bookings/${S.openReq}/take`, { token: S.records });
            assert.strictEqual(r.status, 409, 'already taken');
            r = await call('GET', '/auth/notifications', { token: S.patient });
            assert.ok(r.data.notifications.some(n => /accepted your home visit request/.test(n.title)));
            r = await call('POST', `/bookings/${S.openReq}/cancel`, { token: S.nurse, json: { reason: 'Test clean-up' } });
            assert.strictEqual(r.status, 200);
        });

        await step('visit: started any time, location recorded but never required, lifecycle enforced by the database', async () => {
            await assert.rejects(pool.query(`UPDATE bookings SET starts_at = starts_at + interval '1 hour' WHERE id = $1`, [S.booking]), /cannot be changed/);
            let r = await call('POST', `/bookings/${S.booking}/no-show`, { token: S.nurse });
            assert.strictEqual(r.status, 409, 'too early for a no-show');
            // Owner's rules: no time restriction (the visit is still days ahead), and no location never stops
            // a visit, even a home visit; it is only recorded (015)
            r = await call('POST', `/bookings/${S.booking}/check-in`, { token: S.nurse, json: {} });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            const { rows: [ci] } = await pool.query('SELECT checkin_location_status FROM bookings WHERE id = $1', [S.booking]);
            assert.strictEqual(ci.checkin_location_status, 'unavailable');
            await assert.rejects(pool.query(`UPDATE bookings SET status = 'requested' WHERE id = $1`, [S.booking]), /cannot go from in_progress to requested/);
            r = await call('POST', `/bookings/${S.booking}/cancel`, { token: S.patient, json: { reason: 'Changed my mind' } });
            assert.strictEqual(r.status, 409, 'cannot cancel a visit in progress');
            r = await call('POST', `/bookings/${S.booking}/check-out`, { token: S.nurse, json: { latitude: -1.29, longitude: 36.82 } });
            assert.strictEqual(r.status, 200, 'a position outside Zambia is recorded, not refused');
            const { rows: [co] } = await pool.query('SELECT checkout_location_status FROM bookings WHERE id = $1', [S.booking]);
            assert.strictEqual(co.checkout_location_status, 'outside_zambia');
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
            let r = await call('POST', '/auth/register/patient', { json: { full_name: 'Peter Zulu', phone: '0961000002', password: 'Patient-pass-2', sex: 'male', date_of_birth: '1985-03-10',
                district_id: S.district.Chingola.id, town_name: 'Nchanga' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            const me = await call('GET', '/auth/me', { token: r.data.token });
            assert.match(me.data.patient.patient_number, /^HC\d{6}-64$/, 'Chingola patients end in -64');
            r = await call('POST', '/auth/login', { json: { identifier: '0961000002', password: 'Patient-pass-2' } });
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

        await step('admin dashboard numbers and readable audit log', async () => {
            let r = await call('GET', '/admin/overview', { token: S.admin });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.ok(r.data.overview.patients >= 1 && r.data.overview.users_by_role.practitioner >= 1);
            assert.strictEqual(r.data.overview.districts_without_code, 116 - 5, 'four known codes plus the one entered in this test');
            assert.strictEqual((await call('GET', '/admin/overview', { token: S.verifier })).status, 403, 'administrators only');
            r = await call('GET', '/admin/audit?action=credential.', { token: S.admin });
            assert.ok(r.data.entries.length && r.data.entries.every(e => e.action.startsWith('credential.')));
            assert.ok(r.data.entries.some(e => e.actor_name), 'who did it is shown');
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
        await require('../src/lib/documentScan').stop();
        await new Promise(r => setTimeout(r, 300));   // let any background scan finish writing
        await pool.end();
        fs.rmSync(process.env.UPLOAD_DIR, { recursive: true, force: true });
    }
})();
