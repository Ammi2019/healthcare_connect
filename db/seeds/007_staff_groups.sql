-- Staff groups (013): every cadre's group, the laboratory and records cadres, and the pledges
-- that match the new access rule (seeing a patient, or a booked session, opens their file).
-- Safe to run again.

-- ---------- Cadres and their groups ----------
INSERT INTO cadres (code, name, regulator, staff_group) VALUES
    ('biomedical_scientist',     'Biomedical scientist',       'HPCZ', 'laboratory'),
    ('laboratory_technologist',  'Laboratory technologist',    'HPCZ', 'laboratory'),
    ('records_officer',          'Records / front-desk officer', NULL, 'records')
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, regulator = EXCLUDED.regulator, staff_group = EXCLUDED.staff_group;

UPDATE cadres SET staff_group = 'clinical'  WHERE code IN ('medical_doctor', 'clinical_officer', 'physiotherapist', 'nurse', 'midwife');
UPDATE cadres SET staff_group = 'pharmacy'  WHERE code IN ('pharmacist', 'pharmacy_technologist');

-- ---------- Pledges ----------
-- NMCZ version 2: same quotes from the Code of Ethics; the platform's own sentence about when a
-- file may be opened now matches the access rule. Nurses and midwives sign again.
INSERT INTO pledge_versions (regulator, version, status, title, body, source_reference, effective_from) VALUES
('NMCZ', 2, 'active',
 'Pledge of confidentiality, privacy and patient autonomy',
 E'As a nurse or midwife registered with the Nursing and Midwifery Council of Zambia, I pledge to uphold the Code of Ethics for Nurses and Midwives, and in particular to:\n\n'
 '1. "Provide and promote privacy and confidentiality to patients and clients under care" (1.1.5).\n'
 '2. "Obtain consent before providing any treatment or care" (2.1.12).\n'
 '3. "Protect all Confidential Information concerning the clients obtained in the course of professional practice and make disclosures only with consent" (2.1.13).\n\n'
 'I will respect each patient''s right to make their own decisions about their care. I will search for and open a patient''s file only when I am caring for them: a session booked with me, or a visit I am starting. I understand that every opening is recorded and shown to the patient, and that breaking this pledge can lead to suspension from the platform and a report to the Council.',
 'Code of Ethics for Nurses and Midwives in Zambia, NMCZ (2024), sections 1.1.5, 2.1.12, 2.1.13',
 current_date)
ON CONFLICT (regulator, version) DO NOTHING;
UPDATE pledge_versions SET status = 'retired'
 WHERE regulator = 'NMCZ' AND status = 'active'
   AND version < (SELECT max(version) FROM pledge_versions WHERE regulator = 'NMCZ' AND status = 'active');

-- HPCZ version 2: still a DRAFT until the HPCZ Code of Ethics wording is added.
INSERT INTO pledge_versions (regulator, version, status, title, body, source_reference) VALUES
('HPCZ', 2, 'draft',
 'Pledge of confidentiality, privacy and patient autonomy',
 E'[DRAFT - wording to be replaced with quotes from the HPCZ Code of Ethics]\n\n'
 'As a health professional registered with the Health Professions Council of Zambia, I pledge to keep patient information confidential, to protect patient privacy, and to respect each patient''s right to make informed decisions about their own care. I will search for and open a patient''s file only when I am caring for them: a session booked with me, or a visit I am starting. I understand that every opening is recorded and shown to the patient, and that breaking this pledge can lead to suspension from the platform and a report to the Council.',
 'HPCZ Code of Ethics (to be obtained from HPCZ); Health Professions Act No. 17 of 2024, s.65')
ON CONFLICT (regulator, version) DO NOTHING;

-- STAFF: for staff not registered with a council (records / front desk). The platform's own
-- wording; the project owner should review it before relying on it.
INSERT INTO pledge_versions (regulator, version, status, title, body, source_reference, effective_from) VALUES
('STAFF', 1, 'active',
 'Staff pledge of confidentiality and privacy',
 E'As a member of staff on Healthcare Connect, I pledge to:\n\n'
 '1. Keep every patient''s personal and health information confidential, and use it only to register, find and care for that patient.\n'
 '2. Search for a patient only when they are in front of me, have a session booked, or have asked for help, and never look up a patient out of curiosity.\n'
 '3. Never copy, photograph, share or discuss patient information outside the care of that patient.\n'
 '4. Report any lost device, shared password or wrong disclosure straight away.\n\n'
 'I understand that every search and every file I open is recorded and shown to the patient, and that breaking this pledge can lead to suspension from the platform and further action under the law.',
 'Data Protection Act No. 3 of 2021 (Zambia); Healthcare Connect staff rules',
 current_date)
ON CONFLICT (regulator, version) DO NOTHING;
