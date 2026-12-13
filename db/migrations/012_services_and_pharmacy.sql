-- 012 The clinician's Services menu, the documents the system follows, the medicines
--     formulary, e-prescribing and dispensing.
--
-- Services menu
--   Every assessment module now belongs to a service group (General Cases, Maternity, Physio ...)
--   and lists the standards (reference documents) its fields follow. The health worker picks a
--   service when starting the assessment. The groups and modules are data
--   (db/seeds/004_services.sql), so the clinical team can change them without code changes.
--
-- Reference documents
--   Every guideline, law, classification and form the system follows, with where to get it.
--   The documents themselves are kept in docs/references/ (see docs/references/README.md).
--
-- Formulary
--   Medicines available in Zambia with their standard formulations (db/seeds/005_formulary.sql),
--   following the Zambia Essential Medicines List. Controlled medicines are marked.
--
-- Prescriptions
--   Written by the practitioner the patient has authorised, from an assessment. A prescription
--   is a draft until the prescriber signs it (with their password); signing gives it a permanent
--   number such as ZM-RX-261017-000001 and freezes it. A signed prescription can be cancelled
--   (with a reason) only while nothing has been dispensed.
--
-- Dispensing
--   Only an approved health worker whose cadre may dispense (pharmacist, pharmacy technologist)
--   can dispense. The four pharmacist checks are required; each line records the outcome,
--   quantity, batch and expiry (and the controlled-drugs register entry for controlled
--   medicines). Nobody can dispense more than was prescribed. Dispensing records are permanent,
--   numbered ZM-DS-YYMMDD-NNNNNN, and the prescription's status follows automatically.

-- =====================================================================
-- 1. Reference documents
-- =====================================================================
CREATE TABLE reference_documents (
    code        varchar(40) PRIMARY KEY,               -- e.g. 'zm_stg_2020'
    title       text NOT NULL,
    publisher   varchar(200) NOT NULL,
    year        smallint,
    edition     varchar(60),
    kind        varchar(20) NOT NULL CHECK (kind IN ('guideline', 'law', 'classification', 'tool', 'formulary', 'form')),
    url         text,                                  -- where to get it
    local_file  varchar(300),                          -- its copy under docs/references/files/, once saved
    used_for    text,                                  -- what in the system follows it
    sort_order  smallint NOT NULL DEFAULT 100
);

-- =====================================================================
-- 2. Services menu
-- =====================================================================
CREATE TABLE service_groups (
    code        varchar(40) PRIMARY KEY,
    name        varchar(80) NOT NULL,
    sort_order  smallint NOT NULL DEFAULT 100,
    active      boolean NOT NULL DEFAULT true
);

ALTER TABLE assessment_modules
    ADD COLUMN service_group varchar(40) REFERENCES service_groups(code),
    -- codes of reference_documents the module's fields follow
    ADD COLUMN standards     text[] NOT NULL DEFAULT '{}';

-- 'service' = a service from the clinician's Services menu (beside 'core' and 'programme')
ALTER TABLE assessment_modules DROP CONSTRAINT assessment_modules_category_check;
ALTER TABLE assessment_modules ADD CONSTRAINT assessment_modules_category_check
    CHECK (category IN ('core', 'programme', 'service'));

-- =====================================================================
-- 3. Who may prescribe and dispense
-- =====================================================================
ALTER TABLE cadres
    ADD COLUMN can_prescribe boolean NOT NULL DEFAULT true,
    ADD COLUMN can_dispense  boolean NOT NULL DEFAULT false;

-- =====================================================================
-- 4. Formulary
-- =====================================================================
CREATE TABLE medicines (
    id          serial PRIMARY KEY,
    code        varchar(80) NOT NULL UNIQUE,           -- e.g. 'amoxicillin'
    name        varchar(160) NOT NULL,
    category    varchar(60) NOT NULL,                  -- e.g. 'Antibacterials'
    controlled  boolean NOT NULL DEFAULT false,        -- narcotic or psychotropic: register entry needed to dispense
    on_eml      boolean NOT NULL DEFAULT true,         -- on the Zambia Essential Medicines List
    active      boolean NOT NULL DEFAULT true,
    notes       text
);

