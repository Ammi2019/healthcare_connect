-- The clinician's Services menu: service groups and the assessment modules in each.
-- Modules are modelled on SmartCare Pro service modules and follow the documents listed in
-- each module's "standards" (see reference_documents and docs/references/).
-- DRAFT for the clinical review panel: check every field list against current Ministry of
-- Health guidelines, then set clinically_reviewed = true. Safe to run again.

-- ---------- Service groups (the menu, in order) ----------
INSERT INTO service_groups (code, name, sort_order) VALUES
    ('general', 'General Cases', 10),
    ('emergency', 'Emergency / Casualty', 20),
    ('maternity', 'Maternity', 30),
    ('neonatal', 'Neonatal care', 40),
    ('child_health', 'Child health (Under five)', 50),
    ('nutrition', 'Nutrition', 60),
    ('family_planning', 'Family planning', 70),
    ('hiv', 'HIV / ART', 80),
    ('tb', 'Tuberculosis', 90),
    ('ncd', 'Chronic conditions (NCDs)', 100),
    ('mental_health', 'Mental health', 110),
    ('physio', 'Physio', 120),
    ('dental', 'Oral health / Dental', 130),
    ('eye', 'Eye health', 140),
    ('surgery', 'Surgery', 150),
    ('cervical', 'Cervical cancer screening', 160),
    ('sti', 'STI / sexual health', 170)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, sort_order = EXCLUDED.sort_order;

-- ---------- Cadres who prescribe and dispense ----------
INSERT INTO cadres (code, name, regulator, can_prescribe, can_dispense) VALUES
    ('pharmacist',            'Pharmacist',            'HPCZ', false, true),
    ('pharmacy_technologist', 'Pharmacy technologist', 'HPCZ', false, true)
ON CONFLICT (code) DO UPDATE SET name = EXCLUDED.name, regulator = EXCLUDED.regulator,
    can_prescribe = EXCLUDED.can_prescribe, can_dispense = EXCLUDED.can_dispense;

-- ---------- Existing modules: their place in the menu and their standards ----------
UPDATE assessment_modules SET service_group = 'general', standards = ARRAY['zm_opd_card', 'smartcare_pro', 'who_etat', 'icd11', 'icd10', 'zm_stg_eml_2020']::text[] WHERE code = 'opd';
UPDATE assessment_modules SET service_group = 'child_health', standards = ARRAY['zm_under5_card', 'who_growth', 'zm_epi']::text[] WHERE code = 'under_five';
UPDATE assessment_modules SET service_group = 'maternity', standards = ARRAY['who_anc_2016', 'zm_anc_card', 'zm_stg_eml_2020']::text[] WHERE code = 'antenatal';
UPDATE assessment_modules SET service_group = 'family_planning', standards = ARRAY['who_mec_2025', 'zm_fp_guidelines']::text[] WHERE code = 'family_planning';
UPDATE assessment_modules SET service_group = 'tb', standards = ARRAY['zm_tb_manual', 'zm_drtb_2018']::text[] WHERE code = 'tb_screening';

