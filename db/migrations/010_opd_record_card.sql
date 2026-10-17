-- 010 The OPD Patient Record Card (adult and paediatric) as the standard assessment for
-- general patients. The card's sections, in order:
--
--   Observations/vitals    date, time of registration, BP, pulse, temperature, weight,
--                          RBS/FBS, RDT                                  -> vitals (+ 2 columns here)
--   Patient details        name, age, sex (from the patient's profile); address, chief,
--                          district, religion, next of kin and their address
--                                                                        -> encounters.patient_details
--   Medical history        chief complaints, history of presenting complaints, review of
--                          systems (CVS, RS, GIT, GUT, MS, CNS), then
--                            adult:  LMP, past medical, drug, family, social history
--                            child:  birth/neonatal history, immunisation ticks, past medical,
--                                    drug and family history                -> encounters.histories
--   On examination                                                       -> encounters.examination_notes
--   Provisional diagnosis                                                -> diagnoses (certainty 'working')
--   Laboratory investigations                                            -> encounters.investigations
--   Management                                                           -> encounters.plan, medications
--   Diagnosis box          OPD diagnosis (the primary diagnosis), admitted to ward,
--                          final / unconfirmed diagnosis on discharge or death
--                                                                        -> encounters.outcome
--   Staff, sign, time      the practitioner and the signing time
--
-- The card's letterhead (coat of arms, Ministry of Health, hospital name) is not used.

-- RBS/FBS: which glucose test the value is from. RDT: the malaria rapid test result.
ALTER TABLE vitals
    ADD COLUMN glucose_test varchar(3)  CHECK (glucose_test IN ('rbs', 'fbs')),
    ADD COLUMN malaria_rdt  varchar(10) CHECK (malaria_rdt IN ('positive', 'negative', 'invalid', 'not_done'));

ALTER TABLE encounters
    -- Patient details as written on the card at this visit:
    -- { address, chief, district, religion, next_of_kin_name, next_of_kin_address }
    ADD COLUMN patient_details   jsonb NOT NULL DEFAULT '{}',
    -- "On examination", in the practitioner's words
    ADD COLUMN examination_notes text,
    -- The card's diagnosis box: { admitted_to_ward, final_diagnosis, unconfirmed_diagnosis }
    ADD COLUMN outcome           jsonb NOT NULL DEFAULT '{}';

-- The general OPD module is the record card
UPDATE assessment_modules
   SET name = 'OPD Patient Record Card',
       description = 'Standard assessment for general patients: the adult card from 15 years, the paediatric card under 15.'
 WHERE code = 'opd';