CREATE TABLE medicine_formulations (
    id          serial PRIMARY KEY,
    code        varchar(120) NOT NULL UNIQUE,          -- e.g. 'amoxicillin_cap_500mg'
    medicine_id integer NOT NULL REFERENCES medicines(id),
    dosage_form varchar(60) NOT NULL,                  -- Tablet, Capsule, Suspension, Injection ...
    strength    varchar(80) NOT NULL,                  -- '500 mg', '125 mg/5 mL'
    route       varchar(30) NOT NULL,                  -- Oral, IV / IM, Topical ...
    unit        varchar(30) NOT NULL,                  -- what the quantity counts: tablet, capsule, bottle, vial ...
    countable   boolean NOT NULL DEFAULT false,        -- true for tablets/capsules: quantity = dose x times a day x days
    active      boolean NOT NULL DEFAULT true
);
CREATE INDEX medicine_formulations_medicine ON medicine_formulations(medicine_id);

-- =====================================================================
-- 5. Prescriptions
-- =====================================================================
CREATE SEQUENCE prescription_number_seq;
CREATE SEQUENCE dispensing_number_seq;

-- Zambian local date in document numbers
CREATE OR REPLACE FUNCTION zm_number(prefix text, n bigint) RETURNS varchar AS $$
    SELECT prefix || '-' || to_char(now() AT TIME ZONE 'Africa/Lusaka', 'YYMMDD') || '-' || lpad(n::text, 6, '0');
$$ LANGUAGE sql VOLATILE;

CREATE TABLE prescriptions (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    rx_number      varchar(30) UNIQUE,                 -- given when signed
    encounter_id   uuid NOT NULL REFERENCES encounters(id) ON DELETE RESTRICT,
    patient_id     uuid NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    prescriber_id  uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    status         varchar(20) NOT NULL DEFAULT 'draft'
                   CHECK (status IN ('draft', 'signed', 'partially_dispensed', 'dispensed', 'cancelled')),
    notes          varchar(500),
    created_at     timestamptz NOT NULL DEFAULT now(),
    signed_at      timestamptz,
    cancelled_at   timestamptz,
    cancel_reason  varchar(500),
    CONSTRAINT prescriptions_signed CHECK ((status = 'draft') = (signed_at IS NULL) AND (status = 'draft') = (rx_number IS NULL)),
    CONSTRAINT prescriptions_cancel CHECK (status <> 'cancelled' OR (cancelled_at IS NOT NULL AND length(trim(cancel_reason)) >= 5))
);
CREATE UNIQUE INDEX prescriptions_one_draft ON prescriptions(encounter_id) WHERE status = 'draft';
CREATE INDEX prescriptions_patient ON prescriptions(patient_id);

CREATE TABLE prescription_items (
    id              bigserial PRIMARY KEY,
    prescription_id uuid NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
    formulation_id  integer NOT NULL REFERENCES medicine_formulations(id),
    dose            varchar(60) NOT NULL CHECK (length(trim(dose)) > 0),   -- '2 tablets', '5 mL', '1 g'
    frequency       varchar(10) NOT NULL CHECK (frequency IN ('OD', 'BD', 'TDS', 'QID', 'NOCTE', 'STAT', 'PRN', 'WEEKLY')),
    duration_days   smallint CHECK (duration_days BETWEEN 1 AND 365),
    quantity        numeric(10,2) NOT NULL CHECK (quantity > 0),          -- in the formulation's unit
    instructions    varchar(300),
    CONSTRAINT prescription_items_duration CHECK (frequency IN ('STAT', 'PRN') OR duration_days IS NOT NULL)
);
CREATE INDEX prescription_items_rx ON prescription_items(prescription_id);