-- ---------- New service modules ----------
INSERT INTO assessment_modules (code, name, category, description, sex, min_age_years, max_age_years, fields, sort_order, service_group, standards) VALUES
('imnci', 'Paeds — sick child (IMNCI, 2 months to 5 years)', 'service',
 'IMNCI assessment of the sick child: danger signs, main symptoms, nutrition, HIV and immunisation, ending in the colour classification.',
 'any', 0.17, 5,
 '[{"key":"danger_signs","label":"General danger signs","type":"multi","options":["unable_to_drink_or_breastfeed","vomits_everything","convulsions_this_illness","lethargic_or_unconscious","convulsing_now","none"],"required":true},{"key":"cough_or_difficult_breathing","label":"Cough or difficult breathing","type":"boolean","required":true},{"key":"cough_days","label":"Cough for","type":"integer","unit":"days","min":0,"max":365},{"key":"chest_indrawing","label":"Chest indrawing","type":"boolean"},{"key":"stridor_calm","label":"Stridor in a calm child","type":"boolean"},{"key":"wheeze","label":"Wheeze","type":"boolean"},{"key":"diarrhoea","label":"Diarrhoea","type":"boolean","required":true},{"key":"diarrhoea_days","label":"Diarrhoea for","type":"integer","unit":"days","min":0,"max":365},{"key":"blood_in_stool","label":"Blood in the stool","type":"boolean"},{"key":"dehydration_signs","label":"Dehydration signs","type":"multi","options":["restless_irritable","sunken_eyes","drinks_eagerly","skin_pinch_slow","skin_pinch_very_slow","lethargic","none"]},{"key":"fever","label":"Fever (history or 37.5 °C or above)","type":"boolean","required":true},{"key":"fever_days","label":"Fever for","type":"integer","unit":"days","min":0,"max":60},{"key":"malaria_test","label":"Malaria test","type":"choice","options":["positive","negative","not_done"],"required":true},{"key":"stiff_neck","label":"Stiff neck","type":"boolean"},{"key":"measles_recent","label":"Measles now or in the last 3 months","type":"boolean"},{"key":"ear_problem","label":"Ear problem","type":"boolean"},{"key":"ear_discharge","label":"Ear discharge","type":"choice","options":["none","under_14_days","14_days_or_more"]},{"key":"mastoid_swelling","label":"Tender swelling behind the ear","type":"boolean"},{"key":"weight_for_age","label":"Weight for age","type":"choice","options":["normal","low","very_low"],"required":true},{"key":"oedema_both_feet","label":"Oedema of both feet","type":"boolean"},{"key":"palmar_pallor","label":"Palmar pallor","type":"choice","options":["none","some","severe"],"required":true},{"key":"child_hiv_status","label":"Child''s HIV status","type":"choice","options":["unknown","negative","exposed","positive"]},{"key":"immunisations_up_to_date","label":"Immunisations up to date (Under-five card)","type":"boolean"},{"key":"vitamin_a_last_6_months","label":"Vitamin A in the last 6 months","type":"boolean"},{"key":"feeding_problem","label":"Feeding problem","type":"text"},{"key":"imnci_classification","label":"IMNCI classification","type":"choice","options":["pink_urgent_referral","yellow_specific_treatment","green_home_care"],"required":true}]',
 100, 'general', ARRAY['who_imci', 'who_etat', 'zm_stg_eml_2020']::text[]),

('paeds_emergency', 'Paeds emergency (ETAT)', 'service',
 'Emergency treatment of a critically ill child after WHO ETAT triage.',
 'any', NULL, 15,
 '[{"key":"treatment_given","label":"Emergency treatment given","type":"multi","options":["airway_positioning","oxygen","bag_valve_mask","iv_or_io_fluids","glucose_10_percent","anticonvulsant","kept_warm","none"],"required":true},{"key":"time_treatment_started","label":"Time treatment started (e.g. 10:42)","type":"text"},{"key":"response","label":"Response to treatment","type":"text"},{"key":"disposition","label":"Next","type":"choice","options":["admitted","referred","observed_and_discharged","died"],"required":true}]',
 110, 'emergency', ARRAY['who_etat', 'zm_stg_eml_2020']::text[]),

('adult_emergency', 'Adult emergency (ABCDE)', 'service',
 'Primary survey and resuscitation of an adult emergency.',
 'any', 15, NULL,
 '[{"key":"airway","label":"Airway","type":"choice","options":["patent","at_risk","obstructed"],"required":true},{"key":"breathing","label":"Breathing (rate, effort, SpO2)","type":"text","required":true},{"key":"circulation","label":"Circulation (pulse, BP, capillary refill)","type":"text","required":true},{"key":"gcs_eye","label":"GCS eye","type":"integer","min":1,"max":4},{"key":"gcs_verbal","label":"GCS verbal","type":"integer","min":1,"max":5},{"key":"gcs_motor","label":"GCS motor","type":"integer","min":1,"max":6},{"key":"pupils","label":"Pupils","type":"text"},{"key":"exposure","label":"Exposure / injuries found","type":"text"},{"key":"ample","label":"AMPLE history (allergies, medicines, past history, last meal, events)","type":"text"},{"key":"interventions","label":"Interventions","type":"multi","options":["oxygen","iv_access","fluids","glucose_checked","c_spine_protection","splinting","analgesia","urinary_catheter","none"]},{"key":"disposition","label":"Next","type":"choice","options":["admitted","referred","observed_and_discharged","died"],"required":true}]',
 120, 'emergency', ARRAY['abcde_gcs', 'zm_stg_eml_2020']::text[]),

