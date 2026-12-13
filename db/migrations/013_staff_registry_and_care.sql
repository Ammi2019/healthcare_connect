-- 013 Staff, the patient registry and "my patients".
--
-- Owner's decisions (November 2026):
--   * STAFF are every health worker on the platform, in four groups:
--       clinical    doctors, clinical officers, nurses, midwives, physiotherapists
--       pharmacy    pharmacists, pharmacy technologists
--       laboratory  biomedical scientists, laboratory technologists
--       records     records / front-desk officers (not council-registered)
--     All of them use the assessment forms. (The account role stays 'practitioner' and the
--     profile table stays practitioner_profiles; "staff" is the word used on screen.)
--   * PATIENT REGISTRY: any approved staff member can search every registered patient by
--     name, patient number, phone or NRC, and register a new patient who walks in.
--     Search shows identity details only; the file itself follows the access rule below.
--   * ACCESS RULE: a staff member can open a patient's file when they
--       - have a confirmed or in-progress booking with the patient, or
--       - have SEEN the patient: starting a visit (an encounter) makes the patient theirs.
--     The patient's own consents (from 007) still work as before. Every opening is audited
--     and shown in the patient's access log.
--   * LOCATION: starting a visit is not tied to a distance or service area; it only has to
--     be in Zambia. A home visit can be booked anywhere in Zambia.
--   * NEARBY REQUESTS: a patient can ask "any health worker near me"; staff whose practice
--     base or last known position is within their service radius are notified and one of
--     them takes the request.

-- =====================================================================
-- 1. Staff groups and cadres without a council
-- =====================================================================
ALTER TABLE cadres
    ADD COLUMN staff_group varchar(12) NOT NULL DEFAULT 'clinical'
        CHECK (staff_group IN ('clinical', 'pharmacy', 'laboratory', 'records'));

-- Records officers are not registered with a council: regulator is empty for them.
ALTER TABLE cadres ALTER COLUMN regulator DROP NOT NULL;
ALTER TABLE cadres DROP CONSTRAINT IF EXISTS cadres_regulator_check;
ALTER TABLE cadres ADD CONSTRAINT cadres_regulator_check CHECK (regulator IS NULL OR regulator IN ('HPCZ', 'NMCZ'));

-- Staff without a council sign the platform's own confidentiality pledge ('STAFF').
ALTER TABLE pledge_versions DROP CONSTRAINT IF EXISTS pledge_versions_regulator_check;
ALTER TABLE pledge_versions ADD CONSTRAINT pledge_versions_regulator_check CHECK (regulator IN ('HPCZ', 'NMCZ', 'STAFF'));

-- No council, no practising licence to check.
CREATE OR REPLACE FUNCTION practitioner_has_current_licence(p uuid) RETURNS boolean AS $$
    SELECT EXISTS (
        SELECT 1 FROM practitioner_profiles pp JOIN cadres c ON c.code = pp.cadre_code
        WHERE pp.user_id = p AND c.regulator IS NULL
    ) OR EXISTS (
        SELECT 1 FROM credentials c
        WHERE c.practitioner_id = p
          AND c.type = 'practising_licence'
          AND c.status = 'approved'
          AND (c.expires_on IS NULL OR c.expires_on >= current_date)
    );
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION practitioner_has_current_pledge(p uuid) RETURNS boolean AS $$
    SELECT EXISTS (
        SELECT 1
        FROM practitioner_profiles pp
        JOIN cadres cd ON cd.code = pp.cadre_code
        JOIN LATERAL (
            SELECT pv.id FROM pledge_versions pv
            WHERE pv.regulator = COALESCE(cd.regulator, 'STAFF') AND pv.status = 'active'
            ORDER BY pv.version DESC LIMIT 1
        ) latest ON true
        JOIN pledge_signatures ps ON ps.practitioner_id = pp.user_id
                                 AND ps.pledge_version_id = latest.id
        WHERE pp.user_id = p
    );
$$ LANGUAGE sql STABLE;

-- =====================================================================
-- 2. Location: anywhere in Zambia
-- =====================================================================
-- Zambia's bounding box (about 8.2°S–18.1°S, 22.0°E–33.7°E). A box is a little wider than the
-- border, so a point just across a border in a neighbouring country can pass; points far
-- outside Zambia are refused. No PostGIS needed.
CREATE OR REPLACE FUNCTION in_zambia(lat double precision, lng double precision) RETURNS boolean AS $$
    SELECT lat BETWEEN -18.08 AND -8.20 AND lng BETWEEN 21.99 AND 33.71;