CREATE OR REPLACE FUNCTION prescriptions_guard() RETURNS trigger AS $$
DECLARE
    enc record;
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status <> 'draft' THEN
            RAISE EXCEPTION 'A signed prescription cannot be deleted; cancel it instead' USING ERRCODE = 'check_violation';
        END IF;
        RETURN OLD;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.status <> 'draft' THEN
            RAISE EXCEPTION 'A prescription starts as a draft' USING ERRCODE = 'check_violation';
        END IF;
        SELECT e.practitioner_id, f.patient_id INTO enc
        FROM encounters e JOIN patient_files f ON f.id = e.patient_file_id WHERE e.id = NEW.encounter_id;
        IF enc.practitioner_id IS DISTINCT FROM NEW.prescriber_id OR enc.patient_id IS DISTINCT FROM NEW.patient_id THEN
            RAISE EXCEPTION 'Only the author of the assessment can prescribe from it, for that patient' USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM practitioner_profiles pp JOIN cadres c ON c.code = pp.cadre_code
                       WHERE pp.user_id = NEW.prescriber_id AND c.can_prescribe) THEN
            RAISE EXCEPTION 'This cadre cannot prescribe' USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF NOT can_access_patient_file(NEW.prescriber_id, NEW.patient_id) THEN
            RAISE EXCEPTION 'Practitioner is not approved for this patient''s file' USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE: who, for whom and from which assessment never change
    IF NEW.encounter_id <> OLD.encounter_id OR NEW.patient_id <> OLD.patient_id OR NEW.prescriber_id <> OLD.prescriber_id
       OR NEW.created_at <> OLD.created_at THEN
        RAISE EXCEPTION 'The prescriber, patient and assessment of a prescription cannot change' USING ERRCODE = 'check_violation';
    END IF;

    IF OLD.status = 'draft' THEN
        IF NOT can_access_patient_file(OLD.prescriber_id, OLD.patient_id) THEN
            RAISE EXCEPTION 'Practitioner is not approved for this patient''s file' USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF NEW.status = 'draft' THEN
            NEW.rx_number := NULL; NEW.signed_at := NULL;
            RETURN NEW;
        END IF;
        IF NEW.status <> 'signed' THEN
            RAISE EXCEPTION 'A draft prescription can only be signed (or deleted)' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM prescription_items WHERE prescription_id = OLD.id) THEN
            RAISE EXCEPTION 'A prescription needs at least one medicine before it is signed' USING ERRCODE = 'check_violation';
        END IF;
        -- signing: the permanent number and time are set here, never by the API
        NEW.rx_number := zm_number('ZM-RX', nextval('prescription_number_seq'));
        NEW.signed_at := now();
        NEW.cancelled_at := NULL; NEW.cancel_reason := NULL;
        RETURN NEW;
    END IF;

    -- Signed: the number, signing time and notes are permanent; only the status moves on
    IF NEW.rx_number IS DISTINCT FROM OLD.rx_number OR NEW.signed_at IS DISTINCT FROM OLD.signed_at
       OR NEW.notes IS DISTINCT FROM OLD.notes THEN
        RAISE EXCEPTION 'A signed prescription cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = OLD.status THEN
        RAISE EXCEPTION 'A signed prescription cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT ((OLD.status = 'signed' AND NEW.status IN ('partially_dispensed', 'dispensed', 'cancelled'))
         OR (OLD.status = 'partially_dispensed' AND NEW.status = 'dispensed')) THEN
        RAISE EXCEPTION 'A prescription cannot go from % to %', OLD.status, NEW.status USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'cancelled' AND EXISTS (SELECT 1 FROM dispensings WHERE prescription_id = OLD.id) THEN
        RAISE EXCEPTION 'Medicines have already been dispensed on this prescription' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status <> 'cancelled' AND (NEW.cancelled_at IS NOT NULL OR NEW.cancel_reason IS NOT NULL) THEN
        RAISE EXCEPTION 'Only a cancelled prescription has a cancellation' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Items can only be written while the prescription is a draft, by a prescriber who still has access
CREATE OR REPLACE FUNCTION prescription_items_guard() RETURNS trigger AS $$
DECLARE
    rx record;