('labour_delivery', 'Labour and delivery', 'service',
 'Admission in labour, monitoring on the WHO Labour Care Guide, delivery with active management of the third stage, and the baby at birth.',
 'female', 10, 60,
 '[{"key":"time_of_admission","label":"Time of admission","type":"text"},{"key":"membranes","label":"Membranes","type":"choice","options":["intact","ruptured"],"required":true},{"key":"time_membranes_ruptured","label":"Time membranes ruptured","type":"text"},{"key":"liquor","label":"Liquor","type":"choice","options":["clear","meconium_stained","blood_stained","absent"]},{"key":"cervical_dilatation_cm","label":"Cervical dilatation","type":"number","unit":"cm","min":0,"max":10,"required":true},{"key":"descent","label":"Descent (fifths palpable)","type":"choice","options":["5_5","4_5","3_5","2_5","1_5","0_5"]},{"key":"contractions_per_10_min","label":"Contractions in 10 minutes","type":"integer","min":0,"max":10},{"key":"contraction_seconds","label":"Contraction length","type":"integer","unit":"seconds","min":0,"max":180},{"key":"fetal_heart_rate_bpm","label":"Fetal heart rate","type":"integer","unit":"bpm","min":60,"max":220,"required":true},{"key":"moulding","label":"Moulding","type":"choice","options":["none","plus_1","plus_2","plus_3"]},{"key":"oxytocin_running","label":"Oxytocin running","type":"boolean"},{"key":"mode_of_delivery","label":"Mode of delivery","type":"choice","options":["spontaneous_vaginal","assisted_vaginal","caesarean_section","vaginal_breech","not_yet_delivered"],"required":true},{"key":"amtsl_oxytocin_1_min","label":"AMTSL: oxytocin within 1 minute","type":"boolean"},{"key":"placenta_complete","label":"Placenta complete","type":"boolean"},{"key":"blood_loss_ml","label":"Estimated blood loss","type":"integer","unit":"mL","min":0,"max":5000},{"key":"perineum","label":"Perineum","type":"choice","options":["intact","first_degree","second_degree","third_or_fourth_degree","episiotomy"]},{"key":"baby_outcome","label":"Baby","type":"choice","options":["live_birth","fresh_stillbirth","macerated_stillbirth"]},{"key":"apgar_1_min","label":"APGAR at 1 minute","type":"integer","min":0,"max":10},{"key":"apgar_5_min","label":"APGAR at 5 minutes","type":"integer","min":0,"max":10},{"key":"birth_weight_g","label":"Birth weight","type":"integer","unit":"g","min":300,"max":7000},{"key":"resuscitation_needed","label":"Baby needed resuscitation","type":"boolean"}]',
 130, 'maternity', ARRAY['who_lcg_2020', 'zm_stg_eml_2020', 'who_preterm_lbw_2022']::text[]),

('postnatal', 'Postnatal care', 'service',
 'Postnatal check of mother and baby (within 48 hours, 3–7 days, 6 weeks).',
 'female', 10, 60,
 '[{"key":"visit","label":"Visit","type":"choice","options":["within_48_hours","day_3_to_7","week_6"],"required":true},{"key":"days_since_delivery","label":"Days since delivery","type":"integer","unit":"days","min":0,"max":120},{"key":"uterus","label":"Uterus","type":"choice","options":["well_contracted","soft","tender"]},{"key":"lochia","label":"Lochia","type":"choice","options":["normal","heavy","offensive"]},{"key":"perineum_or_wound","label":"Perineum / wound","type":"text"},{"key":"breastfeeding","label":"Breastfeeding","type":"choice","options":["exclusive","mixed","not_breastfeeding"],"required":true},{"key":"epds_score","label":"Mood screen (EPDS score)","type":"integer","min":0,"max":30},{"key":"family_planning_method","label":"Family planning method chosen","type":"text"},{"key":"baby_weight_g","label":"Baby''s weight","type":"integer","unit":"g","min":300,"max":9000},{"key":"cord","label":"Cord","type":"choice","options":["clean_and_dry","red_or_discharge"]},{"key":"jaundice","label":"Jaundice","type":"choice","options":["none","mild","severe"]},{"key":"baby_danger_signs","label":"Baby''s danger signs","type":"multi","options":["not_feeding","convulsions","fast_breathing","fever","hypothermia","lethargy","none"],"required":true}]',
 140, 'maternity', ARRAY['who_pnc_2022', 'zm_stg_eml_2020']::text[]),