$$ LANGUAGE sql IMMUTABLE;

-- Where a visit was started (optional; when given it must be in Zambia).
ALTER TABLE encounters
    ADD COLUMN started_latitude  double precision,
    ADD COLUMN started_longitude double precision,
    ADD CONSTRAINT encounters_started_point CHECK (valid_point(started_latitude, started_longitude)),
    ADD CONSTRAINT encounters_started_in_zambia CHECK (started_latitude IS NULL OR in_zambia(started_latitude, started_longitude));

ALTER TABLE bookings
    ADD CONSTRAINT bookings_visit_in_zambia   CHECK (visit_latitude   IS NULL OR in_zambia(visit_latitude, visit_longitude)),
    ADD CONSTRAINT bookings_checkin_in_zambia CHECK (checkin_latitude IS NULL OR in_zambia(checkin_latitude, checkin_longitude));

-- Staff: last known position (from the app, when they look at nearby requests).
ALTER TABLE practitioner_profiles
    ADD COLUMN last_latitude   double precision,
    ADD COLUMN last_longitude  double precision,
    ADD COLUMN last_located_at timestamptz,
    ADD COLUMN notify_nearby   boolean NOT NULL DEFAULT true,
    ADD CONSTRAINT practitioner_last_point CHECK (valid_point(last_latitude, last_longitude));
CREATE INDEX practitioner_last_location ON practitioner_profiles
    USING gist (ll_to_earth(last_latitude, last_longitude))
    WHERE last_latitude IS NOT NULL;

-- =====================================================================
-- 3. The patient registry: fast search for many thousands of patients
-- =====================================================================
CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- ships with PostgreSQL; fuzzy name search

-- NRC: stored encrypted by the app (AES-256-GCM), and as a keyed hash so it can be searched
-- exactly without ever being decrypted for a search.
ALTER TABLE patients
    ADD COLUMN nrc_encrypted text,
    ADD COLUMN nrc_hash      char(64) UNIQUE,
    ADD COLUMN registered_by_staff boolean NOT NULL DEFAULT false;

CREATE INDEX patients_name_trgm  ON patients USING gin (lower(full_name) gin_trgm_ops);
CREATE INDEX patients_phone      ON patients (phone) WHERE phone IS NOT NULL;
CREATE INDEX patients_number_trgm ON patients USING gin (patient_number gin_trgm_ops);
CREATE INDEX patients_dob        ON patients (date_of_birth);

-- =====================================================================
-- 4. "My patients": seeing a patient makes them yours
-- =====================================================================
CREATE TABLE care_relationships (
    staff_id          uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE CASCADE,
    patient_id        uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    first_seen_at     timestamptz NOT NULL DEFAULT now(),
    last_seen_at      timestamptz NOT NULL DEFAULT now(),
    last_encounter_id uuid REFERENCES encounters(id) ON DELETE SET NULL,
    visits            integer NOT NULL DEFAULT 1 CHECK (visits >= 1),
    PRIMARY KEY (staff_id, patient_id)
);
CREATE INDEX care_relationships_patient ON care_relationships (patient_id);
CREATE INDEX care_relationships_recent  ON care_relationships (staff_id, last_seen_at DESC);

CREATE OR REPLACE FUNCTION encounters_record_care() RETURNS trigger AS $$
DECLARE
    pat uuid;
BEGIN
    SELECT patient_id INTO pat FROM patient_files WHERE id = NEW.patient_file_id;
    INSERT INTO care_relationships (staff_id, patient_id, first_seen_at, last_seen_at, last_encounter_id)
    VALUES (NEW.practitioner_id, pat, NEW.encounter_at, NEW.encounter_at, NEW.id)
    ON CONFLICT (staff_id, patient_id) DO UPDATE
        SET last_seen_at = GREATEST(care_relationships.last_seen_at, EXCLUDED.last_seen_at),
            last_encounter_id = EXCLUDED.last_encounter_id,
            visits = care_relationships.visits + 1;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER encounters_record_care AFTER INSERT ON encounters
    FOR EACH ROW EXECUTE FUNCTION encounters_record_care();

