# Reference documents

Every guideline, law, classification, tool and form that Healthcare Connect follows, in one place.
The assessment formats (Services menu), the medicines formulary, triage, diagnosis coding,
prescribing and dispensing are all built from these documents, so anyone checking the system can
look up where each part comes from.

- **`files/`** holds a copy of each document, named by its code (for example `files/zm_stg_eml_2020.pdf`).
- **`sources.json`** lists every document: title, publisher, year, where to get it and what in the system uses it.
- The same list is in the database (`reference_documents`, seeded by `db/seeds/006_reference_documents.sql`)
  and served at `GET /api/reference/documents`. Each assessment module lists the documents it follows
  in `assessment_modules.standards`; the app shows them on the Services menu and on each record card.

## Getting the documents

1. Run `npm run references:fetch`. It downloads every document that has a direct PDF link (marked
   **auto** below) into `files/`, skips what is already there, and lists the rest.
2. For the rest, open the link, download the PDF and save it in `files/` under the name shown.
3. Documents marked *Ask the Ministry of Health* are not published online (or not reliably): get the
   current edition from the MoH programme unit, scan paper forms (OPD card, ANC card, Under-Five card),
   and save them in `files/` under the name shown.

Check each document is the **current edition** before relying on it, and when one changes, update the
module fields or formulary that depend on it (see *Used for*), then update the edition in
`db/seeds/006_reference_documents.sql` and `sources.json`.

Copyright stays with each publisher. WHO documents are usually under CC BY-NC-SA 3.0 IGO; Zambian laws
and Ministry of Health guidelines are public documents. Keep these copies for reference inside the
project; do not republish them.

## The documents

### Guidelines