('newborn', 'Newborn / young infant (0–2 months)', 'service',
 'Essential newborn care and the IMNCI check of the young infant for possible serious bacterial infection.',
 'any', NULL, 0.17,
 '[{"key":"gestation_at_birth_weeks","label":"Gestation at birth","type":"integer","unit":"weeks","min":22,"max":44},{"key":"birth_weight_g","label":"Birth weight","type":"integer","unit":"g","min":300,"max":7000},{"key":"current_weight_g","label":"Weight today","type":"integer","unit":"g","min":300,"max":9000},{"key":"place_of_birth","label":"Place of birth","type":"choice","options":["facility","home","in_transit"]},{"key":"psbi_signs","label":"Signs of possible serious bacterial infection","type":"multi","options":["not_feeding_well","convulsions","fast_breathing_60","severe_chest_indrawing","temperature_37_5_or_more","temperature_below_35_5","movement_only_when_stimulated","none"],"required":true},{"key":"jaundice","label":"Jaundice","type":"choice","options":["none","face_only","palms_and_soles"]},{"key":"umbilicus","label":"Umbilicus","type":"choice","options":["normal","red","pus_draining"]},{"key":"skin_pustules","label":"Skin pustules","type":"choice","options":["none","few","many"]},{"key":"care_given","label":"Care given","type":"multi","options":["vitamin_k","tetracycline_eye_ointment","chlorhexidine_cord_care","bcg","opv_0","kangaroo_mother_care"]}]',
 150, 'neonatal', ARRAY['who_imci', 'who_preterm_lbw_2022', 'who_pnc_2022']::text[]),

('imam', 'Acute malnutrition (IMAM)', 'service',
 'Screening and admission for acute malnutrition in children 6–59 months.',
 'any', 0.5, 5,
 '[{"key":"muac_mm","label":"MUAC","type":"number","unit":"mm","min":60,"max":250,"required":true},{"key":"height_cm","label":"Length / height","type":"number","unit":"cm","min":40,"max":130},{"key":"whz","label":"Weight-for-height z-score","type":"choice","options":["minus_2_or_above","minus_3_to_minus_2","below_minus_3"]},{"key":"oedema","label":"Bilateral pitting oedema","type":"choice","options":["none","plus_1","plus_2","plus_3"],"required":true},{"key":"complications","label":"Medical complications","type":"multi","options":["anorexia","hypothermia","high_fever","severe_dehydration","lethargy","severe_anaemia","pneumonia","none"],"required":true},{"key":"appetite_test","label":"RUTF appetite test","type":"choice","options":["pass","fail","not_done"]},{"key":"classification","label":"Classification","type":"choice","options":["sam_with_complications","sam_without_complications","mam","normal"],"required":true},{"key":"admitted_to","label":"Admitted to","type":"choice","options":["stabilisation_centre","otp_outpatient","supplementary_feeding","not_admitted"]}]',
 160, 'nutrition', ARRAY['zm_imam', 'who_growth']::text[]),

('hiv_art', 'ART clinic visit', 'service',
 'HIV treatment follow-up: staging, viral load, TB and advanced disease screening, regimen and adherence.',
 'any', NULL, NULL,
 '[{"key":"visit_type","label":"Visit type","type":"choice","options":["new_on_art","follow_up","re_engaged"],"required":true},{"key":"who_stage","label":"WHO clinical stage","type":"choice","options":["1","2","3","4"],"required":true},{"key":"cd4","label":"CD4 count","type":"integer","unit":"cells/µL","min":0,"max":5000},{"key":"last_viral_load","label":"Last viral load","type":"integer","unit":"copies/mL","min":0,"max":100000000},{"key":"viral_load_date","label":"Viral load date","type":"date"},{"key":"tb_symptom_screen","label":"TB symptom screen","type":"multi","options":["cough","fever","weight_loss","night_sweats","none"],"required":true},{"key":"tpt","label":"TB preventive therapy","type":"choice","options":["not_started","on_tpt","completed","not_eligible"]},{"key":"crag","label":"CrAg (if CD4 under 200)","type":"choice","options":["not_done","positive","negative"]},{"key":"regimen","label":"Current regimen","type":"choice","options":["tdf_3tc_dtg","taf_ftc_dtg","abc_3tc_dtg","other"]},{"key":"doses_missed_30_days","label":"Doses missed in the last 30 days","type":"integer","min":0,"max":90},{"key":"service_model","label":"Service model","type":"choice","options":["facility","fast_track","community_art_group","multi_month_dispensing"]},{"key":"index_testing_offered","label":"Index testing offered","type":"boolean"}]',
 170, 'hiv', ARRAY['zm_hiv_consolidated', 'zm_stg_eml_2020']::text[]),

