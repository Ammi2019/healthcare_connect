// DEVELOPMENT ONLY: fills the database with example people so you can try the app.
//   npm run demo:data
//
// Creates (all passwords: Demo-pass-123):
//   admin@demo.zm                 administrator
//   0971000001  Mary Banda        nurse in Chipata (mary.banda@demo.zm), verified and bookable, home visits, Mon–Fri 08:00–12:00
//   0971000002  Joseph Mwale      midwife in Chipata, verified and bookable, Mon–Sat 14:00–17:00
//   0961000001  Grace Tembo       patient, with one signed visit record from Mary Banda,
//                                 a confirmed visit with Joseph Mwale, and his request to open her file
//   0971000003  Joseph Banda      clinical officer who has just applied: a photo of his practising
//                                 licence (a SAMPLE image) is waiting for review, already read by the scanner
//   0971000005  Ruth Zulu         records / front-desk officer in Chipata, approved; four walk-in patients
//                                 are in the registry, and Grace has an open "any health worker near me" request
//   0971000004  Peter Phiri       pharmacist in Chipata, verified: dispenses Grace's signed prescription
//                                 (its number is printed at the end). To make him approvable the demo
//                                 switches on the DRAFT HPCZ pledge; never do this on a real system.
//
// Refuses to run when NODE_ENV=production. Run it on a fresh database (npm run db:reset).
require('dotenv').config();
const bcrypt = require('bcryptjs');
const pool = require('../db/pool');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { encrypt } = require('../src/lib/crypto');
const { config } = require('../src/config');

if (process.env.NODE_ENV === 'production') {
    console.error('demo-data is for development only.');
    process.exit(1);
}

const PASSWORD = 'Demo-pass-123';

/** The n-th Monday-to-Friday day after today, in Zambian time, as "YYYY-MM-DD". */
function nextWeekday(n) {
    const d = new Date(Date.now() + 2 * 3600 * 1000);   // Zambia is UTC+2
    let found = 0;
    while (found < n) {
        d.setUTCDate(d.getUTCDate() + 1);
        if (d.getUTCDay() !== 0 && d.getUTCDay() !== 6) found++;
    }
    return d.toISOString().slice(0, 10);
}

/** Copy a sample photo (scripts/demo-assets) into the uploads folder; returns the stored path. */
function demoPhoto(name) {
    const rel = path.join('photos', crypto.randomUUID() + '.jpg');
    fs.mkdirSync(path.join(config.uploadDir, 'photos'), { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'demo-assets', name + '.jpg'), path.join(config.uploadDir, rel));
    return rel;
}

async function verifiedPractitioner(db, hash, adminId, { phone, email, photo, name, cadre, regNo, lat, lng, fee, home, slots }) {
    const { rows: [u] } = await db.query(
        `INSERT INTO users (phone, email, password_hash, role, status) VALUES ($1, $2, $3, 'practitioner', 'active') RETURNING id`, [phone, email, hash]);
    await db.query(
        `INSERT INTO practitioner_profiles (user_id, full_name, cadre_code, registration_number, bio, languages, latitude, longitude,
                                           service_radius_km, offers_clinic_visits, offers_home_visits, consultation_fee,
                                           practice_address, verification_status, verified_at, verified_by, photo_path)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 15, true, $9, $10, 'Plot 12, Umodzi Road, Chipata', 'approved', now(), $11, $12)`,
        [u.id, name, cadre, regNo, `${name} has worked in Eastern Province for over ten years.`, ['English', 'Nyanja'], lat, lng, home, fee, adminId, demoPhoto(photo)]);
    const nextYear = `${new Date().getFullYear() + 1}-12-31`;
    await db.query(
        `INSERT INTO credentials (practitioner_id, type, number, issuer, expires_on, file_path, status, reviewed_by, reviewed_at, approval_basis)
         VALUES ($1, 'practising_licence', $2, $3, $4, 'demo/licence.pdf', 'approved', $5, now(), 'document'),
                ($1, 'national_id', $6, 'Department of National Registration', NULL, 'demo/nrc.pdf', 'approved', $5, now(), NULL)`,
        [u.id, regNo, ['nurse', 'midwife'].includes(cadre) ? 'NMCZ' : 'HPCZ', nextYear, adminId, encrypt('123456/78/1')]);
    const { rows: [pv] } = await db.query(
        `SELECT pv.id FROM pledge_versions pv JOIN cadres c ON c.regulator = pv.regulator
         WHERE c.code = $1 AND pv.status = 'active' ORDER BY pv.version DESC LIMIT 1`, [cadre]);
    if (pv) await db.query(`INSERT INTO pledge_signatures (practitioner_id, pledge_version_id, typed_name) VALUES ($1, $2, $3)`, [u.id, pv.id, name]);
    await db.query(
        `INSERT INTO practitioner_equipment (practitioner_id, item_id, evidence_path, serial_number, status, reviewed_by, reviewed_at, expires_on)
         SELECT $1, er.item_id, 'demo/equipment.jpg', CASE WHEN ei.needs_serial_or_calibration THEN 'SN-DEMO' END, 'approved', $2, now(), current_date + 365
         FROM equipment_requirements er JOIN equipment_items ei ON ei.id = er.item_id
         WHERE er.cadre_code = $3 AND er.level = 'essential'`, [u.id, adminId, cadre]);
    for (const [weekday, start, end] of slots) {
        await db.query(`INSERT INTO availability_slots (practitioner_id, weekday, start_time, end_time, slot_minutes) VALUES ($1, $2, $3, $4, 30)`,
            [u.id, weekday, start, end]);
    }
    const { rows: [r] } = await db.query('SELECT bookable FROM practitioner_readiness WHERE practitioner_id = $1', [u.id]);
    if (!r.bookable) throw new Error(`${name} did not become bookable: check the seeds (pledge, equipment).`);
    return u.id;
}

