-- Reference data. Safe to run again: existing rows are updated, not duplicated.
-- The cadre list and equipment checklist are DRAFTS for the clinical review panel.

-- ---------- Cadres ----------
INSERT INTO cadres (code, name, regulator) VALUES
    ('medical_doctor',   'Medical doctor',   'HPCZ'),
    ('clinical_officer', 'Clinical officer', 'HPCZ'),
    ('physiotherapist',  'Physiotherapist',  'HPCZ'),
    ('nurse',            'Nurse',            'NMCZ'),
    ('midwife',          'Midwife',          'NMCZ')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, regulator = EXCLUDED.regulator;

-- ---------- Equipment items ----------
INSERT INTO equipment_items (code, name, needs_serial_or_calibration) VALUES
    ('stethoscope',     'Stethoscope',                                  false),
    ('bp_machine',      'BP machine (adult cuff)',                      true),
    ('thermometer',     'Thermometer',                                  false),
    ('pulse_oximeter',  'Pulse oximeter',                               true),
    ('glucometer',      'Glucometer with strips',                       true),
    ('scale_tape',      'Weighing scale and tape measure',              false),
    ('ppe_sharps',      'Gloves, hand sanitiser and sharps container',  false),
    ('first_aid',       'Basic first-aid and dressing kit',             false),
    ('diagnostic_set',  'Pen torch and diagnostic set',                 false),
    ('fetal_doppler',   'Fetal stethoscope or Doppler',                 true),
    ('rapid_tests',     'Rapid test kits (e.g. malaria)',               false)
ON CONFLICT (code) DO UPDATE
    SET name = EXCLUDED.name, needs_serial_or_calibration = EXCLUDED.needs_serial_or_calibration;

-- ---------- Which cadre needs what ----------
WITH req (item_code, cadre_code, level) AS (VALUES
    -- every cadre
    ('stethoscope',    'medical_doctor',   'essential'), ('stethoscope',    'clinical_officer', 'essential'),
    ('stethoscope',    'physiotherapist',  'essential'), ('stethoscope',    'nurse',            'essential'),
    ('stethoscope',    'midwife',          'essential'),
    ('bp_machine',     'medical_doctor',   'essential'), ('bp_machine',     'clinical_officer', 'essential'),
    ('bp_machine',     'physiotherapist',  'essential'), ('bp_machine',     'nurse',            'essential'),
    ('bp_machine',     'midwife',          'essential'),
    ('thermometer',    'medical_doctor',   'essential'), ('thermometer',    'clinical_officer', 'essential'),
    ('thermometer',    'physiotherapist',  'essential'), ('thermometer',    'nurse',            'essential'),
    ('thermometer',    'midwife',          'essential'),
    ('pulse_oximeter', 'medical_doctor',   'essential'), ('pulse_oximeter', 'clinical_officer', 'essential'),
    ('pulse_oximeter', 'physiotherapist',  'essential'), ('pulse_oximeter', 'nurse',            'essential'),
    ('pulse_oximeter', 'midwife',          'essential'),
    ('scale_tape',     'medical_doctor',   'essential'), ('scale_tape',     'clinical_officer', 'essential'),
    ('scale_tape',     'physiotherapist',  'essential'), ('scale_tape',     'nurse',            'essential'),
    ('scale_tape',     'midwife',          'essential'),
    ('ppe_sharps',     'medical_doctor',   'essential'), ('ppe_sharps',     'clinical_officer', 'essential'),
    ('ppe_sharps',     'physiotherapist',  'essential'), ('ppe_sharps',     'nurse',            'essential'),
    ('ppe_sharps',     'midwife',          'essential'),
    ('first_aid',      'medical_doctor',   'essential'), ('first_aid',      'clinical_officer', 'essential'),
    ('first_aid',      'physiotherapist',  'essential'), ('first_aid',      'nurse',            'essential'),
    ('first_aid',      'midwife',          'essential'),
    -- by cadre
    ('glucometer',     'medical_doctor',   'essential'), ('glucometer',     'clinical_officer', 'essential'),
    ('glucometer',     'nurse',            'essential'),
    ('diagnostic_set', 'medical_doctor',   'recommended'), ('diagnostic_set', 'clinical_officer', 'recommended'),
    ('fetal_doppler',  'midwife',          'essential'),
    ('rapid_tests',    'medical_doctor',   'recommended'), ('rapid_tests',    'clinical_officer', 'recommended'),
    ('rapid_tests',    'nurse',            'recommended')
)
INSERT INTO equipment_requirements (item_id, cadre_code, level)
SELECT ei.id, req.cadre_code, req.level::equipment_level
FROM req JOIN equipment_items ei ON ei.code = req.item_code
ON CONFLICT (item_id, cadre_code) DO UPDATE SET level = EXCLUDED.level;

-- ---------- Confidentiality pledges ----------
-- NMCZ: quotes the Code of Ethics for Nurses and Midwives in Zambia (2024).
INSERT INTO pledge_versions (regulator, version, status, title, body, source_reference, effective_from) VALUES
('NMCZ', 1, 'active',
 'Pledge of confidentiality, privacy and patient autonomy',
 E'As a nurse or midwife registered with the Nursing and Midwifery Council of Zambia, I pledge to uphold the Code of Ethics for Nurses and Midwives, and in particular to:\n\n'
 '1. "Provide and promote privacy and confidentiality to patients and clients under care" (1.1.5).\n'
 '2. "Obtain consent before providing any treatment or care" (2.1.12).\n'
 '3. "Protect all Confidential Information concerning the clients obtained in the course of professional practice and make disclosures only with consent" (2.1.13).\n\n'
 'I will respect each patient''s right to make their own decisions about their care. I will open a patient''s file only when they have given me access, and only for their care. I understand that breaking this pledge can lead to suspension from the platform and a report to the Council.',
 'Code of Ethics for Nurses and Midwives in Zambia, NMCZ (2024), sections 1.1.5, 2.1.12, 2.1.13',
 current_date)
ON CONFLICT (regulator, version) DO NOTHING;

-- HPCZ: DRAFT ONLY. The HPCZ Code of Ethics (Health Professions Act 2024, s.65)
-- is not published online. Replace this wording with quotes from the code,
-- then set status = 'active'. Until then HPCZ cadres cannot be approved.
INSERT INTO pledge_versions (regulator, version, status, title, body, source_reference) VALUES
('HPCZ', 1, 'draft',
 'Pledge of confidentiality, privacy and patient autonomy',
 E'[DRAFT - wording to be replaced with quotes from the HPCZ Code of Ethics]\n\n'
 'As a health professional registered with the Health Professions Council of Zambia, I pledge to keep patient information confidential, to protect patient privacy, and to respect each patient''s right to make informed decisions about their own care. I will open a patient''s file only when they have given me access, and only for their care. I understand that breaking this pledge can lead to suspension from the platform and a report to the Council.',
 'HPCZ Code of Ethics (to be obtained from HPCZ); Health Professions Act No. 17 of 2024, s.65')
ON CONFLICT (regulator, version) DO NOTHING;