('tb_treatment', 'TB diagnosis and treatment', 'service',
 'Diagnosis, registration and treatment follow-up for tuberculosis.',
 'any', NULL, NULL,
 '[{"key":"symptoms","label":"Symptoms","type":"multi","options":["cough_2_weeks_or_more","fever","night_sweats","weight_loss","coughing_blood","none"]},{"key":"xpert_result","label":"GeneXpert / Truenat","type":"choice","options":["not_done","not_detected","detected_rif_sensitive","detected_rif_resistant"],"required":true},{"key":"chest_xray","label":"Chest X-ray","type":"choice","options":["not_done","suggestive","not_suggestive"]},{"key":"hiv_status","label":"HIV status","type":"choice","options":["unknown","negative","positive"],"required":true},{"key":"patient_type","label":"Patient type","type":"choice","options":["new","relapse","after_failure","return_after_loss_to_follow_up"]},{"key":"site","label":"Site","type":"choice","options":["pulmonary","extrapulmonary"]},{"key":"phase","label":"Phase","type":"choice","options":["intensive","continuation"]},{"key":"treatment_supporter","label":"Treatment supporter / DOT","type":"text"},{"key":"contacts_screened","label":"Household contacts screened","type":"integer","min":0,"max":50}]',
 180, 'tb', ARRAY['zm_tb_manual', 'zm_drtb_2018', 'zm_stg_eml_2020']::text[]),

('ncd', 'Hypertension and diabetes', 'service',
 'Chronic care for hypertension and diabetes with WHO PEN risk assessment.',
 'any', 15, NULL,
 '[{"key":"repeat_systolic","label":"Repeat BP, systolic","type":"number","unit":"mmHg","min":50,"max":300},{"key":"repeat_diastolic","label":"Repeat BP, diastolic","type":"number","unit":"mmHg","min":20,"max":200},{"key":"hba1c","label":"HbA1c","type":"number","unit":"%","min":3,"max":20},{"key":"bmi","label":"BMI","type":"number","unit":"kg/m²","min":10,"max":80},{"key":"waist_cm","label":"Waist circumference","type":"number","unit":"cm","min":40,"max":200},{"key":"risk_factors","label":"Risk factors","type":"multi","options":["smoking","harmful_alcohol","physical_inactivity","family_history","none"]},{"key":"cvd_risk","label":"CVD risk (WHO chart)","type":"choice","options":["under_10","10_to_20","20_to_30","30_or_more"],"required":true},{"key":"foot_exam","label":"Foot examination","type":"choice","options":["normal","neuropathy","ulcer","not_done"]},{"key":"complications","label":"Complications","type":"multi","options":["chest_pain","breathlessness","visual_change","swelling","reduced_urine","none"]},{"key":"lifestyle_counselling","label":"Counselled on","type":"multi","options":["diet_and_salt","exercise","stop_smoking","reduce_alcohol"]}]',
 190, 'ncd', ARRAY['who_pen_2020', 'zm_stg_eml_2020']::text[]),

('mental_health', 'Mental health assessment', 'service',
 'Assessment of priority mental, neurological and substance use conditions with mhGAP.',
 'any', NULL, NULL,
 '[{"key":"main_concern","label":"Main concern","type":"text","required":true},{"key":"conditions_screened","label":"Priority conditions screened","type":"multi","options":["depression","psychosis","bipolar_disorder","epilepsy","child_and_adolescent","dementia","substance_use","self_harm_or_suicide"],"required":true},{"key":"phq9","label":"PHQ-9 score","type":"integer","min":0,"max":27},{"key":"gad7","label":"GAD-7 score","type":"integer","min":0,"max":21},{"key":"audit_score","label":"AUDIT score","type":"integer","min":0,"max":40},{"key":"self_harm_risk","label":"Self-harm risk","type":"choice","options":["no_current_risk","thoughts_no_plan","plan_or_recent_act_urgent"],"required":true},{"key":"appearance_behaviour","label":"Appearance and behaviour","type":"text"},{"key":"speech","label":"Speech","type":"text"},{"key":"mood_affect","label":"Mood and affect","type":"text"},{"key":"thought_content","label":"Thought content","type":"text"},{"key":"perception","label":"Perception","type":"text"},{"key":"cognition_insight","label":"Cognition and insight","type":"text"},{"key":"admission_status","label":"Admission (Mental Health Act 2019)","type":"choice","options":["not_admitted","voluntary","involuntary_referred"]}]',
 200, 'mental_health', ARRAY['who_mhgap', 'zm_mental_health_act_2019']::text[]),

