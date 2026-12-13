-- Rule tests. Runs inside a transaction and rolls back, so it leaves no data.
--   psql "$DATABASE_URL" -f db/tests/rules_test.sql
-- Every check prints PASS; any failure stops with an error.

\set ON_ERROR_STOP 1
BEGIN;

CREATE TEMP TABLE t_ids (k text PRIMARY KEY, v uuid);

CREATE FUNCTION pg_temp.expect_error(stmt text, label text) RETURNS text AS $$
BEGIN
    EXECUTE stmt;
    RAISE EXCEPTION 'FAIL: % (statement succeeded but should have been blocked)', label;
EXCEPTION WHEN OTHERS THEN
    IF SQLERRM LIKE 'FAIL:%' THEN RAISE; END IF;
    RETURN 'PASS: ' || label || ' -> ' || SQLERRM;
END;
$$ LANGUAGE plpgsql;

CREATE FUNCTION pg_temp.expect(ok boolean, label text) RETURNS text AS $$
BEGIN
    IF NOT ok THEN RAISE EXCEPTION 'FAIL: %', label; END IF;
    RETURN 'PASS: ' || label;
END;
$$ LANGUAGE plpgsql;

-- People
WITH u AS (
    INSERT INTO users (phone, email, password_hash, role, status) VALUES
        ('+260971000001', 'nurse@rules.test', 'x', 'practitioner', 'active'),
        ('+260971000002', NULL, 'x', 'patient', 'active'),
        ('+260971000003', NULL, 'x', 'verifier', 'active'),
        ('+260971000004', 'co@rules.test', 'x', 'practitioner', 'active')
    RETURNING id, phone)
INSERT INTO t_ids SELECT CASE phone WHEN '+260971000001' THEN 'nurse' WHEN '+260971000002' THEN 'patient_user'
                                    WHEN '+260971000003' THEN 'verifier' ELSE 'co' END, id FROM u;

-- A nurse in Chipata and a clinical officer (HPCZ) next door
INSERT INTO practitioner_profiles (user_id, full_name, cadre_code, latitude, longitude, offers_home_visits)
SELECT v, 'Test Nurse', 'nurse', -13.6357, 32.6447, true FROM t_ids WHERE k = 'nurse';
INSERT INTO practitioner_profiles (user_id, full_name, cadre_code, latitude, longitude)
SELECT v, 'Test CO', 'clinical_officer', -13.6400, 32.6500 FROM t_ids WHERE k = 'co';

INSERT INTO patients (id, user_id, full_name, sex, home_latitude, home_longitude)
SELECT gen_random_uuid(), v, 'Test Patient', 'female', -13.6450, 32.6600 FROM t_ids WHERE k = 'patient_user';
INSERT INTO t_ids SELECT 'patient', id FROM patients WHERE full_name = 'Test Patient';
INSERT INTO patient_files (patient_id) SELECT v FROM t_ids WHERE k = 'patient';

SELECT pg_temp.expect(NOT practitioner_is_approved((SELECT v FROM t_ids WHERE k='nurse')),
    'new practitioner is not approved');

SELECT pg_temp.expect_error($$INSERT INTO bookings (patient_id, practitioner_id, type, starts_at, ends_at)
    SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), 'clinic',
           now() + interval '1 day', now() + interval '1 day 30 minutes'$$,
    'cannot book an unverified practitioner');

-- Verify the nurse: profile, licence, pledge, equipment
SELECT pg_temp.expect_error($$UPDATE practitioner_profiles SET verification_status = 'approved' WHERE user_id = (SELECT v FROM t_ids WHERE k='nurse')$$,
    'a profile cannot be approved without a photo');
UPDATE practitioner_profiles SET photo_pending_path = 'photos/test.jpg' WHERE user_id IN (SELECT v FROM t_ids WHERE k IN ('nurse', 'co'));
SELECT pg_temp.expect_error($$INSERT INTO users (phone, password_hash, role) VALUES ('+260971999999', 'x', 'practitioner')$$,
    'a health worker account needs an email');
UPDATE practitioner_profiles SET verification_status = 'approved', verified_at = now()
 WHERE user_id IN (SELECT v FROM t_ids WHERE k IN ('nurse', 'co'));
INSERT INTO credentials (practitioner_id, type, expires_on, file_path, status)
SELECT v, 'practising_licence', current_date + 300, 'x.pdf', 'approved' FROM t_ids WHERE k IN ('nurse', 'co');

