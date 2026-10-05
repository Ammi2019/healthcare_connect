-- 003 Patients, consent, bookings and the clinical record.

-- ---------- Patients ----------
CREATE TABLE patients (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id            uuid UNIQUE REFERENCES users(id) ON DELETE SET NULL,  -- null when a carer manages them
    full_name          varchar(150) NOT NULL,
    date_of_birth      date,
    sex                sex NOT NULL DEFAULT 'unknown',
    phone              varchar(20),
    address_text       text,
    home_latitude      double precision,
    home_longitude     double precision,
    home_landmarks     text,             -- "blue gate opposite the market"
    next_of_kin_name   varchar(150),
    next_of_kin_phone  varchar(20),
    created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT patients_home_point CHECK (valid_point(home_latitude, home_longitude)),
    CONSTRAINT patients_dob CHECK (date_of_birth IS NULL OR date_of_birth <= current_date)
);
CREATE TRIGGER patients_updated_at BEFORE UPDATE ON patients
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- A carer (parent, guardian) can act for a patient.
CREATE TABLE patient_guardians (
    patient_id   uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    relationship varchar(60) NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (patient_id, user_id)
);

-- ---------- Patient file (one per patient) ----------
-- The standing record that carries across visits.
CREATE TABLE patient_files (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id         uuid NOT NULL UNIQUE REFERENCES patients(id) ON DELETE RESTRICT,
    allergies          text,
    chronic_conditions text,
    current_medicines  text,
    past_medical       text,
    past_surgical      text,
    obstetric_history  text,
    family_history     text,
    social_history     text,
    immunisations      text,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    updated_by         uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE TRIGGER patient_files_updated_at BEFORE UPDATE ON patient_files
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- Bookings ----------
CREATE TYPE booking_type AS ENUM ('clinic', 'home', 'tele');
CREATE TYPE booking_status AS ENUM ('requested', 'confirmed', 'in_progress', 'completed', 'cancelled', 'no_show');

CREATE TABLE bookings (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id         uuid NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    practitioner_id    uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE RESTRICT,
    facility_id        uuid REFERENCES facilities(id) ON DELETE SET NULL,
    type               booking_type NOT NULL,
    status             booking_status NOT NULL DEFAULT 'requested',
    starts_at          timestamptz NOT NULL,
    ends_at            timestamptz NOT NULL,
    reason             text,
    fee                numeric(10,2) CHECK (fee IS NULL OR fee >= 0),   -- ZMW
    -- Where a home visit happens (the patient's pin).
    visit_latitude     double precision,
    visit_longitude    double precision,
    visit_landmarks    text,
    -- Proof a visit took place. Live GPS trails are never stored.
    checkin_latitude   double precision,
    checkin_longitude  double precision,
    checkin_at         timestamptz,
    checkout_latitude  double precision,
    checkout_longitude double precision,
    checkout_at        timestamptz,
    cancelled_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    cancel_reason      text,
    created_by         uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT bookings_order CHECK (ends_at > starts_at),
    CONSTRAINT bookings_visit_point CHECK (valid_point(visit_latitude, visit_longitude)),
    CONSTRAINT bookings_checkin_point CHECK (valid_point(checkin_latitude, checkin_longitude)),
    CONSTRAINT bookings_checkout_point CHECK (valid_point(checkout_latitude, checkout_longitude)),
    CONSTRAINT bookings_home_needs_pin CHECK (type <> 'home' OR visit_latitude IS NOT NULL),
    -- A practitioner cannot hold two live bookings that overlap in time.
    CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
        practitioner_id WITH =,
        tstzrange(starts_at, ends_at) WITH &&
    ) WHERE (status IN ('requested', 'confirmed', 'in_progress'))
);
CREATE TRIGGER bookings_updated_at BEFORE UPDATE ON bookings
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX bookings_practitioner_day ON bookings (practitioner_id, starts_at);
CREATE INDEX bookings_patient ON bookings (patient_id, starts_at DESC);

-- ---------- Consent ----------
-- A patient (or carer) gives a practitioner access to their file.
-- 'single_visit' consent is tied to one booking; 'ongoing' lasts until withdrawn.
CREATE TYPE consent_scope AS ENUM ('single_visit', 'ongoing');

CREATE TABLE consents (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id      uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    practitioner_id uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE CASCADE,
    scope           consent_scope NOT NULL,
    booking_id      uuid REFERENCES bookings(id) ON DELETE CASCADE,
    granted_by      uuid NOT NULL REFERENCES users(id),
    granted_at      timestamptz NOT NULL DEFAULT now(),
    withdrawn_at    timestamptz,
    CONSTRAINT consents_single_needs_booking CHECK (scope <> 'single_visit' OR booking_id IS NOT NULL),
    CONSTRAINT consents_withdrawn_after CHECK (withdrawn_at IS NULL OR withdrawn_at >= granted_at)
);
CREATE INDEX consents_lookup ON consents (patient_id, practitioner_id) WHERE withdrawn_at IS NULL;

-- ---------- Encounters (one per visit) ----------
CREATE TABLE encounters (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_file_id      uuid NOT NULL REFERENCES patient_files(id) ON DELETE RESTRICT,
    booking_id           uuid UNIQUE REFERENCES bookings(id) ON DELETE SET NULL,
    practitioner_id      uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE RESTRICT,
    encounter_at         timestamptz NOT NULL DEFAULT now(),
    -- History
    presenting_complaint text,
    history_of_complaint text,
    systems_review       text,
    -- Examination, by system: {"general": {"status":"normal","findings":"..."}, "respiratory": {...}}
    examination          jsonb NOT NULL DEFAULT '{}',
    -- Assessment and plan
    assessment_notes     text,
    plan                 text,
    follow_up_on         date,
    template_code        varchar(40) NOT NULL DEFAULT 'general',  -- 'antenatal', 'wound_care', ...
    signed_at            timestamptz,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER encounters_updated_at BEFORE UPDATE ON encounters
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX encounters_by_file ON encounters (patient_file_id, encounter_at DESC);

CREATE TABLE vitals (
    id             bigserial PRIMARY KEY,
    encounter_id   uuid NOT NULL REFERENCES encounters(id) ON DELETE RESTRICT,
    recorded_at    timestamptz NOT NULL DEFAULT now(),
    temperature_c  numeric(4,1) CHECK (temperature_c BETWEEN 25 AND 45),
    pulse_bpm      smallint     CHECK (pulse_bpm BETWEEN 20 AND 250),
    systolic_mmhg  smallint     CHECK (systolic_mmhg BETWEEN 40 AND 300),
    diastolic_mmhg smallint     CHECK (diastolic_mmhg BETWEEN 20 AND 200),
    resp_rate      smallint     CHECK (resp_rate BETWEEN 4 AND 80),
    spo2_pct       smallint     CHECK (spo2_pct BETWEEN 50 AND 100),
    weight_kg      numeric(5,2) CHECK (weight_kg BETWEEN 0.3 AND 400),
    height_cm      numeric(5,1) CHECK (height_cm BETWEEN 20 AND 250),
    glucose_mmol_l numeric(4,1) CHECK (glucose_mmol_l BETWEEN 0.5 AND 50),
    bmi            numeric(4,1) GENERATED ALWAYS AS (
                       CASE WHEN weight_kg IS NOT NULL AND height_cm IS NOT NULL
                            THEN round(weight_kg / ((height_cm / 100) ^ 2), 1) END
                   ) STORED
);

-- ---------- Diagnoses: ICD-11 + ICD-10 + Zambia STG ----------
CREATE TYPE diagnosis_certainty AS ENUM ('working', 'differential', 'confirmed');

-- Links a diagnosis code to the matching Zambia Standard Treatment Guidelines section.
-- Filled in by the clinical team; the app shows it, never prescribes from it.
CREATE TABLE stg_links (
    id           serial PRIMARY KEY,
    icd11_code   varchar(20),
    icd10_code   varchar(10),
    stg_edition  varchar(60) NOT NULL DEFAULT 'Zambia STG 2020 (Jan 2022 version)',
    stg_section  varchar(200) NOT NULL,     -- chapter / section title
    stg_page     varchar(20),
    CONSTRAINT stg_links_code CHECK (icd11_code IS NOT NULL OR icd10_code IS NOT NULL)
);
CREATE INDEX stg_links_icd11 ON stg_links (icd11_code);
CREATE INDEX stg_links_icd10 ON stg_links (icd10_code);

CREATE TABLE diagnoses (
    id           bigserial PRIMARY KEY,
    encounter_id uuid NOT NULL REFERENCES encounters(id) ON DELETE RESTRICT,
    icd11_code   varchar(20),               -- e.g. '1F40' (from the WHO ICD API)
    icd11_title  varchar(300),
    icd10_code   varchar(10),               -- e.g. 'B54'
    icd10_title  varchar(300),
    stg_link_id  integer REFERENCES stg_links(id) ON DELETE SET NULL,
    certainty    diagnosis_certainty NOT NULL DEFAULT 'working',
    is_primary   boolean NOT NULL DEFAULT false,
    notes        text,
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT diagnoses_something_recorded CHECK (
        icd11_code IS NOT NULL OR icd10_code IS NOT NULL OR notes IS NOT NULL
    )
);
CREATE INDEX diagnoses_by_encounter ON diagnoses (encounter_id);
CREATE INDEX diagnoses_icd11 ON diagnoses (icd11_code);
CREATE INDEX diagnoses_icd10 ON diagnoses (icd10_code);
CREATE UNIQUE INDEX diagnoses_one_primary ON diagnoses (encounter_id) WHERE is_primary;

-- ---------- Attachments and amendments ----------
CREATE TABLE encounter_attachments (
    id           bigserial PRIMARY KEY,
    encounter_id uuid NOT NULL REFERENCES encounters(id) ON DELETE RESTRICT,
    file_path    varchar(500) NOT NULL,
    mime_type    varchar(100) NOT NULL,
    size_bytes   integer NOT NULL CHECK (size_bytes > 0),
    description  varchar(300),
    uploaded_by  uuid REFERENCES users(id) ON DELETE SET NULL,
    uploaded_at  timestamptz NOT NULL DEFAULT now()
);

-- A signed encounter is never changed; corrections are added here with a reason.
CREATE TABLE encounter_amendments (
    id           bigserial PRIMARY KEY,
    encounter_id uuid NOT NULL REFERENCES encounters(id) ON DELETE RESTRICT,
    author_id    uuid NOT NULL REFERENCES users(id),
    reason       text NOT NULL,
    field        varchar(60),
    new_value    text NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now()
);