('physio', 'Physiotherapy assessment', 'service',
 'Subjective and objective physiotherapy assessment, goals and treatment.',
 'any', NULL, NULL,
 '[{"key":"referral_reason","label":"Referral reason / diagnosis","type":"text","required":true},{"key":"pain_score","label":"Pain score (NRS)","type":"integer","min":0,"max":10},{"key":"aggravating_easing","label":"Aggravating and easing factors","type":"text"},{"key":"posture_gait","label":"Posture and gait","type":"text"},{"key":"range_of_motion","label":"Range of motion","type":"text","required":true},{"key":"muscle_strength","label":"Muscle strength (Oxford scale 0–5)","type":"text"},{"key":"special_tests","label":"Special tests","type":"text"},{"key":"barthel_index","label":"Function (Barthel index)","type":"integer","min":0,"max":100},{"key":"goals","label":"Goals (SMART)","type":"text","required":true},{"key":"treatment_given","label":"Treatment given","type":"multi","options":["exercise_therapy","manual_therapy","electrotherapy","gait_training","chest_physiotherapy","education"],"required":true},{"key":"sessions_planned","label":"Sessions planned","type":"integer","min":0,"max":100}]',
 210, 'physio', ARRAY['zm_health_professions_act_2009']::text[]),

('dental', 'Dental examination', 'service',
 'Oral examination with FDI tooth notation and DMFT.',
 'any', NULL, NULL,
 '[{"key":"pain","label":"Pain","type":"choice","options":["none","mild","moderate","severe"]},{"key":"teeth_involved","label":"Teeth involved (FDI)","type":"text","required":true},{"key":"dmft_decayed","label":"Decayed teeth (D)","type":"integer","min":0,"max":32},{"key":"dmft_missing","label":"Missing teeth (M)","type":"integer","min":0,"max":32},{"key":"dmft_filled","label":"Filled teeth (F)","type":"integer","min":0,"max":32},{"key":"periodontal","label":"Gums","type":"choice","options":["healthy","bleeding","calculus","pocketing"]},{"key":"soft_tissue","label":"Soft-tissue lesions","type":"text"},{"key":"procedure","label":"Procedure","type":"multi","options":["extraction","filling","scaling_and_polishing","drainage","referral","none"],"required":true},{"key":"teeth_treated","label":"Teeth treated (FDI)","type":"text"}]',
 220, 'dental', ARRAY['who_oral_survey_2013']::text[]),

('eye', 'Eye examination', 'service',
 'Visual acuity and eye examination, with trachoma grading.',
 'any', NULL, NULL,
 '[{"key":"va_right","label":"Visual acuity, right eye (e.g. 6/18)","type":"text","required":true},{"key":"va_left","label":"Visual acuity, left eye","type":"text","required":true},{"key":"pinhole_improves","label":"Pinhole improves vision","type":"boolean"},{"key":"near_vision","label":"Near vision","type":"text"},{"key":"complaint","label":"Complaint","type":"multi","options":["red_eye","painful_eye","reduced_vision","discharge","itching","injury"]},{"key":"lids_conjunctiva","label":"Lids and conjunctiva","type":"text"},{"key":"cornea","label":"Cornea","type":"text"},{"key":"lens","label":"Lens","type":"choice","options":["clear","early_cataract","mature_cataract"]},{"key":"trachoma_signs","label":"Trachoma signs (WHO simplified grading)","type":"multi","options":["tf","ti","ts","tt","co","none"]},{"key":"iop_mmhg","label":"Intraocular pressure","type":"integer","unit":"mmHg","min":0,"max":80},{"key":"fundus","label":"Fundus","type":"text"}]',
 230, 'eye', ARRAY['icd11', 'who_trachoma_grading']::text[]),