-- =====================================================================
-- 5. The access rule
-- =====================================================================
CREATE OR REPLACE FUNCTION can_access_patient_file(p uuid, pat uuid) RETURNS boolean AS $$
    SELECT practitioner_is_approved(p)
       AND (
            -- has seen the patient
            EXISTS (SELECT 1 FROM care_relationships cr WHERE cr.staff_id = p AND cr.patient_id = pat)
            -- has a booked session with the patient
         OR EXISTS (SELECT 1 FROM bookings b
                    WHERE b.practitioner_id = p AND b.patient_id = pat
                      AND b.status IN ('confirmed', 'in_progress'))
            -- the patient's own consent (007)
         OR EXISTS (
                SELECT 1 FROM consents c
                LEFT JOIN bookings b ON b.id = c.booking_id
                WHERE c.patient_id = pat AND c.practitioner_id = p AND c.withdrawn_at IS NULL
                  AND (c.scope = 'ongoing'
                       OR (c.scope = 'single_visit'
                           AND b.status NOT IN ('cancelled', 'no_show')
                           AND now() BETWEEN b.starts_at - interval '1 day' AND b.ends_at + interval '1 day')))
       );
$$ LANGUAGE sql STABLE;

-- Starting a visit is how a staff member first sees a patient, so any approved staff member may
-- START one (that is what makes the patient theirs). Changing a visit still needs access.
CREATE OR REPLACE FUNCTION encounters_guard() RETURNS trigger AS $$
DECLARE
    pat uuid;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.signed_at IS NOT NULL THEN
            RAISE EXCEPTION 'A signed encounter cannot be deleted' USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'UPDATE' AND OLD.signed_at IS NOT NULL THEN
        RAISE EXCEPTION 'A signed encounter cannot be changed; add an amendment instead'
            USING ERRCODE = 'check_violation';
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NOT practitioner_is_approved(NEW.practitioner_id) THEN
            RAISE EXCEPTION 'Only an approved staff member can start a visit' USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
    END IF;

    SELECT patient_id INTO pat FROM patient_files WHERE id = NEW.patient_file_id;
    IF NOT can_access_patient_file(NEW.practitioner_id, pat) THEN
        RAISE EXCEPTION 'Staff member is not approved for this patient''s file'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- =====================================================================
-- 6. Nearby requests: "any health worker near me"
-- =====================================================================
-- An open request has no staff member yet. It needs the patient's location (in Zambia).
ALTER TABLE bookings ALTER COLUMN practitioner_id DROP NOT NULL;
ALTER TABLE bookings
    ADD COLUMN wanted_staff_group varchar(12) CHECK (wanted_staff_group IN ('clinical', 'pharmacy', 'laboratory', 'records')),
    ADD COLUMN claimed_at timestamptz,
    ADD CONSTRAINT bookings_open_needs_pin CHECK (practitioner_id IS NOT NULL OR visit_latitude IS NOT NULL),
    ADD CONSTRAINT bookings_open_is_requested CHECK (practitioner_id IS NOT NULL OR status IN ('requested', 'cancelled'));
CREATE INDEX bookings_open_requests ON bookings USING gist (ll_to_earth(visit_latitude, visit_longitude))
    WHERE practitioner_id IS NULL AND status = 'requested';

-- An open request is checked when someone takes it, not when it is made.
CREATE OR REPLACE FUNCTION bookings_require_bookable() RETURNS trigger AS $$
BEGIN
    IF NEW.practitioner_id IS NOT NULL AND NOT practitioner_is_bookable(NEW.practitioner_id) THEN
        RAISE EXCEPTION 'Practitioner % is not verified, pledged and equipped, so cannot be booked',
            NEW.practitioner_id USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Same lifecycle as 006, plus: an open request can be TAKEN once (staff set from empty).
