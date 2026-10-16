-- 008 Locations (province -> district -> town) and patient numbers.
--
-- Patient number: HC + six digits + "-" + the district's NRC code, e.g. HC000001-64 (Chingola).
--  * the six digits are ONE national count, so every number is unique on its own
--  * the suffix is the two-digit district code used on NRCs (first digit = province,
--    second = district), taken from the patient's home district
--  * a district whose NRC code is not entered yet gives "-00"; when an administrator enters
--    the code, those patients' suffix changes to it automatically (the six digits never change)
--  * otherwise a patient number can never be changed, and is never reused
--
-- NRC district codes are DATA (districts.nrc_code). Only codes confirmed from reliable sources
-- are loaded (db/seeds/003_locations.sql); the rest must be entered from the Department of
-- National Registration, Passport and Citizenship's list.

-- ---------- Locations ----------
CREATE TABLE provinces (
    id   serial PRIMARY KEY,
    name varchar(60) NOT NULL UNIQUE
);

CREATE TABLE districts (
    id          serial PRIMARY KEY,
    province_id integer NOT NULL REFERENCES provinces(id),
    name        varchar(60) NOT NULL,
    nrc_code    char(2) UNIQUE CHECK (nrc_code ~ '^[1-9][0-9]$'),
    UNIQUE (province_id, name)
);

-- Towns, villages and areas. There is no official national list, so towns are added as
-- patients and administrators name them, and offered to the next person in that district.
CREATE TABLE towns (
    id          serial PRIMARY KEY,
    district_id integer NOT NULL REFERENCES districts(id),
    name        varchar(80) NOT NULL CHECK (length(btrim(name)) >= 2),
    added_by    uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX towns_unique_name ON towns (district_id, lower(btrim(name)));

ALTER TABLE patients
    ADD COLUMN district_id integer REFERENCES districts(id),
    ADD COLUMN town_id     integer REFERENCES towns(id);

-- A town must belong to the patient's district
CREATE OR REPLACE FUNCTION patients_town_in_district() RETURNS trigger AS $$
BEGIN
    IF NEW.town_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM towns WHERE id = NEW.town_id AND district_id = NEW.district_id) THEN
        RAISE EXCEPTION 'That town is not in the chosen district' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER patients_town_check BEFORE INSERT OR UPDATE OF district_id, town_id ON patients
    FOR EACH ROW EXECUTE FUNCTION patients_town_in_district();

-- ---------- Patient numbers ----------
CREATE SEQUENCE patient_number_seq START 1;

CREATE OR REPLACE FUNCTION patient_number_for(district integer) RETURNS varchar AS $$
DECLARE
    n bigint := nextval('patient_number_seq');
    code char(2);
BEGIN
    SELECT nrc_code INTO code FROM districts WHERE id = district;
    RETURN 'HC' || CASE WHEN n < 1000000 THEN lpad(n::text, 6, '0') ELSE n::text END || '-' || coalesce(code, '00');
END;
$$ LANGUAGE plpgsql;

ALTER TABLE patients ADD COLUMN patient_number varchar(20);

-- Number the patients who already exist, oldest first (no district yet, so "-00")
DO $$
DECLARE r record;
BEGIN
    FOR r IN SELECT id, district_id FROM patients ORDER BY created_at, id LOOP
        UPDATE patients SET patient_number = patient_number_for(r.district_id) WHERE id = r.id;
    END LOOP;
END $$;

ALTER TABLE patients
    ALTER COLUMN patient_number SET NOT NULL,
    ADD CONSTRAINT patients_patient_number_key UNIQUE (patient_number),
    ADD CONSTRAINT patients_patient_number_format CHECK (patient_number ~ '^HC[0-9]{6,}-[0-9]{2}$');

-- New patients get their number from their district when they are created
CREATE OR REPLACE FUNCTION patients_assign_number() RETURNS trigger AS $$
BEGIN
    NEW.patient_number := patient_number_for(NEW.district_id);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER patients_number_assign BEFORE INSERT ON patients
    FOR EACH ROW EXECUTE FUNCTION patients_assign_number();

-- The number is permanent. The only change allowed: "-00" becomes the code of the
-- patient's own district once that code is known.
CREATE OR REPLACE FUNCTION patient_number_is_permanent() RETURNS trigger AS $$
DECLARE
    code char(2);
BEGIN
    IF NEW.patient_number IS NOT DISTINCT FROM OLD.patient_number THEN RETURN NEW; END IF;
    SELECT nrc_code INTO code FROM districts WHERE id = NEW.district_id;
    IF right(OLD.patient_number, 3) = '-00' AND code IS NOT NULL
       AND NEW.patient_number = left(OLD.patient_number, length(OLD.patient_number) - 2) || code THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'A patient number cannot be changed' USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER patients_number_permanent BEFORE UPDATE OF patient_number ON patients
    FOR EACH ROW EXECUTE FUNCTION patient_number_is_permanent();

-- When a district's NRC code is entered, fill it in on that district's "-00" numbers.
-- A code, once set, is not changed (numbers already carry it).
CREATE OR REPLACE FUNCTION districts_code_applied() RETURNS trigger AS $$
BEGIN
    IF OLD.nrc_code IS NOT NULL AND NEW.nrc_code IS DISTINCT FROM OLD.nrc_code THEN
        RAISE EXCEPTION 'The NRC code of % is already set and is used in patient numbers', OLD.name USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.nrc_code IS NULL AND NEW.nrc_code IS NOT NULL THEN
        UPDATE patients SET patient_number = left(patient_number, length(patient_number) - 2) || NEW.nrc_code
        WHERE district_id = NEW.id AND right(patient_number, 3) = '-00';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER districts_code_applied AFTER UPDATE OF nrc_code ON districts
    FOR EACH ROW EXECUTE FUNCTION districts_code_applied();
