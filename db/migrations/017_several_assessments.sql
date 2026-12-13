-- 017 A visit can have more than one assessment.
--
-- Owner's decision (November 2026): one booking (or walk-in visit) may hold several assessments,
-- for example a general assessment and then a maternity or physiotherapy one, or a second one later
-- the same day. Each assessment is its own record with its own date and time (encounter_at) and the
-- health care provider who made it (practitioner_id); all are shown with both.
ALTER TABLE encounters DROP CONSTRAINT IF EXISTS encounters_booking_id_key;
CREATE INDEX IF NOT EXISTS encounters_by_booking ON encounters (booking_id, encounter_at) WHERE booking_id IS NOT NULL;
