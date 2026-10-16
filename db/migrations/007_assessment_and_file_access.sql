-- 007 Standard assessment (modelled on SmartCare Pro) with WHO ETAT triage,
--     patient-held files, access by request, and administrator access and sharing.
--
-- Who can see a patient's file:
--   * the PATIENT (or their guardian) always: it is their file, they can view and export it
--   * a PRACTITIONER only after asking: the attending practitioner sends a request from an
--     open booking, the patient approves it (for that visit, or ongoing) or declines it.
--     A consent can ONLY be created by approving such a request.
--   * an ADMINISTRATOR can view any file and share it with anyone (owner's decision).
--     Every view and share is written to the append-only audit log and the patient is told.
--   * an outside RECIPIENT only through a share link (expiry date and view limit),
--     created by the patient or by an administrator
--
-- Triage uses the WHO Emergency Triage Assessment and Treatment (ETAT) signs, a tool
-- designed for CHILDREN. The category is calculated here from the recorded signs, so it
-- cannot be typed in by hand. Adult triage is not configured (see etat_max_age_years).
-- CLINICAL REVIEW: the sign list and age limit are drafts for the clinical review panel.

-- =====================================================================
-- 1. Consent only by approving a practitioner's request
-- =====================================================================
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
    -- NEW in 007: consent only comes from the patient approving the practitioner's request
    IF NOT EXISTS (
        SELECT 1 FROM file_access_requests r
        WHERE r.patient_id = NEW.patient_id AND r.practitioner_id = NEW.practitioner_id AND r.status = 'pending'
    ) THEN
        RAISE EXCEPTION 'The practitioner must first request access, and the patient approves the request'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- =====================================================================
-- 2. Practitioner asks, patient decides
-- =====================================================================
CREATE TYPE access_request_status AS ENUM ('pending', 'approved', 'declined', 'cancelled');

CREATE TABLE file_access_requests (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id      uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
    practitioner_id uuid NOT NULL REFERENCES practitioner_profiles(user_id) ON DELETE CASCADE,
    booking_id      uuid NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
    scope_requested consent_scope NOT NULL DEFAULT 'single_visit',
    reason          text NOT NULL CHECK (length(btrim(reason)) >= 5),
    status          access_request_status NOT NULL DEFAULT 'pending',
    decided_by      uuid REFERENCES users(id),
    decided_at      timestamptz,
    consent_id      uuid REFERENCES consents(id),
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX file_access_requests_one_pending ON file_access_requests (booking_id) WHERE status = 'pending';
CREATE INDEX file_access_requests_by_patient ON file_access_requests (patient_id, created_at DESC);

CREATE OR REPLACE FUNCTION file_access_requests_guard() RETURNS trigger AS $$
DECLARE
    b record;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Access requests are kept as history' USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'INSERT' THEN
        SELECT patient_id, practitioner_id, status INTO b FROM bookings WHERE id = NEW.booking_id;
        IF b.patient_id IS DISTINCT FROM NEW.patient_id OR b.practitioner_id IS DISTINCT FROM NEW.practitioner_id THEN
            RAISE EXCEPTION 'That booking is not between this patient and this practitioner' USING ERRCODE = 'check_violation';
        END IF;
        IF b.status NOT IN ('requested', 'confirmed', 'in_progress') THEN
            RAISE EXCEPTION 'You can only ask for access while attending the patient (open booking)' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT practitioner_is_approved(NEW.practitioner_id) THEN
            RAISE EXCEPTION 'Only an approved practitioner can ask for access' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    -- UPDATE: a pending request is decided once; nothing else changes
    IF OLD.status <> 'pending' THEN
        RAISE EXCEPTION 'This request was already %', OLD.status USING ERRCODE = 'check_violation';
    END IF;
    IF (NEW.patient_id, NEW.practitioner_id, NEW.booking_id, NEW.scope_requested, NEW.reason, NEW.created_at)
       IS DISTINCT FROM (OLD.patient_id, OLD.practitioner_id, OLD.booking_id, OLD.scope_requested, OLD.reason, OLD.created_at) THEN
        RAISE EXCEPTION 'Only the decision on a request can be recorded' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.status = 'approved' AND NEW.consent_id IS NULL THEN
        RAISE EXCEPTION 'An approved request must point at the consent it created' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER file_access_requests_guard BEFORE INSERT OR UPDATE OR DELETE ON file_access_requests
    FOR EACH ROW EXECUTE FUNCTION file_access_requests_guard();

-- =====================================================================
-- 3. WHO ETAT triage (children)
-- =====================================================================
-- CLINICAL REVIEW: age limit for ETAT on this platform.
CREATE OR REPLACE FUNCTION etat_max_age_years() RETURNS integer AS $$ SELECT 15 $$ LANGUAGE sql IMMUTABLE;

CREATE TYPE etat_category AS ENUM ('emergency', 'priority', 'non_urgent');

CREATE TABLE triage_assessments (
    id                       bigserial PRIMARY KEY,
    encounter_id             uuid NOT NULL UNIQUE REFERENCES encounters(id) ON DELETE RESTRICT,
    scale                    varchar(20) NOT NULL DEFAULT 'WHO_ETAT',
    -- EMERGENCY signs (A, B, C, D)
    obstructed_or_absent_breathing boolean NOT NULL DEFAULT false,
    severe_respiratory_distress    boolean NOT NULL DEFAULT false,
    central_cyanosis               boolean NOT NULL DEFAULT false,
    cold_hands                     boolean NOT NULL DEFAULT false,   -- shock = cold hands
    capillary_refill_over_3s       boolean NOT NULL DEFAULT false,   --   + capillary refill > 3 s
    weak_fast_pulse                boolean NOT NULL DEFAULT false,   --   + weak and fast pulse
    avpu                           char(1) NOT NULL DEFAULT 'A' CHECK (avpu IN ('A', 'V', 'P', 'U')),  -- P or U = coma
    convulsing_now                 boolean NOT NULL DEFAULT false,
    diarrhoea                      boolean NOT NULL DEFAULT false,   -- severe dehydration = diarrhoea
    lethargic_or_unconscious       boolean NOT NULL DEFAULT false,   --   + any two of these three
    sunken_eyes                    boolean NOT NULL DEFAULT false,
    very_slow_skin_pinch           boolean NOT NULL DEFAULT false,   --   (skin goes back in > 2 s)
    -- PRIORITY signs ("3TPR MOB"); "tiny baby" (< 2 months) is worked out from the date of birth
    very_hot                       boolean NOT NULL DEFAULT false,
    trauma_or_urgent_surgical      boolean NOT NULL DEFAULT false,
    severe_pallor                  boolean NOT NULL DEFAULT false,
    poisoning                      boolean NOT NULL DEFAULT false,
    severe_pain                    boolean NOT NULL DEFAULT false,
    respiratory_distress           boolean NOT NULL DEFAULT false,
    restless_irritable_or_lethargic boolean NOT NULL DEFAULT false,
    urgent_referral                boolean NOT NULL DEFAULT false,
    visible_severe_wasting         boolean NOT NULL DEFAULT false,
    oedema_both_feet               boolean NOT NULL DEFAULT false,
    major_burns                    boolean NOT NULL DEFAULT false,
    -- Calculated by the trigger below; never typed in
    category                 etat_category NOT NULL,
    emergency_signs          text[] NOT NULL DEFAULT '{}',
    priority_signs           text[] NOT NULL DEFAULT '{}',
    notes                    text,
    recorded_by              uuid REFERENCES users(id),
    recorded_at              timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION triage_calculate() RETURNS trigger AS $$
DECLARE
    dob date;
    seen_at timestamptz;
    em text[] := '{}';
    pr text[] := '{}';
BEGIN
    SELECT p.date_of_birth, e.encounter_at INTO dob, seen_at
    FROM encounters e JOIN patient_files f ON f.id = e.patient_file_id JOIN patients p ON p.id = f.patient_id
    WHERE e.id = NEW.encounter_id;

    IF dob IS NOT NULL AND dob <= (seen_at::date - make_interval(years => etat_max_age_years())) THEN
        RAISE EXCEPTION 'WHO ETAT is a triage tool for children under %; no adult triage scale is configured yet', etat_max_age_years()
            USING ERRCODE = 'check_violation';
    END IF;

    -- Emergency signs
    IF NEW.obstructed_or_absent_breathing THEN em := array_append(em, 'Obstructed or absent breathing'::text); END IF;
    IF NEW.severe_respiratory_distress   THEN em := array_append(em, 'Severe respiratory distress'::text); END IF;
    IF NEW.central_cyanosis              THEN em := array_append(em, 'Central cyanosis'::text); END IF;
    IF NEW.cold_hands AND NEW.capillary_refill_over_3s AND NEW.weak_fast_pulse THEN
        em := array_append(em, 'Shock (cold hands, capillary refill > 3 s, weak fast pulse)'::text);
    END IF;
    IF NEW.avpu IN ('P', 'U')            THEN em := array_append(em, ('Coma (AVPU ' || NEW.avpu || ')')::text); END IF;
    IF NEW.convulsing_now                THEN em := array_append(em, 'Convulsing'::text); END IF;
    IF NEW.diarrhoea AND (NEW.lethargic_or_unconscious::int + NEW.sunken_eyes::int + NEW.very_slow_skin_pinch::int) >= 2 THEN
        em := array_append(em, 'Severe dehydration (diarrhoea with two or more signs)'::text);
    END IF;

    -- Priority signs
    IF dob IS NOT NULL AND dob > (seen_at::date - interval '2 months') THEN pr := array_append(pr, 'Tiny baby (under 2 months)'::text); END IF;
    IF NEW.very_hot                      THEN pr := array_append(pr, 'Very hot'::text); END IF;
    IF NEW.trauma_or_urgent_surgical     THEN pr := array_append(pr, 'Trauma or urgent surgical condition'::text); END IF;
    IF NEW.severe_pallor                 THEN pr := array_append(pr, 'Severe pallor'::text); END IF;
    IF NEW.poisoning                     THEN pr := array_append(pr, 'Poisoning'::text); END IF;
    IF NEW.severe_pain                   THEN pr := array_append(pr, 'Severe pain'::text); END IF;
    IF NEW.respiratory_distress          THEN pr := array_append(pr, 'Respiratory distress'::text); END IF;
    IF NEW.restless_irritable_or_lethargic THEN pr := array_append(pr, 'Restless, continuously irritable or lethargic'::text); END IF;
    IF NEW.avpu = 'V'                    THEN pr := array_append(pr, 'Lethargic (responds to voice only)'::text); END IF;
    IF NEW.urgent_referral               THEN pr := array_append(pr, 'Urgent referral'::text); END IF;
    IF NEW.visible_severe_wasting        THEN pr := array_append(pr, 'Visible severe wasting'::text); END IF;
    IF NEW.oedema_both_feet              THEN pr := array_append(pr, 'Oedema of both feet'::text); END IF;
    IF NEW.major_burns                   THEN pr := array_append(pr, 'Major burns'::text); END IF;

    NEW.emergency_signs := em;
    NEW.priority_signs := pr;
    NEW.category := CASE WHEN cardinality(em) > 0 THEN 'emergency'
                         WHEN cardinality(pr) > 0 THEN 'priority'
                         ELSE 'non_urgent' END;
    NEW.recorded_at := now();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Order matters: freeze/access check first, then calculate.
CREATE OR REPLACE FUNCTION encounter_children_guard() RETURNS trigger AS $$
DECLARE
    enc uuid := CASE WHEN TG_OP = 'DELETE' THEN OLD.encounter_id ELSE NEW.encounter_id END;
    e record;
BEGIN
    SELECT en.signed_at, en.practitioner_id, f.patient_id INTO e
    FROM encounters en JOIN patient_files f ON f.id = en.patient_file_id WHERE en.id = enc;
    IF e.signed_at IS NOT NULL THEN
        RAISE EXCEPTION 'The encounter is signed; add an amendment instead'
            USING ERRCODE = 'check_violation';
    END IF;
    -- NEW in 007: the author must still have access to the patient's file
    IF TG_OP <> 'DELETE' AND NOT can_access_patient_file(e.practitioner_id, e.patient_id) THEN
        RAISE EXCEPTION 'Practitioner is not approved for this patient''s file'
            USING ERRCODE = 'insufficient_privilege';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER a_triage_guard BEFORE INSERT OR UPDATE OR DELETE ON triage_assessments
    FOR EACH ROW EXECUTE FUNCTION encounter_children_guard();
CREATE TRIGGER b_triage_calculate BEFORE INSERT OR UPDATE ON triage_assessments
    FOR EACH ROW EXECUTE FUNCTION triage_calculate();

-- =====================================================================
-- 4. Administrators: unrestricted view, always audited
-- =====================================================================
-- Owner's decision: an active administrator can open any patient file without a reason.
-- The API writes an audit entry for every view and notifies the patient.
CREATE OR REPLACE FUNCTION is_active_admin(u uuid) RETURNS boolean AS $$
    SELECT EXISTS (SELECT 1 FROM users WHERE id = u AND role = 'admin' AND status = 'active');
$$ LANGUAGE sql STABLE;

-- =====================================================================
-- 5. Share links for people outside the platform
-- =====================================================================
CREATE TYPE share_basis AS ENUM (
    'patient_request',             -- the patient (or guardian) chose to share
    'referral_continuity_of_care', -- a hospital or clinic taking over care
    'court_order',
    'public_health_reporting',     -- notifiable disease reporting
    'regulator_investigation',     -- NMCZ, HPCZ or the Data Protection Commissioner
    'administrative'               -- any other reason an administrator records
);

CREATE TABLE file_shares (
    id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    patient_id             uuid NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
    created_by             uuid NOT NULL REFERENCES users(id),
    lawful_basis           share_basis NOT NULL,
    note                   text,
    recipient_name         varchar(150) NOT NULL,
    recipient_organisation varchar(150),
    recipient_contact      varchar(254) NOT NULL,       -- email or phone the link was sent to
    token_hash             char(64) NOT NULL UNIQUE,    -- SHA-256 of the link token; the token itself is never stored
    created_at             timestamptz NOT NULL DEFAULT now(),
    expires_at             timestamptz NOT NULL,
    max_views              smallint NOT NULL DEFAULT 3 CHECK (max_views BETWEEN 1 AND 50),
    view_count             smallint NOT NULL DEFAULT 0,
    last_viewed_at         timestamptz,
    revoked_at             timestamptz,
    revoked_by             uuid REFERENCES users(id),
    -- A link is a bearer key: anyone holding it can read the file, so it always expires.
    CONSTRAINT file_shares_expiry CHECK (expires_at > created_at AND expires_at <= created_at + interval '90 days'),
    CONSTRAINT file_shares_views CHECK (view_count BETWEEN 0 AND max_views)
);
CREATE INDEX file_shares_by_patient ON file_shares (patient_id, created_at DESC);

CREATE OR REPLACE FUNCTION file_shares_guard() RETURNS trigger AS $$
DECLARE
    is_patient_side boolean;
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'Share records are permanent; revoke the share instead' USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'INSERT' THEN
        is_patient_side := EXISTS (SELECT 1 FROM patients WHERE id = NEW.patient_id AND user_id = NEW.created_by)
                        OR EXISTS (SELECT 1 FROM patient_guardians WHERE patient_id = NEW.patient_id AND user_id = NEW.created_by);
        IF NOT is_patient_side AND NOT is_active_admin(NEW.created_by) THEN
            RAISE EXCEPTION 'Only the patient, their guardian or an administrator can share a file'
                USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF is_patient_side AND NEW.lawful_basis NOT IN ('patient_request', 'referral_continuity_of_care') THEN
            RAISE EXCEPTION 'A patient shares their own file on the basis of their own request or a referral'
                USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    -- UPDATE: count a view, or revoke once; nothing else changes
    IF (NEW.patient_id, NEW.created_by, NEW.lawful_basis, NEW.note, NEW.recipient_name, NEW.recipient_organisation,
        NEW.recipient_contact, NEW.token_hash, NEW.created_at, NEW.expires_at, NEW.max_views)
       IS DISTINCT FROM
       (OLD.patient_id, OLD.created_by, OLD.lawful_basis, OLD.note, OLD.recipient_name, OLD.recipient_organisation,
        OLD.recipient_contact, OLD.token_hash, OLD.created_at, OLD.expires_at, OLD.max_views) THEN
        RAISE EXCEPTION 'A share can only be viewed or revoked, not changed' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.revoked_at IS NOT NULL AND (NEW.revoked_at IS DISTINCT FROM OLD.revoked_at OR NEW.view_count <> OLD.view_count) THEN
        RAISE EXCEPTION 'This share was revoked' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.view_count < OLD.view_count THEN
        RAISE EXCEPTION 'The view count cannot go down' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER file_shares_guard BEFORE INSERT OR UPDATE OR DELETE ON file_shares
    FOR EACH ROW EXECUTE FUNCTION file_shares_guard();

-- =====================================================================
-- 6. Assessment structure modelled on SmartCare Pro (Zambia's national EHR)
-- =====================================================================
-- SmartCare Pro's OPD Medical Encounter runs: Reason for Encounter (SOAP) ->
-- Complaints and Histories (Obs & Gynae for women, paediatric history for children) ->
-- Vitals and Anthropometry -> Pain scaling -> Examinations and Diagnosis (ICD-11 / treatment
-- guidelines) -> Investigations -> Treatment plan -> Referral / follow-up.
-- Programme services (Under Five, Antenatal, Family Planning, TB ...) are MODULES whose
-- extra fields are defined as data below, so the clinical team can add or change them
-- without code changes. CLINICAL REVIEW: every module field list is a draft.

-- Vitals and anthropometry fields used by SmartCare Pro that were missing
ALTER TABLE vitals
    ADD COLUMN muac_cm                     numeric(4,1) CHECK (muac_cm BETWEEN 5 AND 60),
    ADD COLUMN head_circumference_cm       numeric(4,1) CHECK (head_circumference_cm BETWEEN 20 AND 70),
    ADD COLUMN abdominal_circumference_cm  numeric(5,1) CHECK (abdominal_circumference_cm BETWEEN 20 AND 250),
    ADD COLUMN pain_score                  smallint CHECK (pain_score BETWEEN 0 AND 10),   -- 0 none .. 10 worst
    ADD COLUMN recorded_by                 uuid REFERENCES users(id);

CREATE TRIGGER a_vitals_guard_access BEFORE INSERT OR UPDATE ON vitals
    FOR EACH ROW EXECUTE FUNCTION encounter_children_guard();

CREATE TABLE assessment_modules (
    code            varchar(40) PRIMARY KEY,
    name            varchar(120) NOT NULL,
    category        varchar(20) NOT NULL CHECK (category IN ('core', 'programme')),
    description     text,
    sex             varchar(10) NOT NULL DEFAULT 'any' CHECK (sex IN ('any', 'female', 'male')),
    min_age_years   numeric(5,2),
    max_age_years   numeric(5,2),
    -- [{ "key", "label", "type": text|number|integer|boolean|date|choice|multi, "options"?, "unit"?, "min"?, "max"?, "required"? }]
    fields          jsonb NOT NULL DEFAULT '[]',
    clinically_reviewed boolean NOT NULL DEFAULT false,
    active          boolean NOT NULL DEFAULT true,
    sort_order      smallint NOT NULL DEFAULT 100
);

-- Structured parts of the standard assessment
ALTER TABLE encounters
    ADD COLUMN module_code    varchar(40) NOT NULL DEFAULT 'opd',
    -- Complaints and histories:
    -- { past_medical, past_surgical, drug_history, allergies, family_history, social_history,
    --   obs_gynae: { lmp, gravida, para, contraception, ... }, paediatric: { birth_history, immunisation, feeding, development } }
    ADD COLUMN histories      jsonb NOT NULL DEFAULT '{}',
    ADD COLUMN module_data    jsonb NOT NULL DEFAULT '{}',      -- the selected module's own fields
    ADD COLUMN investigations jsonb NOT NULL DEFAULT '[]',      -- [{ test, reason, status, result }]
    ADD COLUMN medications    jsonb NOT NULL DEFAULT '[]',      -- [{ drug, dose, route, frequency, duration }]
    ADD COLUMN referral       jsonb;                             -- { to_facility, reason, urgency }

ALTER TABLE encounters ADD CONSTRAINT encounters_module FOREIGN KEY (module_code) REFERENCES assessment_modules(code);