BEGIN
    SELECT status, prescriber_id, patient_id INTO rx FROM prescriptions
    WHERE id = CASE WHEN TG_OP = 'DELETE' THEN OLD.prescription_id ELSE NEW.prescription_id END;
    IF rx.status IS NULL THEN
        RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;   -- the draft itself is being deleted (cascade)
    END IF;
    IF rx.status <> 'draft' THEN
        RAISE EXCEPTION 'A signed prescription cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.prescription_id <> OLD.prescription_id THEN
        RAISE EXCEPTION 'An item cannot move to another prescription' USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP <> 'DELETE' THEN
        IF NOT can_access_patient_file(rx.prescriber_id, rx.patient_id) THEN
            RAISE EXCEPTION 'Practitioner is not approved for this patient''s file' USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF NOT (SELECT active FROM medicine_formulations WHERE id = NEW.formulation_id) THEN
            RAISE EXCEPTION 'That formulation is no longer in the formulary' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER prescription_items_guard BEFORE INSERT OR UPDATE OR DELETE ON prescription_items
    FOR EACH ROW EXECUTE FUNCTION prescription_items_guard();

-- =====================================================================
-- 6. Dispensing
-- =====================================================================
CREATE TABLE dispensings (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    dispensing_number varchar(30) NOT NULL UNIQUE,     -- set by the database
    prescription_id   uuid NOT NULL REFERENCES prescriptions(id) ON DELETE RESTRICT,
    pharmacist_id     uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    -- the pharmacist's checks; all four must be true:
    -- { prescription_verified, identity_confirmed, allergies_checked, interactions_checked }
    checks            jsonb NOT NULL,
    counselling       text[] NOT NULL DEFAULT '{}',     -- dose_timing, duration, side_effects, storage, adherence
    notes             varchar(500),
    dispensed_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX dispensings_rx ON dispensings(prescription_id);

CREATE TABLE dispensing_items (
    id                      bigserial PRIMARY KEY,
    dispensing_id           uuid NOT NULL REFERENCES dispensings(id) ON DELETE RESTRICT,
    prescription_item_id    bigint NOT NULL REFERENCES prescription_items(id) ON DELETE RESTRICT,
    outcome                 varchar(20) NOT NULL CHECK (outcome IN ('dispensed', 'partial', 'out_of_stock', 'substituted')),
    quantity                numeric(10,2) NOT NULL CHECK (quantity >= 0),
    batch_number            varchar(60),
    expiry_date             date,
    substitute              varchar(200),              -- what was given instead (generic, strength)
    controlled_register_ref varchar(60),               -- controlled-drugs register entry
    CONSTRAINT dispensing_items_given CHECK (
        (outcome = 'out_of_stock' AND quantity = 0)
        OR (outcome <> 'out_of_stock' AND quantity > 0 AND batch_number IS NOT NULL AND length(trim(batch_number)) > 0 AND expiry_date IS NOT NULL)),
    CONSTRAINT dispensing_items_substitute CHECK (outcome <> 'substituted' OR length(trim(coalesce(substitute, ''))) > 0),
    UNIQUE (dispensing_id, prescription_item_id)
);

CREATE OR REPLACE FUNCTION dispensings_guard() RETURNS trigger AS $$
DECLARE
    st varchar;
BEGIN
    IF NOT practitioner_is_approved(NEW.pharmacist_id) OR NOT EXISTS (
        SELECT 1 FROM practitioner_profiles pp JOIN cadres c ON c.code = pp.cadre_code
        WHERE pp.user_id = NEW.pharmacist_id AND c.can_dispense) THEN
        RAISE EXCEPTION 'Only an approved pharmacist or pharmacy technologist can dispense' USING ERRCODE = 'insufficient_privilege';
    END IF;
    SELECT status INTO st FROM prescriptions WHERE id = NEW.prescription_id;
    IF st IS NULL OR st NOT IN ('signed', 'partially_dispensed') THEN
        RAISE EXCEPTION 'Only a signed prescription that is not fully dispensed or cancelled can be dispensed' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT (coalesce((NEW.checks->>'prescription_verified')::boolean, false) AND coalesce((NEW.checks->>'identity_confirmed')::boolean, false)
            AND coalesce((NEW.checks->>'allergies_checked')::boolean, false) AND coalesce((NEW.checks->>'interactions_checked')::boolean, false)) THEN
        RAISE EXCEPTION 'All four pharmacist checks are required before dispensing' USING ERRCODE = 'check_violation';
    END IF;
    NEW.dispensing_number := zm_number('ZM-DS', nextval('dispensing_number_seq'));
    NEW.dispensed_at := now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER dispensings_guard BEFORE INSERT ON dispensings
    FOR EACH ROW EXECUTE FUNCTION dispensings_guard();

CREATE OR REPLACE FUNCTION dispensing_items_guard() RETURNS trigger AS $$
DECLARE
    item record;
    already numeric;
BEGIN
    SELECT pi.quantity, pi.prescription_id, m.controlled INTO item
    FROM prescription_items pi JOIN medicine_formulations mf ON mf.id = pi.formulation_id JOIN medicines m ON m.id = mf.medicine_id
    WHERE pi.id = NEW.prescription_item_id;
    IF item.prescription_id IS DISTINCT FROM (SELECT prescription_id FROM dispensings WHERE id = NEW.dispensing_id) THEN
        RAISE EXCEPTION 'That medicine is not on this prescription' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.outcome <> 'out_of_stock' THEN
        IF NEW.expiry_date < current_date THEN
            RAISE EXCEPTION 'Expired stock cannot be dispensed' USING ERRCODE = 'check_violation';
        END IF;
        IF item.controlled AND length(trim(coalesce(NEW.controlled_register_ref, ''))) = 0 THEN
            RAISE EXCEPTION 'A controlled medicine needs its controlled-drugs register entry' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    SELECT coalesce(sum(quantity), 0) INTO already FROM dispensing_items WHERE prescription_item_id = NEW.prescription_item_id;
    IF already + NEW.quantity > item.quantity THEN
        RAISE EXCEPTION 'More than the prescribed quantity cannot be dispensed (prescribed %, already dispensed %)', item.quantity, already
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER dispensing_items_guard BEFORE INSERT ON dispensing_items
    FOR EACH ROW EXECUTE FUNCTION dispensing_items_guard();

-- The prescription's status follows what has been dispensed
CREATE OR REPLACE FUNCTION prescription_status_after_dispensing() RETURNS trigger AS $$
DECLARE
    rx uuid := (SELECT prescription_id FROM dispensings WHERE id = NEW.dispensing_id);
    all_done boolean;
BEGIN
    SELECT bool_and(given >= pi.quantity) INTO all_done
    FROM prescription_items pi
    LEFT JOIN LATERAL (SELECT coalesce(sum(di.quantity), 0) AS given FROM dispensing_items di WHERE di.prescription_item_id = pi.id) g ON true
    WHERE pi.prescription_id = rx;
    UPDATE prescriptions SET status = CASE WHEN all_done THEN 'dispensed' ELSE 'partially_dispensed' END
    WHERE id = rx AND status IS DISTINCT FROM CASE WHEN all_done THEN 'dispensed' ELSE 'partially_dispensed' END;
    RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER dispensing_items_status AFTER INSERT ON dispensing_items
    FOR EACH ROW EXECUTE FUNCTION prescription_status_after_dispensing();

-- Created after dispensings exists (the guard looks at it when cancelling)
CREATE TRIGGER prescriptions_guard BEFORE INSERT OR UPDATE OR DELETE ON prescriptions
    FOR EACH ROW EXECUTE FUNCTION prescriptions_guard();

-- Dispensing records are permanent
CREATE TRIGGER dispensings_append_only BEFORE UPDATE OR DELETE ON dispensings
    FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
CREATE TRIGGER dispensing_items_append_only BEFORE UPDATE OR DELETE ON dispensing_items
    FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
