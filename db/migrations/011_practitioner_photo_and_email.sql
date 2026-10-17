-- 011 Health workers' profile photos, and email made mandatory for health workers.
--
-- Photo
--   photo_path          the approved photo that patients see (search, profile, bookings)
--   photo_pending_path  a new photo waiting for a verifier
--   A new photo always waits for a verifier, so nobody can swap in someone else's face after
--   approval. Approving the profile approves the photo with it; after that, each new photo is
--   approved on its own. A profile cannot be approved without a photo.
--
-- Email
--   New health-worker accounts must have an email address, and a health worker cannot remove
--   theirs. Health workers who registered before this rule are asked to add one, and cannot be
--   approved until they do.

ALTER TABLE practitioner_profiles
    ADD COLUMN photo_pending_path varchar(500),
    ADD COLUMN photo_updated_at   timestamptz;

-- ---------- Email ----------
CREATE OR REPLACE FUNCTION users_practitioner_email() RETURNS trigger AS $$
BEGIN
    IF NEW.role = 'practitioner' AND NEW.email IS NULL
       AND (TG_OP = 'INSERT' OR OLD.email IS NOT NULL OR OLD.role IS DISTINCT FROM 'practitioner') THEN
        RAISE EXCEPTION 'Health workers must have an email address' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER users_practitioner_email BEFORE INSERT OR UPDATE OF email, role ON users
    FOR EACH ROW EXECUTE FUNCTION users_practitioner_email();

-- ---------- Approval needs a photo and an email ----------
CREATE OR REPLACE FUNCTION practitioner_approval_needs_photo_and_email() RETURNS trigger AS $$
BEGIN
    IF NEW.verification_status = 'approved' AND OLD.verification_status IS DISTINCT FROM 'approved' THEN
        IF NEW.photo_path IS NULL AND NEW.photo_pending_path IS NULL THEN
            RAISE EXCEPTION 'The health worker has not added a profile photo yet' USING ERRCODE = 'check_violation';
        END IF;
        IF (SELECT email FROM users WHERE id = NEW.user_id) IS NULL THEN
            RAISE EXCEPTION 'The health worker has not added an email address yet' USING ERRCODE = 'check_violation';
        END IF;
        -- approving the profile approves the photo that came with it
        IF NEW.photo_pending_path IS NOT NULL THEN
            NEW.photo_path := NEW.photo_pending_path;
            NEW.photo_pending_path := NULL;
        END IF;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER practitioner_approval_photo_email BEFORE UPDATE OF verification_status ON practitioner_profiles
    FOR EACH ROW EXECUTE FUNCTION practitioner_approval_needs_photo_and_email();
