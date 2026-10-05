-- 004 Messaging, live location, payments, ratings and complaints.

-- ---------- Chat (always tied to a booking) ----------
CREATE TABLE messages (
    id         bigserial PRIMARY KEY,
    booking_id uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    sender_id  uuid NOT NULL REFERENCES users(id),
    body       text NOT NULL CHECK (length(body) BETWEEN 1 AND 4000),
    created_at timestamptz NOT NULL DEFAULT now(),
    read_at    timestamptz
);
CREATE INDEX messages_by_booking ON messages (booking_id, created_at);

-- ---------- Live location sharing ----------
-- One row per person per booking. Only the LAST position is kept (no trail),
-- and the app clears the row after the visit (see purge_finished_location_shares).
CREATE TABLE location_shares (
    id             bigserial PRIMARY KEY,
    booking_id     uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    user_id        uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    sharing        boolean NOT NULL DEFAULT true,
    last_latitude  double precision,
    last_longitude double precision,
    accuracy_m     real,
    last_seen_at   timestamptz,
    started_at     timestamptz NOT NULL DEFAULT now(),
    stopped_at     timestamptz,
    UNIQUE (booking_id, user_id),
    CONSTRAINT location_shares_point CHECK (valid_point(last_latitude, last_longitude))
);

-- Trusted contact + SOS for practitioners on home visits.
CREATE TABLE safety_contacts (
    id              bigserial PRIMARY KEY,
    practitioner_id uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE CASCADE,
    name            varchar(150) NOT NULL,
    phone           varchar(20) NOT NULL,
    is_facility     boolean NOT NULL DEFAULT false
);

CREATE TABLE sos_alerts (
    id              bigserial PRIMARY KEY,
    booking_id      uuid REFERENCES bookings(id) ON DELETE SET NULL,
    practitioner_id uuid NOT NULL REFERENCES practitioner_profiles(user_id),
    latitude        double precision,
    longitude       double precision,
    raised_at       timestamptz NOT NULL DEFAULT now(),
    resolved_at     timestamptz,
    CONSTRAINT sos_point CHECK (valid_point(latitude, longitude))
);

-- ---------- Payments ----------
CREATE TYPE payment_method AS ENUM ('cash', 'mobile_money', 'card');
CREATE TYPE payment_status AS ENUM ('pending', 'paid', 'failed', 'refunded');

CREATE TABLE payments (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id   uuid NOT NULL REFERENCES bookings(id) ON DELETE RESTRICT,
    amount       numeric(10,2) NOT NULL CHECK (amount > 0),
    currency     char(3) NOT NULL DEFAULT 'ZMW',
    method       payment_method NOT NULL,
    provider     varchar(40),              -- 'mtn_momo', 'airtel_money', card processor
    provider_ref varchar(100),
    status       payment_status NOT NULL DEFAULT 'pending',
    paid_at      timestamptz,
    created_at   timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_ref)
);
CREATE INDEX payments_by_booking ON payments (booking_id);

-- ---------- Ratings (only after a completed visit) ----------
CREATE TABLE reviews (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id        uuid NOT NULL UNIQUE REFERENCES bookings(id) ON DELETE CASCADE,
    rating            smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment           text,
    moderation_status varchar(10) NOT NULL DEFAULT 'pending'
                      CHECK (moderation_status IN ('pending', 'published', 'hidden')),
    created_at        timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION review_needs_completed_booking() RETURNS trigger AS $$
BEGIN
    IF (SELECT status FROM bookings WHERE id = NEW.booking_id) <> 'completed' THEN
        RAISE EXCEPTION 'A rating can only be left after a completed visit';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER reviews_completed_only BEFORE INSERT ON reviews
    FOR EACH ROW EXECUTE FUNCTION review_needs_completed_booking();

-- ---------- Complaints (go to a verifier, never public) ----------
CREATE TYPE complaint_category AS ENUM ('clinical_safety', 'equipment_missing', 'conduct', 'confidentiality', 'billing', 'other');

CREATE TABLE complaints (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    booking_id  uuid REFERENCES bookings(id) ON DELETE SET NULL,
    raised_by   uuid NOT NULL REFERENCES users(id),
    about_user  uuid REFERENCES users(id),
    category    complaint_category NOT NULL,
    details     text NOT NULL,
    status      varchar(12) NOT NULL DEFAULT 'open'
                CHECK (status IN ('open', 'investigating', 'resolved', 'dismissed')),
    assigned_to uuid REFERENCES users(id),
    resolution  text,
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TRIGGER complaints_updated_at BEFORE UPDATE ON complaints
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE INDEX complaints_open ON complaints (created_at) WHERE status IN ('open', 'investigating');