SELECT pg_temp.expect(NOT practitioner_is_approved((SELECT v FROM t_ids WHERE k='nurse')),
    'licence alone is not enough: pledge still missing');

SELECT pg_temp.expect_error($$INSERT INTO pledge_signatures (practitioner_id, pledge_version_id, typed_name)
    SELECT (SELECT v FROM t_ids WHERE k='co'), id, 'Test CO' FROM pledge_versions WHERE regulator='HPCZ'$$,
    'cannot sign a draft pledge (HPCZ)');

INSERT INTO pledge_signatures (practitioner_id, pledge_version_id, typed_name)
SELECT (SELECT v FROM t_ids WHERE k='nurse'), id, 'Test Nurse' FROM pledge_versions WHERE regulator='NMCZ' AND status='active';

SELECT pg_temp.expect(practitioner_is_approved((SELECT v FROM t_ids WHERE k='nurse')),
    'nurse approved after licence + NMCZ pledge');
SELECT pg_temp.expect(NOT practitioner_is_approved((SELECT v FROM t_ids WHERE k='co')),
    'HPCZ clinical officer stays unapproved until the HPCZ pledge is active');
SELECT pg_temp.expect(NOT practitioner_is_bookable((SELECT v FROM t_ids WHERE k='nurse')),
    'approved but not bookable without equipment');

INSERT INTO practitioner_equipment (practitioner_id, item_id, status, expires_on)
SELECT (SELECT v FROM t_ids WHERE k='nurse'), er.item_id, 'approved', current_date + 365
FROM equipment_requirements er WHERE er.cadre_code = 'nurse' AND er.level = 'essential';

SELECT pg_temp.expect(practitioner_is_bookable((SELECT v FROM t_ids WHERE k='nurse')),
    'bookable once all essential equipment is approved');

SELECT pg_temp.expect((SELECT count(*) = 1 AND min(distance_km) BETWEEN 1 AND 3
                         FROM nearby_practitioners(-13.6450, 32.6600, 10)),
    'nearby search finds the nurse about 2 km away, and not the unapproved CO');
SELECT pg_temp.expect((SELECT count(*) = 0 FROM nearby_practitioners(-15.4167, 28.2833, 10)),
    'nearby search from Lusaka finds nobody within 10 km');

-- Booking, double booking
INSERT INTO bookings (patient_id, practitioner_id, type, starts_at, ends_at, status)
SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), 'clinic',
       now() - interval '10 minutes', now() + interval '20 minutes', 'confirmed';
INSERT INTO t_ids SELECT 'booking', id FROM bookings LIMIT 1;

SELECT pg_temp.expect_error($$INSERT INTO bookings (patient_id, practitioner_id, type, starts_at, ends_at)
    SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), 'clinic',
           now(), now() + interval '30 minutes'$$,
    'overlapping booking is blocked');

SELECT pg_temp.expect_error($$INSERT INTO bookings (patient_id, practitioner_id, type, starts_at, ends_at)
    SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), 'home',
           now() + interval '2 days', now() + interval '2 days 30 minutes'$$,
    'home visit needs a pinned location');

-- Patient file access (013): a confirmed booking with the patient opens the file
SELECT pg_temp.expect(can_access_patient_file((SELECT v FROM t_ids WHERE k='nurse'), (SELECT v FROM t_ids WHERE k='patient')),
    'a confirmed booking gives access');
SELECT pg_temp.expect(NOT can_access_patient_file((SELECT v FROM t_ids WHERE k='co'), (SELECT v FROM t_ids WHERE k='patient')),
    'no access for staff with no booking who have not seen the patient');
SELECT pg_temp.expect_error($$INSERT INTO encounters (patient_file_id, practitioner_id, presenting_complaint)
    SELECT pf.id, (SELECT v FROM t_ids WHERE k='co'), 'fever' FROM patient_files pf$$,
    'an unapproved staff member cannot start a visit');

SELECT pg_temp.expect_error($$INSERT INTO consents (patient_id, practitioner_id, scope, booking_id, granted_by)
    SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), 'single_visit',
           (SELECT v FROM t_ids WHERE k='booking'), (SELECT v FROM t_ids WHERE k='patient_user')$$,
    'no consent without a request from the practitioner');

-- The nurse asks; the patient approves (consent first, then the request records it)
INSERT INTO file_access_requests (patient_id, practitioner_id, booking_id, reason)
SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), (SELECT v FROM t_ids WHERE k='booking'),
       'Need history for fever assessment';
