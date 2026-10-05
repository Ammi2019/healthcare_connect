-- 001 Foundation: extensions, shared types, users, notifications, audit log.

CREATE EXTENSION IF NOT EXISTS pgcrypto;      -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS citext;        -- case-insensitive email
CREATE EXTENSION IF NOT EXISTS cube;          -- needed by earthdistance
CREATE EXTENSION IF NOT EXISTS earthdistance; -- distance search (ships with Postgres, no PostGIS needed)
CREATE EXTENSION IF NOT EXISTS btree_gist;    -- stops double bookings

-- ---------- Shared types ----------
CREATE TYPE user_role AS ENUM ('patient', 'practitioner', 'facility_admin', 'verifier', 'admin');
CREATE TYPE account_status AS ENUM ('pending', 'active', 'suspended', 'deactivated');
CREATE TYPE review_status AS ENUM ('pending', 'approved', 'rejected', 'more_info', 'expired');
CREATE TYPE sex AS ENUM ('female', 'male', 'other', 'unknown');

-- Keeps updated_at current on any table that has the column.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Latitude/longitude pair check, reused by every table that stores a point.
CREATE OR REPLACE FUNCTION valid_point(lat double precision, lng double precision) RETURNS boolean AS $$
    SELECT (lat IS NULL AND lng IS NULL)
        OR (lat BETWEEN -90 AND 90 AND lng BETWEEN -180 AND 180);
$$ LANGUAGE sql IMMUTABLE;

-- ---------- Users ----------
CREATE TABLE users (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    phone              varchar(20) UNIQUE,              -- E.164, e.g. +260971234567
    email              citext UNIQUE,
    password_hash      text NOT NULL,                   -- bcrypt/argon2, never plain text
    role               user_role NOT NULL,
    status             account_status NOT NULL DEFAULT 'pending',
    two_factor_enabled boolean NOT NULL DEFAULT false,
    two_factor_secret  text,                            -- encrypted by the app before saving
    phone_verified_at  timestamptz,
    email_verified_at  timestamptz,
    last_login_at      timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT users_contact_required CHECK (phone IS NOT NULL OR email IS NOT NULL),
    CONSTRAINT users_phone_format CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$')
);
CREATE TRIGGER users_updated_at BEFORE UPDATE ON users
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- Notifications ----------
CREATE TABLE notifications (
    id         bigserial PRIMARY KEY,
    user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title      varchar(200) NOT NULL,
    body       text,
    link       varchar(500),
    read_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_unread ON notifications (user_id, created_at DESC) WHERE read_at IS NULL;

-- ---------- Audit log (append-only) ----------
-- Every sign-in, record view, export and change is written here by the app.
CREATE TABLE audit_log (
    id          bigserial PRIMARY KEY,
    actor_id    uuid REFERENCES users(id) ON DELETE SET NULL,
    action      varchar(60) NOT NULL,      -- e.g. 'login', 'patient_file.view', 'encounter.sign'
    object_type varchar(60),
    object_id   text,
    details     jsonb,
    ip          inet,
    user_agent  text,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_object ON audit_log (object_type, object_id, created_at DESC);
CREATE INDEX audit_log_actor ON audit_log (actor_id, created_at DESC);

CREATE OR REPLACE FUNCTION audit_log_is_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER audit_log_no_update BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_is_append_only();