| Code | Document | Publisher, year | Get it | Saved as | Used for |
| --- | --- | --- | --- | --- | --- |
| `zm_stg_eml_2020` | Standard Treatment Guidelines, Essential Medicines List and Essential Laboratory Supplies List for Zambia | Ministry of Health, Zambia, 2020 | [link](https://www.policyvault.africa/policy/zambia-standard-treatment-guidelines-2020/) · auto | `files/zm_stg_eml_2020.pdf` | Treatment plans in every assessment; the medicines formulary (db/seeds/005_formulary.sql); stg_links. Modules: `opd`, `antenatal`, `imnci`, `paeds_emergency`, `adult_emergency`, `labour_delivery`, `postnatal`, `hiv_art`, `tb_treatment`, `ncd`, `minor_procedure`, `sti`. |
| `who_etat` | Paediatric emergency triage, assessment and treatment: care of critically-ill children | World Health Organization, 2016 | [link](https://www.who.int/publications/i/item/9789241510219) | `files/who_etat.pdf` | Triage of children (triage_assessments, migration 007) and the Paeds emergency module. Modules: `opd`, `imnci`, `paeds_emergency`. |
| `who_imci` | Integrated Management of Childhood Illness (IMCI) chart booklet | World Health Organization, 2014 | [link](https://apo.who.int/publications/i/item/9789241506823) | `files/who_imci.pdf` | Paeds sick-child (IMNCI) and newborn modules. Replace with Zambia's own IMNCI chart booklet when you have it. Modules: `imnci`, `newborn`. |
| `who_anc_2016` | WHO recommendations on antenatal care for a positive pregnancy experience | World Health Organization, 2016 | [link](https://www.who.int/publications/i/item/9789241549912) · auto | `files/who_anc_2016.pdf` | Antenatal module. Modules: `antenatal`. |
| `who_lcg_2020` | WHO labour care guide: user's manual | World Health Organization, 2020 | [link](https://www.who.int/publications/i/item/9789240017566) | `files/who_lcg_2020.pdf` | Labour and delivery module. Modules: `labour_delivery`. |
| `who_pnc_2022` | WHO recommendations on maternal and newborn care for a positive postnatal experience | World Health Organization, 2022 | [link](https://www.who.int/publications/i/item/9789240045989) | `files/who_pnc_2022.pdf` | Postnatal and newborn modules. Modules: `postnatal`, `newborn`. |
| `who_preterm_lbw_2022` | WHO recommendations for care of the preterm or low-birth-weight infant | World Health Organization, 2022 | [link](https://www.who.int/publications/i/item/9789240058262) | `files/who_preterm_lbw_2022.pdf` | Newborn module (kangaroo mother care), labour and delivery. Modules: `labour_delivery`, `newborn`. |
| `zm_epi` | Zambia national immunisation schedule (Expanded Programme on Immunization) | Ministry of Health, Zambia | [link](https://www.unicef.org/zambia/press-releases/zambia-launches-malaria-vaccine-protect-over-half-million-children) | `files/zm_epi.pdf` | Immunisation ticks on the paediatric card and the under-five module. Get the current schedule from the MoH EPI unit (malaria vaccine added 2025). Modules: `under_five`. |
| `zm_imam` | National guidelines for the integrated management of acute malnutrition (IMAM) | Ministry of Health / National Food and Nutrition Commission, Zambia | Ask the Ministry of Health | `files/zm_imam.pdf` | Nutrition (IMAM) module. Obtain from the MoH nutrition unit. Modules: `imam`. |
| `who_mec_2025` | Medical eligibility criteria for contraceptive use, sixth edition | World Health Organization, 2025 | [link](https://www.who.int/publications/i/item/9789240115583) | `files/who_mec_2025.pdf` | Family planning module. Modules: `family_planning`. |
| `zm_fp_guidelines` | Zambia family planning guidelines and protocols | Ministry of Health, Zambia | Ask the Ministry of Health | `files/zm_fp_guidelines.pdf` | Family planning module. Obtain from MoH. Modules: `family_planning`. |
| `zm_hiv_consolidated` | Zambia Consolidated Guidelines for Treatment and Prevention of HIV Infection (August 2022 (an overview of the 2023 update exists)) | Ministry of Health, Zambia, 2022 | [link](https://www.prepwatch.org/resources/overview-of-the-2023-zambia-consolidated-guidelines-for-treatment-and-prevention-of-hiv/) · auto | `files/zm_hiv_consolidated.pdf` | ART clinic module; antiretrovirals in the formulary. Check for the latest edition with MoH. Modules: `hiv_art`. |
| `zm_tb_manual` | Tuberculosis Manual for Zambia | Ministry of Health, Zambia | [link](https://www.afro.who.int/sites/default/files/2019-06/4%20%20Tuberculosis%20Manual%20for%20Zambia_Final.pdf) · auto | `files/zm_tb_manual.pdf` | TB screening and TB treatment modules; anti-TB medicines. Modules: `tb_screening`, `tb_treatment`. |
| `zm_drtb_2018` | Guidelines for the programmatic management of drug-resistant TB in Zambia, third edition | Ministry of Health, Zambia, 2018 | [link](https://afro.who.int/publications/guidelines-programmatic-management-drug-resistant-tb-zambia-third-edition) | `files/zm_drtb_2018.pdf` | TB treatment module (RIF-resistant results). Modules: `tb_screening`, `tb_treatment`. |
| `who_pen_2020` | WHO package of essential noncommunicable (PEN) disease interventions for primary health care | World Health Organization, 2020 | [link](https://www.who.int/publications/i/item/9789240009226) | `files/who_pen_2020.pdf` | Hypertension and diabetes module (CVD risk). Modules: `ncd`. |
| `who_mhgap` | mhGAP Intervention Guide, version 2.0 (2.0) | World Health Organization, 2016 | [link](https://www.who.int/publications/i/item/9789241549790) · auto | `files/who_mhgap.pdf` | Mental health module. Modules: `mental_health`. |
| `who_oral_survey_2013` | Oral health surveys: basic methods, 5th edition | World Health Organization, 2013 | [link](https://www.who.int/publications/i/item/9789241548649) | `files/who_oral_survey_2013.pdf` | Dental module (DMFT). Modules: `dental`. |
| `who_cervical_2021` | WHO guideline for screening and treatment of cervical pre-cancer lesions for cervical cancer prevention, second edition | World Health Organization, 2021 | [link](https://www.who.int/publications/i/item/9789240030824) | `files/who_cervical_2021.pdf` | Cervical screening module. Modules: `cervical_screening`. |
| `zm_ccpp` | Zambia Cervical Cancer Prevention Programme guidelines | Ministry of Health, Zambia | Ask the Ministry of Health | `files/zm_ccpp.pdf` | Cervical screening module. Obtain from MoH. Modules: `cervical_screening`. |

### Laws

| Code | Document | Publisher, year | Get it | Saved as | Used for |
| --- | --- | --- | --- | --- | --- |
| `zm_mental_health_act_2019` | Mental Health Act No. 6 of 2019 | Parliament of Zambia, 2019 | [link](https://zambialii.org/akn/zm/act/2019/6) · auto | `files/zm_mental_health_act_2019.pdf` | Mental health module (admission status). Modules: `mental_health`. |
| `zm_masa_2013` | Medicines and Allied Substances Act No. 3 of 2013 | Parliament of Zambia, 2013 | [link](https://www.parliament.gov.zm/node/3091) · auto | `files/zm_masa_2013.pdf` | Prescribing and dispensing (who may dispense, controlled medicines, records). |
| `zm_health_professions_act_2009` | Health Professions Act No. 24 of 2009 | Parliament of Zambia, 2009 | [link](https://zambialii.org/akn/zm/act/2009/24) | `files/zm_health_professions_act_2009.pdf` | HPCZ registration of doctors, clinical officers, physiotherapists, pharmacists; HPCZ pledge. Modules: `physio`. |
| `zm_nurses_midwives_act_2019` | Nurses and Midwives Act No. 10 of 2019 | Parliament of Zambia, 2019 | [link](https://zambialii.org/akn/zm/act/2019/10) | `files/zm_nurses_midwives_act_2019.pdf` | NMCZ registration of nurses and midwives; NMCZ pledge. |
| `zm_data_protection_act_2021` | Data Protection Act No. 3 of 2021 | Parliament of Zambia, 2021 | [link](https://zambialii.org/akn/zm/act/2021/3) | `files/zm_data_protection_act_2021.pdf` | Patient-held files, consent, sharing, audit log, administrator access (to be checked with a lawyer). |

### Classifications

| Code | Document | Publisher, year | Get it | Saved as | Used for |
| --- | --- | --- | --- | --- | --- |
| `icd11` | International Classification of Diseases, 11th Revision (ICD-11) | World Health Organization | [link](https://icd.who.int/browse/latest-release/mms/en) | `files/icd11.pdf` | Diagnosis codes (diagnoses.icd11_code); visual impairment categories in the eye module. Modules: `opd`, `eye`. |
| `icd10` | International Classification of Diseases, 10th Revision (ICD-10) | World Health Organization, 2019 | [link](https://icd.who.int/browse10/2019/en) | `files/icd10.pdf` | Diagnosis codes for national reporting (diagnoses.icd10_code). Modules: `opd`. |
| `asa_ps` | ASA Physical Status Classification System (last amended 2020) | American Society of Anesthesiologists, 2020 | [link](https://www.asahq.org/standards-and-practice-parameters/statement-on-asa-physical-status-classification-system) | `files/asa_ps.pdf` | Pre-operative assessment module. Modules: `surgery_preop`. |

### Tools and job aids

| Code | Document | Publisher, year | Get it | Saved as | Used for |
| --- | --- | --- | --- | --- | --- |
| `smartcare_pro` | SmartCare Pro electronic health record (service modules) | Ministry of Health, Zambia | Ask the Ministry of Health | `files/smartcare_pro.pdf` | Structure of the assessment and the programme modules (migration 007). Modules: `opd`. |
| `who_growth` | WHO Child Growth Standards | World Health Organization, 2006 | [link](https://www.who.int/tools/child-growth-standards) | `files/who_growth.pdf` | Under-five and nutrition modules. Modules: `under_five`, `imam`. |
| `who_trachoma_grading` | WHO simplified trachoma grading system | World Health Organization | Ask the Ministry of Health | `files/who_trachoma_grading.pdf` | Eye module (TF, TI, TS, TT, CO). Obtain the current card from WHO. Modules: `eye`. |
| `who_ssc` | WHO Surgical Safety Checklist | World Health Organization, 2009 | Ask the Ministry of Health | `files/who_ssc.pdf` | Pre-operative assessment module (sign in). Obtain from WHO. Modules: `surgery_preop`. |
| `abcde_gcs` | ABCDE primary survey and Glasgow Coma Scale | Standard emergency care practice | [link](https://www.glasgowcomascale.org/) | `files/abcde_gcs.pdf` | Adult emergency module. Choose and record an adult triage scale (e.g. SATS) before adult emergency use. Modules: `adult_emergency`. |

### Ministry of Health forms

| Code | Document | Publisher, year | Get it | Saved as | Used for |
| --- | --- | --- | --- | --- | --- |
| `zm_opd_card` | OPD Patient Record Card (adult and paediatric) | Ministry of Health, Zambia | Ask the Ministry of Health | `files/zm_opd_card.pdf` | The OPD assessment (migration 010, app/src/app/work/assessment/[id].tsx). Keep a scan of the paper cards here. Modules: `opd`. |
| `zm_anc_card` | Antenatal card (mother's record) | Ministry of Health, Zambia | Ask the Ministry of Health | `files/zm_anc_card.pdf` | Antenatal module. Keep a scan here. Modules: `antenatal`. |
| `zm_under5_card` | Under-Five Card (child health card) | Ministry of Health, Zambia | Ask the Ministry of Health | `files/zm_under5_card.pdf` | Under-five module. Keep a scan here. Modules: `under_five`. |

## Still to confirm

- **Zambia IMNCI chart booklet**: the module follows the WHO IMCI chart booklet; replace it with Zambia's adapted booklet.
- **HIV guidelines**: the PDF on file is the August 2022 edition; an overview of a 2023 update exists. Get the latest from MoH.
- **Adult triage**: no adult triage scale is chosen yet (for example SATS). Choose one before adult emergency use.
- **HPCZ pledge**: still a draft, so HPCZ cadres (doctors, clinical officers, physiotherapists, pharmacists) cannot be approved yet.
- **Formulary**: `db/seeds/005_formulary.sql` was written to follow the 2020 Essential Medicines List. A pharmacist should check it line by line against the current list and the ZAMRA register, including which medicines are controlled.