INSERT INTO consents (patient_id, practitioner_id, scope, booking_id, granted_by)
SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), 'single_visit',
       (SELECT v FROM t_ids WHERE k='booking'), (SELECT v FROM t_ids WHERE k='patient_user');
UPDATE file_access_requests SET status = 'approved', decided_at = now(),
       decided_by = (SELECT v FROM t_ids WHERE k='patient_user'), consent_id = (SELECT id FROM consents LIMIT 1);
SELECT pg_temp.expect_error($$UPDATE file_access_requests SET status = 'declined'$$, 'a decided request cannot be changed');

SELECT pg_temp.expect(can_access_patient_file((SELECT v FROM t_ids WHERE k='nurse'), (SELECT v FROM t_ids WHERE k='patient')),
    'access with single-visit consent during the visit');

INSERT INTO encounters (patient_file_id, booking_id, practitioner_id, presenting_complaint, examination)
SELECT pf.id, (SELECT v FROM t_ids WHERE k='booking'), (SELECT v FROM t_ids WHERE k='nurse'), 'Fever for 3 days',
       '{"general": {"status": "abnormal", "findings": "febrile"}}'
FROM patient_files pf;
INSERT INTO t_ids SELECT 'enc', id FROM encounters LIMIT 1;

INSERT INTO vitals (encounter_id, temperature_c, pulse_bpm, weight_kg, height_cm)
SELECT v, 38.6, 104, 60, 165 FROM t_ids WHERE k='enc';
SELECT pg_temp.expect((SELECT bmi = 22.0 FROM vitals LIMIT 1), 'BMI is calculated (60 kg, 165 cm = 22.0)');

SELECT pg_temp.expect_error($$INSERT INTO vitals (encounter_id, temperature_c) SELECT v, 85 FROM t_ids WHERE k='enc'$$,
    'impossible vital sign is rejected');

INSERT INTO diagnoses (encounter_id, icd11_code, icd11_title, icd10_code, icd10_title, is_primary)
SELECT v, '1F4Z', 'Malaria, unspecified', 'B54', 'Unspecified malaria', true FROM t_ids WHERE k='enc';

SELECT pg_temp.expect_error($$INSERT INTO diagnoses (encounter_id, icd10_code, is_primary) SELECT v, 'R50.9', true FROM t_ids WHERE k='enc'$$,
    'only one primary diagnosis per encounter');

-- Sign: within one day of the visit the record stays open (016), but not whose or when it is
UPDATE encounters SET signed_at = now() WHERE id = (SELECT v FROM t_ids WHERE k='enc');
UPDATE encounters SET plan = 'changed within the day' WHERE id = (SELECT v FROM t_ids WHERE k='enc');
SELECT pg_temp.expect((SELECT plan = 'changed within the day' FROM encounters WHERE id = (SELECT v FROM t_ids WHERE k='enc')),
    'a signed record can be edited within one day of the visit');
SELECT pg_temp.expect_error($$UPDATE encounters SET signed_at = NULL WHERE id = (SELECT v FROM t_ids WHERE k='enc')$$,
    'a signed record cannot be un-signed');
INSERT INTO encounter_versions (encounter_id, version, kind, form_values, saved_by)
SELECT v, 1, 'signed', '{}', (SELECT v FROM t_ids WHERE k='nurse') FROM t_ids WHERE k='enc';
SELECT pg_temp.expect_error($$UPDATE encounter_versions SET form_values = '{"x":1}'$$, 'record history cannot be changed');
SELECT pg_temp.expect_error($$DELETE FROM encounter_versions$$, 'record history cannot be deleted');
-- After the day it closes. (Only a test moves the visit back; the guard is off for one statement.)
ALTER TABLE encounters DISABLE TRIGGER encounters_guard;
UPDATE encounters SET encounter_at = now() - interval '2 days' WHERE id = (SELECT v FROM t_ids WHERE k='enc');
ALTER TABLE encounters ENABLE TRIGGER encounters_guard;

SELECT pg_temp.expect_error($$UPDATE encounters SET plan = 'changed' WHERE id = (SELECT v FROM t_ids WHERE k='enc')$$,
    'signed encounter cannot be edited after its day');
SELECT pg_temp.expect_error($$DELETE FROM encounters WHERE id = (SELECT v FROM t_ids WHERE k='enc')$$,
    'signed encounter cannot be deleted');