CREATE OR REPLACE FUNCTION bookings_lifecycle_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Bookings cannot be deleted; cancel instead' USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.practitioner_id IS DISTINCT FROM OLD.practitioner_id THEN
        IF OLD.practitioner_id IS NOT NULL OR OLD.status <> 'requested' THEN
            RAISE EXCEPTION 'The staff member on a booking cannot be changed; cancel and book again'
                USING ERRCODE = 'check_violation';
        END IF;
        IF NOT practitioner_is_bookable(NEW.practitioner_id) THEN
            RAISE EXCEPTION 'Only a verified, pledged and equipped staff member can take a request'
                USING ERRCODE = 'check_violation';
        END IF;
    END IF;

    IF NEW.patient_id <> OLD.patient_id OR NEW.type <> OLD.type
       OR NEW.starts_at <> OLD.starts_at OR NEW.ends_at <> OLD.ends_at THEN
        RAISE EXCEPTION 'The patient, visit type and time of a booking cannot be changed; cancel and book again'
            USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.status = OLD.status THEN
        IF OLD.status IN ('completed', 'cancelled', 'no_show') THEN
            RAISE EXCEPTION 'This booking is closed (%) and cannot be changed', OLD.status USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;

    IF NOT (   (OLD.status = 'requested'   AND NEW.status IN ('confirmed', 'cancelled'))
            OR (OLD.status = 'confirmed'   AND NEW.status IN ('in_progress', 'cancelled', 'no_show'))
            OR (OLD.status = 'in_progress' AND NEW.status = 'completed')) THEN
        RAISE EXCEPTION 'A booking cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.status = 'confirmed' AND (NEW.practitioner_id IS NULL OR NOT practitioner_is_bookable(NEW.practitioner_id)) THEN
        RAISE EXCEPTION 'The practitioner is not currently bookable (licence, pledge or equipment needs attention)'
            USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'in_progress' THEN
        IF NEW.checkin_at IS NULL THEN
            RAISE EXCEPTION 'A visit starts with a check-in' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT practitioner_is_approved(NEW.practitioner_id) THEN
            RAISE EXCEPTION 'The practitioner is no longer approved' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    IF NEW.status = 'completed' AND NEW.checkout_at IS NULL THEN
        RAISE EXCEPTION 'A visit ends with a check-out' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'cancelled' AND (NEW.cancelled_by IS NULL OR coalesce(btrim(NEW.cancel_reason), '') = '') THEN
        RAISE EXCEPTION 'A cancellation needs a reason' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Staff to tell about an open request: approved, bookable, nearby notifications on, of the wanted
-- group, and with the request inside their service radius (25 km when none is set) from their
-- practice base or their last known position (fresh within 12 hours). Uses the GiST indexes.
CREATE OR REPLACE FUNCTION staff_near(lat double precision, lng double precision, want_group varchar DEFAULT NULL)
RETURNS TABLE (staff_id uuid, distance_km numeric) AS $$
    SELECT pp.user_id,
           round((LEAST(
               CASE WHEN pp.latitude IS NOT NULL THEN earth_distance(ll_to_earth(lat, lng), ll_to_earth(pp.latitude, pp.longitude)) END,
               CASE WHEN pp.last_latitude IS NOT NULL AND pp.last_located_at > now() - interval '12 hours'
                    THEN earth_distance(ll_to_earth(lat, lng), ll_to_earth(pp.last_latitude, pp.last_longitude)) END
           ) / 1000)::numeric, 1) AS km
    FROM practitioner_profiles pp
    JOIN cadres c ON c.code = pp.cadre_code
    WHERE pp.notify_nearby
      AND (want_group IS NULL OR c.staff_group = want_group)
      AND (
            (pp.latitude IS NOT NULL
             AND earth_box(ll_to_earth(lat, lng), 100000) @> ll_to_earth(pp.latitude, pp.longitude)
             AND earth_distance(ll_to_earth(lat, lng), ll_to_earth(pp.latitude, pp.longitude))
                 <= COALESCE(pp.service_radius_km, 25) * 1000)
         OR (pp.last_latitude IS NOT NULL AND pp.last_located_at > now() - interval '12 hours'
             AND earth_box(ll_to_earth(lat, lng), 100000) @> ll_to_earth(pp.last_latitude, pp.last_longitude)
             AND earth_distance(ll_to_earth(lat, lng), ll_to_earth(pp.last_latitude, pp.last_longitude))
                 <= COALESCE(pp.service_radius_km, 25) * 1000)
      )
      AND practitioner_is_bookable(pp.user_id)
    ORDER BY 2;
$$ LANGUAGE sql STABLE;
