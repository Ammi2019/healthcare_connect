-- 015 The clinician workspace (the Clinician Services Mockup) is the only assessment tool for new
--     visits, and location never stops a visit.
--
-- Owner's decisions (November 2026):
--   * The mockup's forms replace every earlier assessment format (the OPD record card and the
--     SmartCare-style modules). Visits already recorded with those formats stay readable.
--   * Location is captured automatically when the device allows it. If it cannot be had, or is
--     outside Zambia, the visit still goes ahead; what happened is recorded.

-- ---------- The workspace as an assessment "module" ----------
INSERT INTO assessment_modules (code, name, category, description, sex, fields, clinically_reviewed, active, sort_order)
VALUES ('workspace', 'Clinician workspace', 'core',
        'The Clinician Services forms: one form per service, with triage and vitals, review of systems, examination, ICD-10 / ICD-11 diagnosis, laboratory, imaging and plan.',
        'any', '[]', false, true, 1)
ON CONFLICT (code) DO NOTHING;
-- Earlier formats can no longer be started
UPDATE assessment_modules SET active = false WHERE code <> 'workspace';

ALTER TABLE encounters
    ADD COLUMN form_id     varchar(40),                       -- the workspace form, e.g. 'gen-adults'
    ADD COLUMN form_values jsonb NOT NULL DEFAULT '{}',       -- the answers (keys described in src/lib/workspace.js)
    -- where the visit was started: captured | unavailable | outside_zambia (never blocks the visit)
    ADD COLUMN location_status varchar(16) CHECK (location_status IN ('captured', 'unavailable', 'outside_zambia'));
ALTER TABLE encounters ADD CONSTRAINT encounters_workspace_form CHECK (module_code <> 'workspace' OR form_id IS NOT NULL);

-- ---------- Location never blocks a visit ----------
ALTER TABLE encounters DROP CONSTRAINT IF EXISTS encounters_started_in_zambia;
ALTER TABLE bookings   DROP CONSTRAINT IF EXISTS bookings_checkin_in_zambia;
ALTER TABLE bookings
    ADD COLUMN checkin_location_status  varchar(16) CHECK (checkin_location_status  IN ('captured', 'unavailable', 'outside_zambia')),
    ADD COLUMN checkout_location_status varchar(16) CHECK (checkout_location_status IN ('captured', 'unavailable', 'outside_zambia'));
