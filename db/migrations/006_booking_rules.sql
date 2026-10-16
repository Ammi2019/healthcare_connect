-- 006 Booking and consent rules, enforced inside the database.
--
-- Booking lifecycle (any other move is refused):
--
--     requested ──► confirmed ──► in_progress ──► completed
--         │             │  │
--         ▼             ▼  ▼
--     cancelled     cancelled  no_show
--
--   * confirmed   needs the practitioner to still be bookable
--   * in_progress needs a check-in time, and the practitioner still approved
--   * completed   needs a check-out time
--   * cancelled   needs a reason and who cancelled
--   * completed, cancelled and no_show are final
--   * who, when and what kind of visit can never change (cancel and book again)
--   * bookings are never deleted (they are part of the clinical and payment history)
--
-- Consent:
--   * only the patient (their own account) or a registered guardian can give it
--   * only to an approved practitioner
--   * a single-visit consent must point at a booking between the same two people
--   * the only change allowed is withdrawing it, once; records are never deleted
--
-- Free slots: practitioner_free_slots(practitioner, day) turns weekly availability
-- (Zambian local time) into bookable times, minus live bookings and past times.

-- ---------- Booking lifecycle ----------
CREATE OR REPLACE FUNCTION bookings_lifecycle_guard() RETURNS trigger AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Bookings cannot be deleted; cancel instead' USING ERRCODE = 'check_violation';
    END IF;

    IF NEW.patient_id <> OLD.patient_id OR NEW.practitioner_id <> OLD.practitioner_id
       OR NEW.type <> OLD.type OR NEW.starts_at <> OLD.starts_at OR NEW.ends_at <> OLD.ends_at THEN
        RAISE EXCEPTION 'The patient, practitioner, visit type and time of a booking cannot be changed; cancel and book again'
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

    IF NEW.status = 'confirmed' AND NOT practitioner_is_bookable(NEW.practitioner_id) THEN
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

CREATE TRIGGER bookings_lifecycle BEFORE UPDATE OR DELETE ON bookings
    FOR EACH ROW EXECUTE FUNCTION bookings_lifecycle_guard();

-- ---------- Consent ----------
CREATE OR REPLACE FUNCTION consents_guard() RETURNS trigger AS $$
DECLARE
    b record;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Consent records are kept as history; withdraw the consent instead' USING ERRCODE = 'check_violation';
    END IF;

    IF TG_OP = 'UPDATE' THEN
        IF OLD.withdrawn_at IS NOT NULL THEN
            RAISE EXCEPTION 'This consent was already withdrawn; give a new consent instead' USING ERRCODE = 'check_violation';
        END IF;
        IF (NEW.patient_id, NEW.practitioner_id, NEW.scope, NEW.booking_id, NEW.granted_by, NEW.granted_at)
           IS DISTINCT FROM (OLD.patient_id, OLD.practitioner_id, OLD.scope, OLD.booking_id, OLD.granted_by, OLD.granted_at) THEN
            RAISE EXCEPTION 'A consent can only be withdrawn, not changed' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;

    -- INSERT
    IF NOT EXISTS (SELECT 1 FROM patients WHERE id = NEW.patient_id AND user_id = NEW.granted_by)
       AND NOT EXISTS (SELECT 1 FROM patient_guardians WHERE patient_id = NEW.patient_id AND user_id = NEW.granted_by) THEN
        RAISE EXCEPTION 'Only the patient or their guardian can give consent' USING ERRCODE = 'insufficient_privilege';
    END IF;
    IF NOT practitioner_is_approved(NEW.practitioner_id) THEN
        RAISE EXCEPTION 'Consent can only be given to an approved practitioner' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.booking_id IS NOT NULL THEN
        SELECT patient_id, practitioner_id, status INTO b FROM bookings WHERE id = NEW.booking_id;
        IF b.patient_id IS DISTINCT FROM NEW.patient_id OR b.practitioner_id IS DISTINCT FROM NEW.practitioner_id THEN
            RAISE EXCEPTION 'That booking is not between this patient and this practitioner' USING ERRCODE = 'check_violation';
        END IF;
        IF b.status IN ('completed', 'cancelled', 'no_show') THEN
            RAISE EXCEPTION 'That booking is closed' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER consents_guard BEFORE INSERT OR UPDATE OR DELETE ON consents
    FOR EACH ROW EXECUTE FUNCTION consents_guard();

-- At most one live ongoing consent per patient and practitioner,
-- and one live single-visit consent per booking.
CREATE UNIQUE INDEX consents_one_ongoing ON consents (patient_id, practitioner_id)
    WHERE withdrawn_at IS NULL AND scope = 'ongoing';
CREATE UNIQUE INDEX consents_one_per_booking ON consents (booking_id)
    WHERE withdrawn_at IS NULL AND scope = 'single_visit';

-- ---------- Free slots ----------
-- Weekly availability is stored in local time (Zambia, UTC+2, no daylight saving).
-- Returns each free slot on the given day as real timestamps, skipping slots that
-- have already started or overlap a live booking.
CREATE OR REPLACE FUNCTION practitioner_free_slots(p uuid, day date)
RETURNS TABLE (starts_at timestamptz, ends_at timestamptz) AS $$
    SELECT s.t, s.t + make_interval(mins => a.slot_minutes)
    FROM availability_slots a
    CROSS JOIN LATERAL generate_series(
        (day + a.start_time) AT TIME ZONE 'Africa/Lusaka',
        (day + a.end_time - make_interval(mins => a.slot_minutes)) AT TIME ZONE 'Africa/Lusaka',
        make_interval(mins => a.slot_minutes)
    ) AS s(t)
    WHERE a.practitioner_id = p
      AND a.weekday = extract(dow FROM day)
      AND s.t > now()
      AND NOT EXISTS (
            SELECT 1 FROM bookings b
            WHERE b.practitioner_id = p
              AND b.status IN ('requested', 'confirmed', 'in_progress')
              AND tstzrange(b.starts_at, b.ends_at) && tstzrange(s.t, s.t + make_interval(mins => a.slot_minutes))
      )
    ORDER BY 1;
$$ LANGUAGE sql STABLE;