(async () => {
    const db = await pool.connect();
    try {
        const { rows: [existing] } = await db.query(`SELECT 1 FROM users WHERE email = 'admin@demo.zm'`);
        if (existing) { console.log('Demo data is already loaded. Run npm run db:reset first to start again.'); return; }
        await db.query('BEGIN');
        const hash = await bcrypt.hash(PASSWORD, 10);
        const { rows: [admin] } = await db.query(
            `INSERT INTO users (email, password_hash, role, status) VALUES ('admin@demo.zm', $1, 'admin', 'active') RETURNING id`, [hash]);

        const weekdays = [1, 2, 3, 4, 5];
        const mary = await verifiedPractitioner(db, hash, admin.id, {
            phone: '+260971000001', email: 'mary.banda@demo.zm', photo: 'mary-banda', name: 'Mary Banda', cadre: 'nurse', regNo: 'NMCZ/RN/12345', lat: -13.6357, lng: 32.6447,
            fee: 150, home: true, slots: weekdays.map(d => [d, '08:00', '12:00']),
        });
        const joseph = await verifiedPractitioner(db, hash, admin.id, {
            phone: '+260971000002', email: 'joseph.mwale@demo.zm', photo: 'joseph-mwale', name: 'Joseph Mwale', cadre: 'midwife', regNo: 'NMCZ/RM/67890', lat: -13.6420, lng: 32.6590,
            fee: 120, home: false, slots: [...weekdays, 6].map(d => [d, '14:00', '17:00']),
        });

        // Towns used by the demo patient (a real town list grows as patients add theirs)
        await db.query(`INSERT INTO towns (district_id, name) SELECT id, 'Chipata' FROM districts WHERE name = 'Chipata' ON CONFLICT DO NOTHING`);
        const { rows: [grace] } = await db.query(
            `INSERT INTO users (phone, email, password_hash, role, status) VALUES ('+260961000001', 'grace@demo.zm', $1, 'patient', 'active') RETURNING id`, [hash]);
        const { rows: [gp] } = await db.query(
            `INSERT INTO patients (user_id, full_name, date_of_birth, sex, phone, district_id, town_id, created_by)
             SELECT $1, 'Grace Tembo', '1990-05-01', 'female', '+260961000001', d.id,
                    (SELECT id FROM towns WHERE district_id = d.id AND name = 'Chipata'), $1
             FROM districts d WHERE d.name = 'Chipata' RETURNING id`, [grace.id]);
        const { rows: [gf] } = await db.query(
            `INSERT INTO patient_files (patient_id, allergies, chronic_conditions, updated_by) VALUES ($1, 'Penicillin (rash)', 'None', $2) RETURNING id`, [gp.id, mary]);

        // A visit with Mary tomorrow: Mary asked for access, Grace approved (ongoing), Mary recorded and signed the assessment
        const { rows: [b1] } = await db.query(
            `INSERT INTO bookings (patient_id, practitioner_id, type, status, starts_at, ends_at, reason, fee, visit_latitude, visit_longitude, visit_landmarks, created_by)
             VALUES ($1, $2, 'home', 'confirmed', ($4::date + time '10:00') AT TIME ZONE 'Africa/Lusaka', ($4::date + time '10:30') AT TIME ZONE 'Africa/Lusaka',
                     'Fever and headache', 150, -13.6402, 32.6518, 'Blue gate opposite the market', $3) RETURNING id`, [gp.id, mary, grace.id, nextWeekday(1)]);
        await db.query(`INSERT INTO file_access_requests (patient_id, practitioner_id, booking_id, scope_requested, reason)
                        VALUES ($1, $2, $3, 'ongoing', 'To review your history before the home visit')`, [gp.id, mary, b1.id]);
        const { rows: [c1] } = await db.query(`INSERT INTO consents (patient_id, practitioner_id, scope, granted_by) VALUES ($1, $2, 'ongoing', $3) RETURNING id`, [gp.id, mary, grace.id]);
        await db.query(`UPDATE file_access_requests SET status = 'approved', decided_by = $1, decided_at = now(), consent_id = $2 WHERE booking_id = $3`, [grace.id, c1.id, b1.id]);
        const { rows: [enc] } = await db.query(
            `INSERT INTO encounters (patient_file_id, booking_id, practitioner_id, module_code, presenting_complaint, history_of_complaint, histories,
                                     examination, assessment_notes, plan, medications, investigations, follow_up_on,
                                     systems_review, examination_notes, patient_details, outcome)
             VALUES ($1, $2, $3, 'opd', 'Fever and headache for 2 days', 'Fever with chills, no vomiting, no cough. No recent travel.',
                     '{"allergies":"Penicillin (rash)","past_medical":"Malaria 2023","drug_history":"Paracetamol at home","family_history":"Nil of note","social_history":"Teacher, lives with husband and two children","obs_gynae":{"lmp":"2026-10-01"}}',
                     '{"general":{"status":"abnormal","findings":"Febrile, not pale"},"respiratory":{"status":"normal","findings":null},"abdomen":{"status":"normal","findings":null}}',
                     'Uncomplicated malaria, RDT positive', 'Artemether-lumefantrine; fluids; return if worse',
                     '[{"drug":"Artemether-lumefantrine","dose":"4 tablets","route":"oral","frequency":"twice daily","duration":"3 days"}]',
                     '[{"test":"Malaria RDT","reason":"Fever","status":"result_available","result":"Positive"}]', current_date + 7,
                     'CVS, RS: nil. GIT: poor appetite. GUT, MS, CNS: nil.', 'Febrile, not pale, not jaundiced. Chest clear. Abdomen soft, no splenomegaly.',
                     '{"address":"Plot 7, Kapata","chief":"Mpezeni","district":"Chipata","religion":"Christian","next_of_kin_name":"John Tembo","next_of_kin_address":"Plot 7, Kapata"}',
                     '{"admitted_to_ward":"Not admitted"}')
             RETURNING id`, [gf.id, b1.id, mary]);
        await db.query(`INSERT INTO vitals (encounter_id, recorded_by, temperature_c, pulse_bpm, systolic_mmhg, diastolic_mmhg, resp_rate, spo2_pct, weight_kg, height_cm, pain_score, glucose_mmol_l, glucose_test, malaria_rdt)
                        VALUES ($1, $2, 38.4, 98, 118, 76, 18, 98, 64, 160, 4, 5.8, 'rbs', 'positive')`, [enc.id, mary]);
        await db.query(`INSERT INTO diagnoses (encounter_id, icd10_code, icd10_title, certainty, is_primary) VALUES ($1, 'B54', 'Unspecified malaria', 'confirmed', true)`, [enc.id]);
        await db.query('UPDATE encounters SET signed_at = now() WHERE id = $1', [enc.id]);

        // Mary's e-prescription from that visit, signed (the database gives it its number)
        const { rows: [rx] } = await db.query(
            `INSERT INTO prescriptions (encounter_id, patient_id, prescriber_id) VALUES ($1, $2, $3) RETURNING id`, [enc.id, gp.id, mary]);
        await db.query(
            `INSERT INTO prescription_items (prescription_id, formulation_id, dose, frequency, duration_days, quantity, instructions)
             SELECT $1, f.id, v.dose, v.freq, v.days, v.qty, v.instr
             FROM (VALUES ('artemether_lumefantrine_tablet_20_120_mg', '4 tablets', 'BD', 3, 24, 'Take with food or milk; complete the course'),
                          ('paracetamol_tablet_500_mg', '2 tablets', 'TDS', 3, 18, 'For fever or pain')) AS v(code, dose, freq, days, qty, instr)
             JOIN medicine_formulations f ON f.code = v.code`, [rx.id]);
        const { rows: [{ rx_number: rxNumber }] } = await db.query(`UPDATE prescriptions SET status = 'signed' WHERE id = $1 RETURNING rx_number`, [rx.id]);

        // A pharmacist (HPCZ). DEMO ONLY: the HPCZ pledge is still a draft, so switch it on here
        await db.query(`UPDATE pledge_versions SET status = 'active' WHERE regulator = 'HPCZ' AND status = 'draft'`);
        await verifiedPractitioner(db, hash, admin.id, {
            phone: '+260971000004', email: 'peter.phiri@demo.zm', photo: 'joseph-mwale', name: 'Peter Phiri', cadre: 'pharmacist', regNo: 'HPCZ/PH/00412', lat: -13.6370, lng: 32.6460,
            fee: null, home: false, slots: [],
        });

        // A visit with Joseph in two days: he has asked to open Grace's file and is waiting for her answer
        const { rows: [b2] } = await db.query(
            `INSERT INTO bookings (patient_id, practitioner_id, type, status, starts_at, ends_at, reason, fee, created_by)
             VALUES ($1, $2, 'clinic', 'confirmed', ($4::date + time '14:00') AT TIME ZONE 'Africa/Lusaka', ($4::date + time '14:30') AT TIME ZONE 'Africa/Lusaka',
                     'Family planning advice', 120, $3) RETURNING id`, [gp.id, joseph, grace.id, nextWeekday(2)]);
        await db.query(`INSERT INTO file_access_requests (patient_id, practitioner_id, booking_id, scope_requested, reason)
                        VALUES ($1, $2, $3, 'single_visit', 'To check your history before discussing family planning options')`, [gp.id, joseph, b2.id]);
        await db.query(`INSERT INTO notifications (user_id, title, body, link) VALUES ($1, 'Joseph Mwale asks to open your patient file', 'To check your history before discussing family planning options', '/my-file/requests')`, [grace.id]);

        // A new applicant waiting for review, with a photo of his licence (sample image from test/fixtures)
        const { rows: [jb] } = await db.query(
            `INSERT INTO users (phone, email, password_hash, role, status) VALUES ('+260971000003', 'joseph.banda@demo.zm', $1, 'practitioner', 'active') RETURNING id`, [hash]);
        await db.query(
            `INSERT INTO practitioner_profiles (user_id, full_name, cadre_code, registration_number, latitude, longitude, practice_address, photo_pending_path, photo_updated_at)
             VALUES ($1, 'Joseph Banda', 'clinical_officer', 'CO/2018/04567', -12.5297, 27.8494, 'Nchanga, Chingola', $2, now())`, [jb.id, demoPhoto('joseph-banda')]);
        const photo = path.join('credentials', crypto.randomUUID() + '.png');
        fs.mkdirSync(path.join(config.uploadDir, 'credentials'), { recursive: true });
        fs.copyFileSync(path.join(__dirname, '..', 'test', 'fixtures', 'sample-licence-photo.png'), path.join(config.uploadDir, photo));
        const { rows: [jbLicence] } = await db.query(
            `INSERT INTO credentials (practitioner_id, type, number, issuer, issued_on, expires_on, file_path)
             VALUES ($1, 'practising_licence', 'PL-2026-118223', 'HPCZ', '2026-01-01', '2026-12-31', $2) RETURNING id`, [jb.id, photo]);

        // ---------- Staff groups and the patient registry (migration 013) ----------
        // Ruth Zulu: records / front-desk officer (no council), approved
        const { rows: [ruth] } = await db.query(
            `INSERT INTO users (phone, email, password_hash, role, status) VALUES ('+260971000005', 'ruth.zulu@demo.zm', $1, 'practitioner', 'active') RETURNING id`, [hash]);
        await db.query(
            `INSERT INTO practitioner_profiles (user_id, full_name, cadre_code, latitude, longitude, practice_address, verification_status, verified_at, verified_by, photo_path)
             VALUES ($1, 'Ruth Zulu', 'records_officer', -13.6357, 32.6447, 'Plot 12, Umodzi Road, Chipata', 'approved', now(), $2, $3)`,
            [ruth.id, admin.id, demoPhoto('mary-banda')]);
        await db.query(`INSERT INTO credentials (practitioner_id, type, number, issuer, file_path, status, reviewed_by, reviewed_at)
                        VALUES ($1, 'national_id', $2, 'Department of National Registration', 'demo/nrc.pdf', 'approved', $3, now())`, [ruth.id, encrypt('223344/11/1'), admin.id]);
        await db.query(`INSERT INTO pledge_signatures (practitioner_id, pledge_version_id, typed_name)
                        SELECT $1, id, 'Ruth Zulu' FROM pledge_versions WHERE regulator = 'STAFF' AND status = 'active' ORDER BY version DESC LIMIT 1`, [ruth.id]);
        // Walk-in patients registered at the front desk (not seen by anyone yet)
        const { rows: [chipata] } = await db.query(`SELECT id FROM districts WHERE name = 'Chipata'`);
        const { rows: [kapata] } = await db.query(
            `INSERT INTO towns (district_id, name) VALUES ($1, 'Kapata') ON CONFLICT (district_id, lower(btrim(name))) DO UPDATE SET name = towns.name RETURNING id`, [chipata.id]);
        for (const [name, dob, sex, phone] of [
            ['Chanda Mwanza', '1978-02-14', 'male', '+260966200001'], ['Bwalya Lungu', '1992-07-30', 'female', '+260966200002'],
            ['Mutale Phiri', '2019-11-05', 'male', null], ['Natasha Daka', '1965-04-21', 'female', '+260966200004'],
        ]) {
            const { rows: [pt] } = await db.query(
                `INSERT INTO patients (full_name, date_of_birth, sex, phone, district_id, town_id, created_by, registered_by_staff)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, true) RETURNING id`, [name, dob, sex, phone, chipata.id, kapata.id, ruth.id]);
            await db.query('INSERT INTO patient_files (patient_id, updated_by) VALUES ($1, $2)', [pt.id, ruth.id]);
        }
        // Grace asks for "any health worker near me": Mary Banda (Chipata) is told
        const { rows: [graceP] } = await db.query(`SELECT p.id, p.user_id FROM patients p JOIN users u ON u.id = p.user_id WHERE u.phone = '+260961000001'`);
        const { rows: [openReq] } = await db.query(
            `INSERT INTO bookings (patient_id, practitioner_id, type, starts_at, ends_at, reason, visit_latitude, visit_longitude, visit_landmarks, wanted_staff_group, created_by)
             VALUES ($1, NULL, 'home', now() + interval '1 day', now() + interval '1 day 1 hour', 'Blood pressure check at home', -13.6402, 32.6518,
                     'Blue gate opposite the market', 'clinical', $2) RETURNING id`, [graceP.id, graceP.user_id]);
        await db.query(`INSERT INTO notifications (user_id, title, body, link)
                        SELECT n.staff_id, 'Nearby home visit request', 'Blood pressure check at home · ' || n.distance_km || ' km away', $1
                        FROM staff_near(-13.6402, 32.6518, 'clinical') n`, [`/work/nearby?booking=${openReq.id}`]);

        await db.query('COMMIT');
        console.log('Reading Joseph Banda\'s licence photo ...');
        const { scanCredential } = require('../src/lib/credentialChecks');
        const check = await scanCredential(jbLicence.id);
        await require('../src/lib/documentScan').stop();
        console.log(`  scan result: ${check.outcome}`);
        console.log(`Demo data loaded. Password for every account: ${PASSWORD}
  Patient:       0961000001 (Grace Tembo)
  Practitioners: 0971000001 (Mary Banda, nurse), 0971000002 (Joseph Mwale, midwife)
  Applicant:     0971000003 (Joseph Banda, clinical officer, licence waiting for review)
  Pharmacist:    0971000004 (Peter Phiri): dispense prescription ${rxNumber} (Grace, from Mary's visit)
  Records:       0971000005 (Ruth Zulu, front desk): search the registry, register walk-ins
  Admin:         admin@demo.zm (reviews applicants)`);
    } catch (err) {
        await db.query('ROLLBACK').catch(() => {});
        console.error('Demo data failed:', err.message);
        process.exitCode = 1;
    } finally {
        db.release();
        await pool.end();
    }
})();
