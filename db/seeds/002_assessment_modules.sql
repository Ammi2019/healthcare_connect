-- Assessment modules, modelled on SmartCare Pro's service modules.
-- DRAFT for the clinical review panel: field lists, options and age limits must be
-- checked against current Ministry of Health guidelines before going live
-- (set clinically_reviewed = true once approved). Safe to run again.

INSERT INTO assessment_modules (code, name, category, description, sex, min_age_years, max_age_years, fields, sort_order) VALUES
('opd', 'OPD Patient Record Card', 'core',
 'Standard assessment for general patients: the adult card from 15 years, the paediatric card under 15.',
 'any', NULL, NULL, '[]', 10),

('under_five', 'Under Five', 'programme',
 'Child health visit: growth, nutrition, immunisation and development.',
 'any', 0, 5, '[
   {"key":"immunisations_up_to_date","label":"Immunisations up to date for age","type":"boolean","required":true},
   {"key":"vitamin_a_given","label":"Vitamin A given at this visit","type":"boolean"},
   {"key":"deworming_given","label":"Deworming given at this visit","type":"boolean"},
   {"key":"growth_trend","label":"Growth trend","type":"choice","options":["gaining","static","losing"],"required":true},
   {"key":"feeding","label":"Feeding","type":"choice","options":["exclusive_breastfeeding","breastfeeding_with_other_foods","not_breastfeeding"]},
   {"key":"muac_band","label":"MUAC band","type":"choice","options":["green","yellow","red"]},
   {"key":"development_on_track","label":"Development milestones on track","type":"boolean"}
 ]', 20),

('antenatal', 'Antenatal', 'programme',
 'Antenatal visit: pregnancy history, fetal assessment and danger signs.',
 'female', 10, 60, '[
   {"key":"gravida","label":"Gravida","type":"integer","min":1,"max":20,"required":true},
   {"key":"para","label":"Para","type":"integer","min":0,"max":20,"required":true},
   {"key":"lmp","label":"Last menstrual period","type":"date"},
   {"key":"gestational_age_weeks","label":"Gestational age","type":"number","unit":"weeks","min":4,"max":45,"required":true},
   {"key":"fundal_height_cm","label":"Fundal height","type":"number","unit":"cm","min":5,"max":50},
   {"key":"fetal_heart_rate_bpm","label":"Fetal heart rate","type":"integer","unit":"bpm","min":60,"max":220},
   {"key":"fetal_movements_felt","label":"Fetal movements felt","type":"boolean"},
   {"key":"presentation","label":"Presentation","type":"choice","options":["cephalic","breech","transverse","not_determined"]},
   {"key":"danger_signs","label":"Danger signs","type":"multi","options":["vaginal_bleeding","severe_headache","blurred_vision","convulsions","severe_abdominal_pain","fever","reduced_fetal_movements","leaking_fluid","swelling_of_face_or_hands"]},
   {"key":"hiv_status_known","label":"HIV status known this pregnancy","type":"boolean"},
   {"key":"syphilis_screened","label":"Syphilis screened this pregnancy","type":"boolean"}
 ]', 30),

('family_planning', 'Family Planning', 'programme',
 'Family planning counselling and method provision.',
 'any', 10, NULL, '[
   {"key":"current_method","label":"Current method","type":"choice","options":["none","oral_pills","injectable","implant","iucd","condoms","natural","other"],"required":true},
   {"key":"method_chosen","label":"Method chosen today","type":"choice","options":["none","oral_pills","injectable","implant","iucd","condoms","natural","other"]},
   {"key":"counselled","label":"Counselled on options and side effects","type":"boolean","required":true},
   {"key":"side_effects","label":"Side effects reported","type":"text"}
 ]', 40),

('tb_screening', 'TB Screening', 'programme',
 'Symptom screen for tuberculosis.',
 'any', NULL, NULL, '[
   {"key":"cough_2_weeks_or_more","label":"Cough for 2 weeks or more","type":"boolean","required":true},
   {"key":"fever","label":"Fever","type":"boolean","required":true},
   {"key":"night_sweats","label":"Night sweats","type":"boolean","required":true},
   {"key":"weight_loss","label":"Unexplained weight loss","type":"boolean","required":true},
   {"key":"tb_contact","label":"Close contact with someone with TB","type":"boolean"},
   {"key":"sputum_requested","label":"Sputum or other test requested","type":"boolean"}
 ]', 50)
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name, category = EXCLUDED.category, description = EXCLUDED.description,
    sex = EXCLUDED.sex, min_age_years = EXCLUDED.min_age_years, max_age_years = EXCLUDED.max_age_years,
    fields = EXCLUDED.fields, sort_order = EXCLUDED.sort_order;
