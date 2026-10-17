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
            r = await call('POST', '/bookings', { token: S.patient, json: { ...base, starts_at: S.at('08:00'), visit_latitude: -15.41, visit_longitude: 28.28 } });
            assert.strictEqual(r.status, 409, 'Lusaka is outside the 15 km Chipata area'); assert.match(r.data.error, /outside/);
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

        await step('file access only by request: nurse asks, patient declines or approves', async () => {
            const { rows: [pt] } = await pool.query(`SELECT p.id FROM patients p JOIN users u ON u.id = p.user_id WHERE u.email = 'grace@test.zm'`);
            S.patientId = pt.id;
            let r = await call('GET', '/consents', { token: S.patient });
            assert.strictEqual(r.data.consents.length, 0, 'booking alone gives no access');
            assert.strictEqual((await call('GET', `/patients/${S.patientId}/file`, { token: S.nurse })).status, 403);
            assert.strictEqual((await call('POST', '/encounters', { token: S.nurse, json: { booking_id: S.booking } })).status, 403);
            assert.strictEqual((await call('POST', '/consents', { token: S.patient, json: { practitioner_id: S.nurseId, scope: 'ongoing' } })).status, 404, 'no self-service consent endpoint');
            r = await call('POST', `/bookings/${S.booking}/request-access`, { token: S.nurse, json: { reason: 'x' } });
            assert.strictEqual(r.status, 400, 'a reason is needed');
            r = await call('POST', `/bookings/${S.booking}/request-access`, { token: S.nurse, json: { reason: 'To review your surgical history before dressing the wound', scope: 'ongoing' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            r = await call('POST', `/bookings/${S.booking}/request-access`, { token: S.nurse, json: { reason: 'Asking twice for the file' } });
            assert.strictEqual(r.status, 409, 'one pending request at a time');
            assert.strictEqual((await call('POST', `/bookings/${S.booking}/request-access`, { token: S.patient, json: { reason: 'Patient trying' } })).status, 403);
            r = await call('GET', '/auth/notifications', { token: S.patient });
            assert.ok(r.data.notifications.some(n => /asks to open your patient file/.test(n.title)));
            r = await call('GET', '/my-file/requests', { token: S.patient });
            assert.strictEqual(r.data.requests[0].status, 'pending');
            r = await call('POST', `/my-file/requests/${r.data.requests[0].id}/decline`, { token: S.patient });
            assert.strictEqual(r.status, 200);
            assert.strictEqual((await call('GET', `/patients/${S.patientId}/file`, { token: S.nurse })).status, 403, 'declined: still no access');
            await call('POST', `/bookings/${S.booking}/request-access`, { token: S.nurse, json: { reason: 'Need your history to assess the wound', scope: 'ongoing' } });
            r = await call('GET', '/my-file/requests', { token: S.patient });
            const pending = r.data.requests.find(x => x.status === 'pending');
            r = await call('POST', `/my-file/requests/${pending.id}/approve`, { token: S.patient, json: { scope: 'ongoing' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.strictEqual((await call('POST', `/my-file/requests/${pending.id}/approve`, { token: S.patient })).status, 409);
            r = await call('GET', `/patients/${S.patientId}/file`, { token: S.nurse });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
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
            r = await call('POST', `/bookings/${S.booking}/request-access`, { token: S.nurse, json: { reason: 'Asking again for the file' } });
            assert.strictEqual(r.status, 409, 'already has access');
            await assert.rejects(pool.query(`INSERT INTO consents (patient_id, practitioner_id, scope, granted_by)
                SELECT p.id, $1, 'ongoing', p.user_id FROM patients p WHERE p.id = $2`, [S.nurseId, S.patientId]), /must first request access/);
        });

        await step('standard OPD assessment (SmartCare-style): sections checked, incomplete record cannot be signed', async () => {
            let r = await call('GET', '/reference/assessment-modules');
            assert.deepStrictEqual(r.data.modules.map(m => m.code), ['opd', 'under_five', 'antenatal', 'family_planning', 'tb_screening']);
            r = await call('POST', '/encounters', { token: S.nurse, json: { booking_id: S.booking, module_code: 'under_five' } });
            assert.strictEqual(r.status, 409, 'Under Five does not fit an adult');
            r = await call('POST', '/encounters', { token: S.nurse, json: { booking_id: S.booking } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); S.enc = r.data.encounter_id;
            assert.strictEqual(r.data.triage_required, false);
            assert.strictEqual(r.data.card, 'adult', 'adult OPD record card');
            assert.strictEqual((await call('POST', '/encounters', { token: S.nurse, json: { booking_id: S.booking } })).status, 409, 'one assessment per booking');
            const E = `/encounters/${S.enc}`;
            r = await call('GET', E, { token: S.nurse });
            assert.strictEqual(r.data.card, 'adult');
            assert.ok(r.data.encounter.patient_details.district, 'card details start from the patient profile');
            assert.match(r.data.patient.patient_number, /^HC\d{6}-\d{2}$/);
            r = await call('GET', `/bookings/${S.booking}`, { token: S.nurse });
            assert.strictEqual(r.data.booking.encounter.id, S.enc, 'the booking links to its record card');
            r = await call('PUT', E, { token: S.nurse, json: {
                patient_details: { address: 'House 4, Kapata', chief: 'Chief Mpezeni', district: 'Chipata', religion: 'Christian', next_of_kin_name: 'John Tembo', next_of_kin_address: 'House 4, Kapata', shoe_size: '7' },
                systems_review: 'CVS, RS: nil. GIT: poor appetite.',
                examination_notes: 'Febrile to touch. Abdominal wound: 4 cm erythema, purulent discharge.',
                outcome: { admitted_to_ward: 'Not admitted' } } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            const { rows: [card] } = await pool.query('SELECT patient_details, outcome FROM encounters WHERE id = $1', [S.enc]);
            assert.strictEqual(card.patient_details.chief, 'Chief Mpezeni');
            assert.ok(!('shoe_size' in card.patient_details), 'only the card\'s fields are kept');
            assert.strictEqual(card.outcome.admitted_to_ward, 'Not admitted');
            r = await call('PUT', E, { token: S.nurse, json: { examination: { lungs: { status: 'normal' } } } });
            assert.strictEqual(r.status, 400, 'unknown examination system');
            r = await call('PUT', E, { token: S.nurse, json: { examination: { skin: { status: 'abnormal' } } } });
            assert.strictEqual(r.status, 400, 'abnormal findings must be described');
            r = await call('PUT', E, { token: S.nurse, json: {
                presenting_complaint: 'Painful, discharging abdominal wound for 3 days',
                history_of_complaint: 'Caesarean section 10 days ago; wound red and discharging since day 7.',
                histories: { past_surgical: 'Caesarean section, Chipata Central Hospital', allergies: 'None known', obs_gynae: { gravida: '2', para: '2' } },
                examination: { general: { status: 'normal' }, abdomen: { status: 'abnormal', findings: '4 cm erythema around incision, purulent discharge' } },
                assessment_notes: 'Superficial surgical site infection' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            r = await call('POST', `${E}/sign`, { token: S.nurse });
            assert.strictEqual(r.status, 400);
            for (const k of ['vitals', 'diagnoses', 'plan']) assert.ok(r.data.details[k], k + ' missing');
            r = await call('POST', `${E}/vitals`, { token: S.nurse, json: { systolic_mmhg: 80, diastolic_mmhg: 90 } });
            assert.strictEqual(r.status, 400, 'diastolic above systolic');
            r = await call('POST', `${E}/vitals`, { token: S.nurse, json: { glucose_test: 'fbs' } });
            assert.strictEqual(r.status, 400, 'FBS needs a value');
            r = await call('POST', `${E}/vitals`, { token: S.nurse, json: { temperature_c: 37.9, pulse_bpm: 96, systolic_mmhg: 118, diastolic_mmhg: 76, resp_rate: 18, spo2_pct: 98, weight_kg: 64, height_cm: 160, muac_cm: 27, pain_score: 6, glucose_mmol_l: 5.4, glucose_test: 'fbs', malaria_rdt: 'negative' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data));
            assert.strictEqual(Number(r.data.vitals.bmi), 25);
            assert.strictEqual(r.data.vitals.glucose_test, 'fbs');
            assert.strictEqual(r.data.vitals.malaria_rdt, 'negative');
            r = await call('PUT', `${E}/triage`, { token: S.nurse, json: { avpu: 'A' } });
            assert.strictEqual(r.status, 409, 'ETAT is for children'); assert.match(r.data.error, /children/);
            r = await call('POST', `${E}/diagnoses`, { token: S.nurse, json: { certainty: 'working' } });
            assert.strictEqual(r.status, 400, 'a diagnosis needs words or a code');
            r = await call('POST', `${E}/diagnoses`, { token: S.nurse, json: { icd10_code: 't81.4', icd10_title: 'Infection following a procedure', certainty: 'confirmed', is_primary: true } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); assert.strictEqual(r.data.diagnosis.icd10_code, 'T81.4');
            r = await call('POST', `${E}/diagnoses`, { token: S.nurse, json: { icd10_code: 'L03.3', icd10_title: 'Cellulitis of trunk', certainty: 'differential', is_primary: true } });
            assert.strictEqual(r.status, 409, 'only one primary diagnosis');
            r = await call('PUT', E, { token: S.nurse, json: {
                plan: 'Clean and dress daily; oral antibiotics; review in 3 days',
                medications: [{ drug: 'Flucloxacillin', dose: '500 mg', route: 'oral', frequency: 'QID', duration: '5 days' }],
                investigations: [{ test: 'Wound swab for culture', status: 'requested' }],
                follow_up_on: inYear(1) } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            r = await call('POST', `${E}/sign`, { token: S.nurse });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.strictEqual((await call('PUT', E, { token: S.nurse, json: { plan: 'changed' } })).status, 409, 'signed record is locked');
            assert.strictEqual((await call('POST', `${E}/vitals`, { token: S.nurse, json: { pulse_bpm: 80 } })).status, 409);
            await assert.rejects(pool.query(`UPDATE encounters SET plan = 'x' WHERE id = $1`, [S.enc]), /signed/);
            r = await call('POST', `${E}/amendments`, { token: S.nurse, json: { field: 'plan', new_value: 'Review in 2 days', reason: 'Clinic closed on day 3' } });
            assert.strictEqual(r.status, 201);
        });

        await step('child: WHO ETAT triage worked out by the database; Under Five module; guardian decides access', async () => {
            const { rows: [child] } = await pool.query(
                `INSERT INTO patients (full_name, date_of_birth, sex, created_by) SELECT 'Chanda Tembo', current_date - interval '2 years', 'male', p.user_id
                 FROM patients p WHERE p.id = $1 RETURNING id`, [S.patientId]);
            S.childId = child.id;
            await pool.query(`INSERT INTO patient_files (patient_id) VALUES ($1)`, [child.id]);
            await pool.query(`INSERT INTO patient_guardians (patient_id, user_id, relationship) SELECT $1, user_id, 'mother' FROM patients WHERE id = $2`, [child.id, S.patientId]);
            let r = await call('POST', '/bookings', { token: S.patient, json: { practitioner_id: S.nurseId, type: 'clinic', starts_at: S.at('10:30'), reason: 'Fever and cough', patient_id: child.id } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); const booking = r.data.booking.id;
            await call('POST', `/bookings/${booking}/confirm`, { token: S.nurse });
            await call('POST', `/bookings/${booking}/request-access`, { token: S.nurse, json: { reason: 'Child health visit, need immunisation history' } });
            r = await call('GET', `/my-file/requests?patient_id=${child.id}`, { token: S.patient });
            r = await call('POST', `/my-file/requests/${r.data.requests[0].id}/approve?patient_id=${child.id}`, { token: S.patient, json: { scope: 'ongoing' } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            r = await call('POST', '/encounters', { token: S.nurse, json: { booking_id: booking, module_code: 'antenatal' } });
            assert.strictEqual(r.status, 409, 'Antenatal does not fit a boy');
            r = await call('POST', '/encounters', { token: S.nurse, json: { booking_id: booking, module_code: 'under_five' } });
            assert.strictEqual(r.status, 201, JSON.stringify(r.data)); assert.strictEqual(r.data.triage_required, true);
            assert.strictEqual(r.data.card, 'paediatric', 'paediatric OPD record card for a child');
            const E = `/encounters/${r.data.encounter_id}`;
            r = await call('PUT', E, { token: S.nurse, json: { histories: { paediatric: { immunisations: ['bcg_opv0', 'yellow_fever'] } } } });
            assert.strictEqual(r.status, 400, 'only the card\'s immunisations');
            r = await call('PUT', E, { token: S.nurse, json: { histories: { paediatric: { birth_history: 'Term, SVD, cried at birth', immunisations: ['dose1', 'bcg_opv0'] } } } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            const { rows: [ph] } = await pool.query('SELECT histories FROM encounters WHERE id = $1', [E.split('/')[2]]);
            assert.deepStrictEqual(ph.histories.paediatric.immunisations, ['bcg_opv0', 'dose1'], 'kept in the card\'s order');
            r = await call('POST', `${E}/diagnoses`, { token: S.nurse, json: { notes: 'Acute gastroenteritis with some dehydration', certainty: 'working' } });
            assert.strictEqual(r.status, 201, 'a provisional diagnosis can be written in words');
            r = await call('PUT', `${E}/triage`, { token: S.nurse, json: { avpu: 'A', very_hot: true, cold_hands: true, capillary_refill_over_3s: true } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.strictEqual(r.data.triage.category, 'priority', 'shock needs all three signs');
            assert.deepStrictEqual(r.data.triage.priority_signs, ['Very hot']);
            r = await call('PUT', `${E}/triage`, { token: S.nurse, json: { avpu: 'A', very_hot: true, cold_hands: true, capillary_refill_over_3s: true, weak_fast_pulse: true, diarrhoea: true, sunken_eyes: true } });
            assert.strictEqual(r.data.triage.category, 'emergency');
            assert.deepStrictEqual(r.data.triage.emergency_signs, ['Shock (cold hands, capillary refill > 3 s, weak fast pulse)'], 'one dehydration sign is not severe dehydration');
            assert.match(r.data.advice, /EMERGENCY/);
            r = await call('PUT', `${E}/triage`, { token: S.nurse, json: { avpu: 'V', diarrhoea: true, sunken_eyes: true, very_slow_skin_pinch: true } });
            assert.strictEqual(r.data.triage.category, 'emergency');
            assert.ok(r.data.triage.emergency_signs[0].startsWith('Severe dehydration'));
            assert.ok(r.data.triage.priority_signs.includes('Lethargic (responds to voice only)'));
            const encId = E.split('/')[2];
            await pool.query(`UPDATE triage_assessments SET category = 'non_urgent' WHERE encounter_id = $1`, [encId]);
            const { rows: [tri] } = await pool.query('SELECT category FROM triage_assessments WHERE encounter_id = $1', [encId]);
            assert.strictEqual(tri.category, 'emergency', 'a typed-in category is recalculated from the signs');
            r = await call('PUT', E, { token: S.nurse, json: { module_data: { growth_trend: 'up', weight_for_age: 'low' } } });
            assert.strictEqual(r.status, 400);
            assert.ok(r.data.details['module_data.growth_trend'] && r.data.details['module_data.weight_for_age']);
            r = await call('PUT', E, { token: S.nurse, json: {
                presenting_complaint: 'Fever and diarrhoea for 2 days',
                histories: { paediatric: { immunisation_history: 'Up to date per under-five card' } },
                examination: { general: { status: 'abnormal', findings: 'Sunken eyes, skin pinch very slow' } },
                module_data: { growth_trend: 'static', muac_band: 'yellow' },
                plan: 'Plan C rehydration, refer urgently', referral: { to_facility: 'Chipata Central Hospital', reason: 'Severe dehydration', urgency: 'emergency' } } });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            await call('POST', `${E}/vitals`, { token: S.nurse, json: { temperature_c: 38.6, pulse_bpm: 150, weight_kg: 11.2, muac_cm: 12.1, head_circumference_cm: 48 } });
            await call('POST', `${E}/diagnoses`, { token: S.nurse, json: { icd10_code: 'E86', icd10_title: 'Volume depletion', is_primary: true } });
            r = await call('POST', `${E}/sign`, { token: S.nurse });
            assert.strictEqual(r.status, 400);
            assert.ok(r.data.details['module_data.immunisations_up_to_date'], 'required module field');
            await call('PUT', E, { token: S.nurse, json: { module_data: { growth_trend: 'static', muac_band: 'yellow', immunisations_up_to_date: true } } });
            r = await call('POST', `${E}/sign`, { token: S.nurse });
            assert.strictEqual(r.status, 200, JSON.stringify(r.data));
            assert.strictEqual((await call('PUT', `${E}/triage`, { token: S.nurse, json: { avpu: 'A' } })).status, 409, 'triage locked after signing');
        });

        await step('the patient holds the file: view, export and see who opened it', async () => {
            let r = await call('GET', '/my-file', { token: S.patient });
            assert.strictEqual(r.status, 200);
            assert.strictEqual(r.data.file.encounters.length, 1);
            const enc = r.data.file.encounters[0];
            assert.strictEqual(enc.module_name, 'OPD Patient Record Card');
            assert.strictEqual(enc.diagnoses[0].icd10_code, 'T81.4');
            assert.strictEqual(enc.amendments.length, 1);
            assert.strictEqual(r.data.file.standing_history.allergies, 'Penicillin (rash)', 'the patient sees the summary their health worker updated');
            assert.strictEqual(r.data.file.standing_history.updated_by_name, 'Mary Banda');
            const res = await fetch(base + '/my-file/export', { headers: { Authorization: 'Bearer ' + S.patient } });
            assert.match(res.headers.get('content-disposition'), /attachment; filename="patient-file-/);
            r = await call('GET', `/my-file?patient_id=${S.childId}`, { token: S.patient });
            assert.strictEqual(r.data.file.encounters[0].triage.category, 'emergency', 'guardian sees the child\'s file');
            r = await call('GET', '/my-file/access-log', { token: S.patient });
            const seen = r.data.entries.map(e => `${e.action}:${e.by_name}`);
            assert.ok(seen.includes('file.view:Mary Banda'), JSON.stringify(seen));
            assert.ok(seen.includes('consent.grant:You') && seen.includes('encounter.sign:Mary Banda'));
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

        await step('withdrawing consent closes the file to the practitioner', async () => {
            let r = await call('GET', '/consents', { token: S.patient });
            const ongoing = r.data.consents.find(c => c.scope === 'ongoing' && !c.withdrawn_at && c.patient_id === S.patientId);
            assert.strictEqual((await call('POST', `/consents/${ongoing.id}/withdraw`, { token: S.patient })).status, 200);
            assert.strictEqual((await call('POST', `/consents/${ongoing.id}/withdraw`, { token: S.patient })).status, 409);
            assert.strictEqual((await call('GET', `/patients/${S.patientId}/file`, { token: S.nurse })).status, 403);
            await assert.rejects(pool.query('DELETE FROM consents WHERE id = $1', [ongoing.id]), /kept as history/);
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
