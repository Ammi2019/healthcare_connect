-- 002 Practitioners: cadres, facilities, profiles, credentials,
--     confidentiality pledge, equipment readiness, availability.

-- ---------- Cadres and their regulators ----------
CREATE TABLE cadres (
    code      varchar(40) PRIMARY KEY,           -- e.g. 'clinical_officer'
    name      varchar(100) NOT NULL,
    regulator varchar(10) NOT NULL CHECK (regulator IN ('HPCZ', 'NMCZ')),
    active    boolean NOT NULL DEFAULT true
);

-- ---------- Facilities ----------
CREATE TABLE facilities (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name           varchar(200) NOT NULL,
    licence_number varchar(60),
    phone          varchar(20),
    address        text,
    latitude       double precision,
    longitude      double precision,
    status         review_status NOT NULL DEFAULT 'pending',
    created_by     uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT facilities_point CHECK (valid_point(latitude, longitude))
);
CREATE TRIGGER facilities_updated_at BEFORE UPDATE ON facilities
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- Practitioner profiles ----------
CREATE TABLE practitioner_profiles (
    user_id               uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    full_name             varchar(150) NOT NULL,
    cadre_code            varchar(40) NOT NULL REFERENCES cadres(code),
    registration_number   varchar(60),                  -- council registration number
    specialties           text[] NOT NULL DEFAULT '{}',
    languages             text[] NOT NULL DEFAULT '{English}',
    bio                   text,
    photo_path            varchar(500),
    practice_address      text,
    latitude              double precision,
    longitude             double precision,
    service_radius_km     numeric(5,1) CHECK (service_radius_km IS NULL OR service_radius_km > 0),
    offers_clinic_visits  boolean NOT NULL DEFAULT true,
    offers_home_visits    boolean NOT NULL DEFAULT false,
    offers_teleconsult    boolean NOT NULL DEFAULT false,
    consultation_fee      numeric(10,2) CHECK (consultation_fee IS NULL OR consultation_fee >= 0), -- ZMW
    facility_id           uuid REFERENCES facilities(id) ON DELETE SET NULL,
    verification_status   review_status NOT NULL DEFAULT 'pending',
    verified_at           timestamptz,
    verified_by           uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at            timestamptz NOT NULL DEFAULT now(),
    updated_at            timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT practitioner_point CHECK (valid_point(latitude, longitude))
);
CREATE TRIGGER practitioner_profiles_updated_at BEFORE UPDATE ON practitioner_profiles
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX practitioner_cadre ON practitioner_profiles (cadre_code) WHERE verification_status = 'approved';
-- Distance search: "practitioners within 10 km of me".
CREATE INDEX practitioner_location ON practitioner_profiles
    USING gist (ll_to_earth(latitude, longitude))
    WHERE latitude IS NOT NULL;

CREATE TABLE facility_members (
    facility_id uuid NOT NULL REFERENCES facilities(id) ON DELETE CASCADE,
    user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    is_admin    boolean NOT NULL DEFAULT false,
    joined_at   timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (facility_id, user_id)
);

-- ---------- Credentials ----------
CREATE TYPE credential_type AS ENUM (
    'practising_licence', 'registration_certificate', 'qualification', 'national_id', 'indemnity_cover'
);

CREATE TABLE credentials (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    practitioner_id uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE CASCADE,
    type            credential_type NOT NULL,
    number          varchar(80),          -- encrypted by the app for national_id
    issuer          varchar(150),
    issued_on       date,
    expires_on      date,
    file_path       varchar(500) NOT NULL,
    status          review_status NOT NULL DEFAULT 'pending',
    reviewed_by     uuid REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at     timestamptz,
    review_note     text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT credentials_dates CHECK (expires_on IS NULL OR issued_on IS NULL OR expires_on > issued_on)
);
CREATE INDEX credentials_queue ON credentials (created_at) WHERE status IN ('pending', 'more_info');
CREATE INDEX credentials_expiry ON credentials (expires_on) WHERE status = 'approved';