('surgery_preop', 'Pre-operative assessment', 'service',
 'Fitness for surgery and the sign-in part of the WHO Surgical Safety Checklist.',
 'any', NULL, NULL,
 '[{"key":"planned_procedure","label":"Planned procedure","type":"text","required":true},{"key":"asa_class","label":"ASA physical status","type":"choice","options":["i","ii","iii","iv","v","vi"],"required":true},{"key":"asa_emergency","label":"Emergency (E)","type":"boolean"},{"key":"mallampati","label":"Airway (Mallampati)","type":"choice","options":["i","ii","iii","iv"]},{"key":"fasting_since","label":"Fasting since","type":"text"},{"key":"haemoglobin","label":"Haemoglobin","type":"number","unit":"g/dL","min":2,"max":25},{"key":"blood_crossmatched","label":"Blood grouped and cross-matched","type":"boolean"},{"key":"sign_in","label":"Sign in (before anaesthesia)","type":"multi","options":["identity_confirmed","site_marked","consent_signed","anaesthesia_check_done","pulse_oximeter_on","allergies_known","airway_risk_reviewed","blood_loss_risk_reviewed"],"required":true}]',
 240, 'surgery', ARRAY['asa_ps', 'who_ssc']::text[]),

('minor_procedure', 'Minor procedures and wound care', 'service',
 'Wound assessment and minor procedures.',
 'any', NULL, NULL,
 '[{"key":"site","label":"Site","type":"text","required":true},{"key":"wound_type","label":"Type","type":"choice","options":["laceration","abscess","burn","ulcer","post_operative"],"required":true},{"key":"size","label":"Size (cm)","type":"text"},{"key":"infection_signs","label":"Signs of infection","type":"multi","options":["redness","swelling","pus","odour","fever","none"]},{"key":"done","label":"Done","type":"multi","options":["cleaning","suturing","incision_and_drainage","debridement","dressing"],"required":true},{"key":"tetanus","label":"Tetanus (Td)","type":"choice","options":["given","up_to_date","not_given"]},{"key":"review_date","label":"Review date","type":"date"}]',
 250, 'surgery', ARRAY['zm_stg_eml_2020']::text[]),

('cervical_screening', 'Cervical screening (screen and treat)', 'service',
 'Screening for cervical pre-cancer with VIA or HPV testing and same-day treatment.',
 'female', 15, NULL,
 '[{"key":"screening_type","label":"Screening","type":"choice","options":["first_time","rescreen","post_treatment_follow_up"],"required":true},{"key":"hiv_status","label":"HIV status","type":"choice","options":["unknown","negative","positive"]},{"key":"hpv_test","label":"HPV test","type":"choice","options":["not_done","positive","negative"]},{"key":"via_result","label":"VIA result","type":"choice","options":["negative","positive_eligible_for_ablation","positive_not_eligible","suspected_cancer","not_done"],"required":true},{"key":"treatment","label":"Treatment","type":"choice","options":["none","thermal_ablation","cryotherapy","leep","referred"],"required":true},{"key":"same_day","label":"Treated the same day","type":"boolean"},{"key":"next_screening","label":"Next screening","type":"date"}]',
 260, 'cervical', ARRAY['who_cervical_2021', 'zm_ccpp']::text[]),

('sti', 'STI syndromic management', 'service',
 'Syndromic management of sexually transmitted infections with partner notification.',
 'any', 10, NULL,
 '[{"key":"syndrome","label":"Syndrome","type":"multi","options":["urethral_discharge","vaginal_discharge","genital_ulcer","lower_abdominal_pain","scrotal_swelling","inguinal_bubo"],"required":true},{"key":"duration_days","label":"Duration","type":"integer","unit":"days","min":0,"max":365},{"key":"syphilis_test","label":"Syphilis (RPR / rapid)","type":"choice","options":["not_done","reactive","non_reactive"]},{"key":"hiv_test","label":"HIV test","type":"choice","options":["not_done","positive","negative","known_positive"]},{"key":"partner_slips","label":"Partner notification slips given","type":"integer","min":0,"max":20},{"key":"condoms_provided","label":"Condoms provided","type":"boolean"}]',
 270, 'sti', ARRAY['zm_stg_eml_2020']::text[])
ON CONFLICT (code) DO UPDATE SET
    name = EXCLUDED.name, category = EXCLUDED.category, description = EXCLUDED.description,
    sex = EXCLUDED.sex, min_age_years = EXCLUDED.min_age_years, max_age_years = EXCLUDED.max_age_years,
    fields = EXCLUDED.fields, sort_order = EXCLUDED.sort_order, service_group = EXCLUDED.service_group,
    standards = EXCLUDED.standards;
