-- 005 Business rules enforced inside the database, so no app bug can skip them.
--
--  * A practitioner is APPROVED when: account active, profile verified,
--    practising licence approved and in date, and the current confidentiality
--    pledge for their council signed.
--  * A practitioner is BOOKABLE when approved AND every essential equipment item
--    for their cadre is approved and in date.
--  * Only an approved practitioner with the patient's consent can open or add to
--    a patient's file.
--  * A signed encounter can never be changed or deleted (amend instead).

-- ---------- Checks on a practitioner ----------
CREATE OR REPLACE FUNCTION practitioner_has_current_licence(p uuid) RETURNS boolean AS $$
    SELECT EXISTS (
        SELECT 1 FROM credentials c
        WHERE c.practitioner_id = p
          AND c.type = 'practising_licence'
          AND c.status = 'approved'
          AND (c.expires_on IS NULL OR c.expires_on >= current_date)
    );
$$ LANGUAGE sql STABLE;

-- The newest ACTIVE pledge for the practitioner's council must be signed.
-- If a council has no active pledge yet, nobody under it can be approved.
CREATE OR REPLACE FUNCTION practitioner_has_current_pledge(p uuid) RETURNS boolean AS $$
    SELECT EXISTS (
        SELECT 1
        FROM practitioner_profiles pp
        JOIN cadres cd ON cd.code = pp.cadre_code
        JOIN LATERAL (
            SELECT pv.id FROM pledge_versions pv
            WHERE pv.regulator = cd.regulator AND pv.status = 'active'
            ORDER BY pv.version DESC LIMIT 1
        ) latest ON true
        JOIN pledge_signatures ps ON ps.practitioner_id = pp.user_id
                                 AND ps.pledge_version_id = latest.id
        WHERE pp.user_id = p
    );
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION practitioner_equipment_ready(p uuid) RETURNS boolean AS $$
    SELECT NOT EXISTS (
        SELECT 1
        FROM practitioner_profiles pp
        JOIN equipment_requirements er ON er.cadre_code = pp.cadre_code AND er.level = 'essential'
        JOIN equipment_items ei ON ei.id = er.item_id AND ei.active
        LEFT JOIN practitioner_equipment pe
               ON pe.practitioner_id = pp.user_id AND pe.item_id = er.item_id
              AND pe.status = 'approved'
              AND (pe.expires_on IS NULL OR pe.expires_on >= current_date)
        WHERE pp.user_id = p AND pe.id IS NULL
    );
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION practitioner_is_approved(p uuid) RETURNS boolean AS $$
    SELECT EXISTS (
        SELECT 1 FROM practitioner_profiles pp
        JOIN users u ON u.id = pp.user_id
        WHERE pp.user_id = p
          AND u.status = 'active'
          AND pp.verification_status = 'approved'
    )
    AND practitioner_has_current_licence(p)
    AND practitioner_has_current_pledge(p);
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION practitioner_is_bookable(p uuid) RETURNS boolean AS $$
    SELECT practitioner_is_approved(p) AND practitioner_equipment_ready(p);
$$ LANGUAGE sql STABLE;

-- Everything a verifier or the profile page needs in one row.
CREATE OR REPLACE VIEW practitioner_readiness AS
SELECT pp.user_id                                      AS practitioner_id,
       pp.full_name,
       pp.cadre_code,
       cd.regulator,
       pp.verification_status,
       practitioner_has_current_licence(pp.user_id)    AS licence_current,
       practitioner_has_current_pledge(pp.user_id)     AS pledge_signed,
       practitioner_equipment_ready(pp.user_id)        AS equipment_ready,
       practitioner_is_approved(pp.user_id)            AS approved,
       practitioner_is_bookable(pp.user_id)            AS bookable
FROM practitioner_profiles pp
JOIN cadres cd ON cd.code = pp.cadre_code;

-- ---------- Search: bookable practitioners near a point ----------
-- Returns an APPROXIMATE position (rounded to ~1 km) so a patient never sees a
-- practitioner's exact location before booking.
CREATE OR REPLACE FUNCTION nearby_practitioners(
    lat double precision,
    lng double precision,
    radius_km double precision DEFAULT 10,
    want_cadre varchar DEFAULT NULL,
    want_home_visit boolean DEFAULT NULL
) RETURNS TABLE (
    practitioner_id   uuid,
    full_name         varchar,
    cadre_code        varchar,
    distance_km       numeric,
    approx_latitude   numeric,
    approx_longitude  numeric,
    offers_home_visits boolean,
    consultation_fee  numeric
) AS $$
    SELECT pp.user_id,
           pp.full_name,
           pp.cadre_code,
           round((earth_distance(ll_to_earth(lat, lng), ll_to_earth(pp.latitude, pp.longitude)) / 1000)::numeric, 1),
           round(pp.latitude::numeric, 2),
           round(pp.longitude::numeric, 2),
           pp.offers_home_visits,
           pp.consultation_fee
    FROM practitioner_profiles pp
    WHERE pp.latitude IS NOT NULL
      AND earth_box(ll_to_earth(lat, lng), radius_km * 1000) @> ll_to_earth(pp.latitude, pp.longitude)
      AND earth_distance(ll_to_earth(lat, lng), ll_to_earth(pp.latitude, pp.longitude)) <= radius_km * 1000
      AND (want_cadre IS NULL OR pp.cadre_code = want_cadre)
      AND (want_home_visit IS NULL OR pp.offers_home_visits = want_home_visit)
      AND practitioner_is_bookable(pp.user_id)
    ORDER BY 4;