-- ---------- Confidentiality pledge ----------
-- Each council's pledge is versioned. Only an 'active' version can be signed.
-- A practitioner must sign the newest active version for their regulator.
CREATE TABLE pledge_versions (
    id               serial PRIMARY KEY,
    regulator        varchar(10) NOT NULL CHECK (regulator IN ('HPCZ', 'NMCZ')),
    version          integer NOT NULL,
    status           varchar(10) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
    title            varchar(200) NOT NULL,
    body             text NOT NULL,
    source_reference text NOT NULL,       -- the code of ethics this wording comes from
    effective_from   date,
    created_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (regulator, version)
);

CREATE TABLE pledge_signatures (
    id                bigserial PRIMARY KEY,
    practitioner_id   uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE CASCADE,
    pledge_version_id integer NOT NULL REFERENCES pledge_versions(id),
    typed_name        varchar(150) NOT NULL,   -- the name the practitioner typed to sign
    signed_at         timestamptz NOT NULL DEFAULT now(),
    ip                inet,
    user_agent        text,
    UNIQUE (practitioner_id, pledge_version_id)
);

CREATE OR REPLACE FUNCTION pledge_must_be_active() RETURNS trigger AS $$
BEGIN
    IF (SELECT status FROM pledge_versions WHERE id = NEW.pledge_version_id) <> 'active' THEN
        RAISE EXCEPTION 'Only an active pledge version can be signed';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER pledge_signatures_active BEFORE INSERT ON pledge_signatures
    FOR EACH ROW EXECUTE FUNCTION pledge_must_be_active();

-- ---------- Equipment readiness ----------
CREATE TYPE equipment_level AS ENUM ('essential', 'recommended');

CREATE TABLE equipment_items (
    id          serial PRIMARY KEY,
    code        varchar(40) NOT NULL UNIQUE,
    name        varchar(150) NOT NULL,
    description text,
    needs_serial_or_calibration boolean NOT NULL DEFAULT false,
    active      boolean NOT NULL DEFAULT true
);

-- Which cadre needs which item, and how strictly.
CREATE TABLE equipment_requirements (
    item_id    integer NOT NULL REFERENCES equipment_items(id) ON DELETE CASCADE,
    cadre_code varchar(40) NOT NULL REFERENCES cadres(code) ON DELETE CASCADE,
    level      equipment_level NOT NULL,
    PRIMARY KEY (item_id, cadre_code)
);

CREATE TABLE practitioner_equipment (
    id               bigserial PRIMARY KEY,
    practitioner_id  uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE CASCADE,
    item_id          integer NOT NULL REFERENCES equipment_items(id),
    evidence_path    varchar(500),
    serial_number    varchar(80),
    calibration_date date,
    status           review_status NOT NULL DEFAULT 'pending',
    reviewed_by      uuid REFERENCES users(id) ON DELETE SET NULL,
    reviewed_at      timestamptz,
    expires_on       date,                -- badge renewal, e.g. 12 months after approval
    review_note      text,
    created_at       timestamptz NOT NULL DEFAULT now(),
    updated_at       timestamptz NOT NULL DEFAULT now(),
    UNIQUE (practitioner_id, item_id)
);
CREATE TRIGGER practitioner_equipment_updated_at BEFORE UPDATE ON practitioner_equipment
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- Weekly availability ----------
CREATE TABLE availability_slots (
    id              bigserial PRIMARY KEY,
    practitioner_id uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE CASCADE,
    weekday         smallint NOT NULL CHECK (weekday BETWEEN 0 AND 6),   -- 0 = Sunday
    start_time      time NOT NULL,
    end_time        time NOT NULL,
    slot_minutes    smallint NOT NULL DEFAULT 30 CHECK (slot_minutes BETWEEN 5 AND 240),
    CONSTRAINT availability_order CHECK (end_time > start_time)
);
CREATE INDEX availability_by_practitioner ON availability_slots (practitioner_id, weekday);