SELECT pg_temp.expect_error($$UPDATE diagnoses SET icd10_code = 'A00'$$,
    'diagnosis on a signed encounter cannot be edited');

INSERT INTO encounter_amendments (encounter_id, author_id, reason, field, new_value)
SELECT v, (SELECT v FROM t_ids WHERE k='nurse'), 'Typo in plan', 'plan', 'Review in 2 days' FROM t_ids WHERE k='enc';
SELECT pg_temp.expect_error($$DELETE FROM encounter_amendments$$, 'amendments are permanent');

-- Seeing the patient made them the nurse's: access stays after the consent is withdrawn (013)
SELECT pg_temp.expect((SELECT visits = 1 FROM care_relationships WHERE staff_id = (SELECT v FROM t_ids WHERE k='nurse')), 'the visit recorded the care relationship');
UPDATE consents SET withdrawn_at = now();
SELECT pg_temp.expect(can_access_patient_file((SELECT v FROM t_ids WHERE k='nurse'), (SELECT v FROM t_ids WHERE k='patient')),
    'access stays with the staff member who has seen the patient');
SELECT pg_temp.expect_error($$UPDATE consents SET withdrawn_at = NULL$$, 'a withdrawn consent cannot be switched back on');
SELECT pg_temp.expect_error($$DELETE FROM consents$$, 'consent records are never deleted');
-- The nurse asks again and the patient gives consent again (a new record)
INSERT INTO file_access_requests (patient_id, practitioner_id, booking_id, reason)
SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), (SELECT v FROM t_ids WHERE k='booking'),
       'Continuing the assessment';
INSERT INTO consents (patient_id, practitioner_id, scope, booking_id, granted_by)
SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), 'single_visit',
       (SELECT v FROM t_ids WHERE k='booking'), (SELECT v FROM t_ids WHERE k='patient_user');
SELECT pg_temp.expect_error($$INSERT INTO consents (patient_id, practitioner_id, scope, booking_id, granted_by)
    SELECT (SELECT v FROM t_ids WHERE k='patient'), (SELECT v FROM t_ids WHERE k='nurse'), 'ongoing', NULL, (SELECT v FROM t_ids WHERE k='nurse')$$,
    'only the patient or a guardian can give consent');

-- Lapsed licence removes approval
UPDATE credentials SET expires_on = current_date - 1 WHERE practitioner_id = (SELECT v FROM t_ids WHERE k='nurse');
SELECT pg_temp.expect(NOT can_access_patient_file((SELECT v FROM t_ids WHERE k='nurse'), (SELECT v FROM t_ids WHERE k='patient')),
    'access ends when the licence lapses');
SELECT pg_temp.expect(expire_lapsed_approvals() >= 1, 'expiry job marks the lapsed licence');

-- Ratings only after completion
SELECT pg_temp.expect_error($$INSERT INTO reviews (booking_id, rating) SELECT v, 5 FROM t_ids WHERE k='booking'$$,
    'cannot rate before the visit is completed');

-- Location: only last point kept, purged after the visit
INSERT INTO location_shares (booking_id, user_id, last_latitude, last_longitude, last_seen_at)
SELECT (SELECT v FROM t_ids WHERE k='booking'), (SELECT v FROM t_ids WHERE k='nurse'), -13.64, 32.65, now();
SELECT pg_temp.expect_error($$UPDATE bookings SET status = 'completed'$$, 'a visit cannot complete without check-in and check-out');
SELECT pg_temp.expect_error($$UPDATE bookings SET status = 'cancelled'$$, 'a cancellation needs a reason');
UPDATE bookings SET status = 'no_show';
SELECT pg_temp.expect(purge_finished_location_shares() = 1, 'live location is deleted after the visit');
SELECT pg_temp.expect_error($$UPDATE bookings SET status = 'confirmed'$$, 'a closed booking cannot be reopened');
SELECT pg_temp.expect_error($$DELETE FROM bookings$$, 'bookings are never deleted');

-- Audit log is append-only
INSERT INTO audit_log (action, object_type) VALUES ('test', 'none');
SELECT pg_temp.expect_error($$DELETE FROM audit_log$$, 'audit log rows cannot be deleted');
SELECT pg_temp.expect_error($$UPDATE audit_log SET action = 'x'$$, 'audit log rows cannot be edited');

SELECT 'ALL RULE TESTS PASSED' AS result;
ROLLBACK;