$$ LANGUAGE sql STABLE;

-- ---------- Who may open a patient's file ----------
CREATE OR REPLACE FUNCTION can_access_patient_file(p uuid, pat uuid) RETURNS boolean AS $$
    SELECT practitioner_is_approved(p)
       AND EXISTS (
            SELECT 1 FROM consents c
            LEFT JOIN bookings b ON b.id = c.booking_id
            WHERE c.patient_id = pat
              AND c.practitioner_id = p
              AND c.withdrawn_at IS NULL
              AND (
                    c.scope = 'ongoing'
                 OR (c.scope = 'single_visit'
                     AND b.status NOT IN ('cancelled', 'no_show')
                     -- open from a day before the visit until a day after it ends
                     AND now() BETWEEN b.starts_at - interval '1 day' AND b.ends_at + interval '1 day')
              )
       );
$$ LANGUAGE sql STABLE;

-- ---------- Triggers that enforce the rules ----------
CREATE OR REPLACE FUNCTION bookings_require_bookable() RETURNS trigger AS $$
BEGIN
    IF NOT practitioner_is_bookable(NEW.practitioner_id) THEN
        RAISE EXCEPTION 'Practitioner % is not verified, pledged and equipped, so cannot be booked',
            NEW.practitioner_id USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER bookings_bookable BEFORE INSERT ON bookings
    FOR EACH ROW EXECUTE FUNCTION bookings_require_bookable();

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

    SELECT patient_id INTO pat FROM patient_files WHERE id = NEW.patient_file_id;
    IF NOT can_access_patient_file(NEW.practitioner_id, pat) THEN
        RAISE EXCEPTION 'Practitioner is not approved for this patient''s file'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER encounters_guard BEFORE INSERT OR UPDATE OR DELETE ON encounters
    FOR EACH ROW EXECUTE FUNCTION encounters_guard();

-- Vitals, diagnoses and attachments freeze when their encounter is signed.
CREATE OR REPLACE FUNCTION encounter_children_guard() RETURNS trigger AS $$
DECLARE
    enc uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.encounter_id ELSE NEW.encounter_id END;
BEGIN
    IF (SELECT signed_at FROM encounters WHERE id = enc) IS NOT NULL THEN
        RAISE EXCEPTION 'The encounter is signed; add an amendment instead'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER vitals_guard BEFORE INSERT OR UPDATE OR DELETE ON vitals
    FOR EACH ROW EXECUTE FUNCTION encounter_children_guard();
CREATE TRIGGER diagnoses_guard BEFORE INSERT OR UPDATE OR DELETE ON diagnoses
    FOR EACH ROW EXECUTE FUNCTION encounter_children_guard();
CREATE TRIGGER attachments_guard BEFORE INSERT OR UPDATE OR DELETE ON encounter_attachments
    FOR EACH ROW EXECUTE FUNCTION encounter_children_guard();

-- Amendments are permanent too.
CREATE TRIGGER amendments_append_only BEFORE UPDATE OR DELETE ON encounter_amendments
    FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();

-- ---------- Housekeeping jobs (the app runs these on a schedule) ----------
-- Marks licences and equipment past their date as expired. Returns rows changed.
CREATE OR REPLACE FUNCTION expire_lapsed_approvals() RETURNS integer AS $$
DECLARE
    n1 integer; n2 integer;
BEGIN
    UPDATE credentials SET status = 'expired'
     WHERE status = 'approved' AND expires_on < current_date;
    GET DIAGNOSTICS n1 = ROW_COUNT;
    UPDATE practitioner_equipment SET status = 'expired'
     WHERE status = 'approved' AND expires_on < current_date;
    GET DIAGNOSTICS n2 = ROW_COUNT;
    RETURN n1 + n2;
END;
$$ LANGUAGE plpgsql;

-- Deletes live-location rows once a visit is over. Returns rows deleted.
CREATE OR REPLACE FUNCTION purge_finished_location_shares() RETURNS integer AS $$
DECLARE
    n integer;
BEGIN
    DELETE FROM location_shares ls
     USING bookings b
     WHERE b.id = ls.booking_id
       AND (b.status IN ('completed', 'cancelled', 'no_show') OR b.ends_at < now() - interval '2 hours');
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END;
$$ LANGUAGE plpgsql;
