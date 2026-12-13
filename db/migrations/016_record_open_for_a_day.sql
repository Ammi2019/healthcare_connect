-- 016 A visit record stays open for editing for one day, and every saved version is kept.
--
-- Owner's decisions (November 2026):
--   * The author can keep editing a record, signed or not, until one day after the visit was
--     started. Opening it in that time goes straight to editing.
--   * After that day the record closes: it can no longer be changed, only corrected with an
--     amendment (as before).
--   * Every signing and every saved change after signing is kept as a version, so the history of
--     the record can always be seen. Versions can never be changed or deleted.

-- How long a record stays open after the visit starts
CREATE OR REPLACE FUNCTION encounter_open_until(started timestamptz) RETURNS timestamptz AS $$
    SELECT started + interval '1 day';
$$ LANGUAGE sql IMMUTABLE;

ALTER TABLE encounters ADD COLUMN edited_at timestamptz;   -- last change after signing

-- ---------- The record and its parts ----------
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
        IF now() >= encounter_open_until(OLD.encounter_at) THEN
            RAISE EXCEPTION 'This record closed one day after the visit; add an amendment instead'
                USING ERRCODE = 'check_violation';
        END IF;
        -- Within the day the answers may change, but not whose record it is, when it was started or signed
        IF NEW.patient_file_id IS DISTINCT FROM OLD.patient_file_id OR NEW.practitioner_id IS DISTINCT FROM OLD.practitioner_id
           OR NEW.encounter_at IS DISTINCT FROM OLD.encounter_at OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
           OR NEW.booking_id IS DISTINCT FROM OLD.booking_id OR NEW.form_id IS DISTINCT FROM OLD.form_id THEN
            RAISE EXCEPTION 'The patient, author, form and times of a signed record cannot be changed'
                USING ERRCODE = 'check_violation';
        END IF;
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

CREATE OR REPLACE FUNCTION encounter_children_guard() RETURNS trigger AS $$
DECLARE
    enc uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.encounter_id ELSE NEW.encounter_id END;
    e record;
BEGIN
    SELECT en.signed_at, en.encounter_at, en.practitioner_id, f.patient_id INTO e
    FROM encounters en JOIN patient_files f ON f.id = en.patient_file_id WHERE en.id = enc;
    IF e.signed_at IS NOT NULL AND now() >= encounter_open_until(e.encounter_at) THEN
        RAISE EXCEPTION 'This record closed one day after the visit; add an amendment instead'
            USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP <> 'DELETE' AND NOT can_access_patient_file(e.practitioner_id, e.patient_id) THEN
        RAISE EXCEPTION 'Practitioner is not approved for this patient''s file'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

-- ---------- History ----------
CREATE TABLE encounter_versions (
    id            bigserial PRIMARY KEY,
    encounter_id  uuid NOT NULL REFERENCES encounters(id),
    version       int NOT NULL,
    kind          varchar(8) NOT NULL CHECK (kind IN ('signed', 'edited')),
    form_values   jsonb NOT NULL,
    saved_by      uuid NOT NULL REFERENCES users(id),
    saved_at      timestamptz NOT NULL DEFAULT now(),
    UNIQUE (encounter_id, version)
);
CREATE INDEX encounter_versions_encounter ON encounter_versions (encounter_id, version);

CREATE OR REPLACE FUNCTION encounter_versions_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'The history of a record cannot be changed or deleted' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER encounter_versions_append_only BEFORE UPDATE OR DELETE ON encounter_versions
    FOR EACH ROW EXECUTE FUNCTION encounter_versions_append_only();
