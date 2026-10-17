# db/ — the PostgreSQL database

Everything about the database lives here: the schema, the business rules, the starter data, the tests for those rules, and the small Node scripts that apply them.

```
db/
├── migrations/          schema, applied in order, never edited once applied
│   ├── 001_foundation.sql
│   ├── 002_practitioners.sql
│   ├── 003_patients_and_records.sql
│   ├── 004_engagement.sql
│   ├── 005_rules.sql
│   ├── 006_booking_rules.sql
│   ├── 007_assessment_and_file_access.sql
│   ├── 008_patient_numbers.sql  provinces/districts/towns and patient numbers
│   ├── 009_document_checks.sql  scans and council checks of health workers' documents
│   ├── 010_opd_record_card.sql  the OPD Patient Record Card (adult and paediatric)
│   └── 011_practitioner_photo_and_email.sql  health workers' photos; email required
├── seeds/
│   ├── 001_reference_data.sql   cadres, equipment checklist, pledge texts
│   ├── 002_assessment_modules.sql  SmartCare-style assessment modules (drafts)
│   └── 003_locations.sql        10 provinces, 116 districts, known NRC district codes
├── tests/
│   └── rules_test.sql           proves every rule in 005_rules.sql (runs on the empty test database)
├── migrate.js           migration runner (npm run db:migrate / db:seed / db:status / db:reset)
├── run-tests.js         rebuilds the test database and runs db/tests/*.sql (npm run db:test)
└── pool.js              shared connection pool used by the API
```

## The migrations

| File | What it creates |
| --- | --- |
| `001_foundation.sql` | Extensions (`pgcrypto` for UUIDs, `citext` for case-insensitive email, `earthdistance` for distance search). Shared types: `user_role`, `account_status`, `review_status`, `sex`. Tables `users`, `notifications`, `audit_log`. The audit log trigger that blocks UPDATE and DELETE. |
| `002_practitioners.sql` | `cadres` (each linked to its council, NMCZ or HPCZ), `facilities`, `practitioner_profiles`, `credentials`, `pledge_versions` and `pledge_signatures`, `equipment_items`, `equipment_requirements`, `practitioner_equipment`, `availability_slots`. |
| `003_patients_and_records.sql` | `patients`, `patient_guardians`, `patient_files`, `bookings`, `consents`, and the clinical record: `encounters`, `vitals`, `diagnoses` (ICD-11 and ICD-10), `stg_links`, `encounter_attachments`, `encounter_amendments`. |
| `004_engagement.sql` | `messages` (chat, always tied to a booking), `location_shares`, `safety_contacts`, `sos_alerts`, `payments`, `reviews`, `complaints`. |
| `005_rules.sql` | The business rules as SQL functions, a view and triggers. See below. |
| `006_booking_rules.sql` | Booking lifecycle and consent rules, and `practitioner_free_slots`. See below. |
| `008_patient_numbers.sql` | Locations: `provinces`, `districts` (with `nrc_code`, the two-digit district code used on NRCs), `towns` (grown as people name them), and `patients.district_id` / `town_id`. Patient numbers such as `HC000001-64`: `HC`, a six-digit national count (so every number is unique on its own), and the home district's NRC code (`-64` = Chingola). See *Patient numbers* below. |
| `011_practitioner_photo_and_email.sql` | `practitioner_profiles.photo_pending_path`: a new photo waits for a verifier while patients keep seeing the approved `photo_path`. Approving a profile needs a photo and an email, and approves the photo with it. Health-worker accounts must have an email (on registration, and it cannot be removed). |
| `010_opd_record_card.sql` | The OPD Patient Record Card as the standard assessment for general patients: `vitals.glucose_test` (RBS/FBS) and `vitals.malaria_rdt`; `encounters.patient_details` (address, chief, district, religion, next of kin), `encounters.examination_notes`, `encounters.outcome` (admitted to ward, final/unconfirmed diagnosis on discharge or death). The header comment maps every line of the card to where it is stored. |
| `009_document_checks.sql` | `credential_checks`: every automatic scan of a document (what was read and whether it matches the profile) and every check with the council (automatic register check, or recorded by a reviewer with method and reference). Kept permanently. `credentials.approval_basis`: a practising licence can only be approved as `council` (needs a council check saying valid) or `document` (the reviewer examined it). |
| `007_assessment_and_file_access.sql` | Access requests, consent only by approving a request, WHO ETAT triage, administrator access, share links, SmartCare-style assessment structure (vitals additions, histories, modules). See below. |

## The rules (005_rules.sql)

These run inside PostgreSQL, so even a bug in the API cannot get around them.

| Name | Kind | What it does |
| --- | --- | --- |
| `practitioner_has_current_licence(id)` | function | True if an approved practising licence is in date. |
| `practitioner_has_current_pledge(id)` | function | True if the newest **active** pledge for the practitioner's council is signed. No active pledge means nobody under that council can be approved. |
| `practitioner_equipment_ready(id)` | function | True if every **essential** item for the cadre is approved and in date. |
| `practitioner_is_approved(id)` | function | Account active + profile verified + licence + pledge. |
| `practitioner_is_bookable(id)` | function | Approved **and** equipment ready. |
| `practitioner_readiness` | view | One row per practitioner with all of the above as columns. The API reads this for the "what do I still need to do?" list. |
| `nearby_practitioners(lat, lng, radius, cadre, home)` | function | Search. Returns bookable practitioners only, position rounded to about 1 km, no phone number. |
| `can_access_patient_file(practitioner, patient)` | function | Approved practitioner **and** an active consent from the patient. |
| `bookings_bookable` | trigger | A booking can only be made with a bookable practitioner. Overlapping bookings are blocked by an exclusion constraint. |
| `encounters_guard`, `vitals_guard`, `diagnoses_guard`, `attachments_guard` | triggers | Writing to a patient file needs access; a **signed** encounter and everything attached to it can never change. |
| `amendments_append_only` | trigger | Corrections can be added, never edited or deleted. |
| `expire_lapsed_approvals()` | function | Run hourly by the API: marks expired licences and equipment as `expired`. |
| `purge_finished_location_shares()` | function | Run hourly by the API: deletes live GPS positions once a visit is over. |

## Booking and consent rules (006_booking_rules.sql)

```
requested ──► confirmed ──► in_progress ──► completed
    │             │  └────► no_show
    └──► cancelled ◄┘
```

| Name | Kind | What it does |
| --- | --- | --- |
| `bookings_lifecycle` | trigger | Allows only the moves above. **Confirmed** needs the practitioner to still be bookable, **in progress** needs a check-in, **completed** needs a check-out, and **cancelled** needs a reason and who cancelled. Completed, cancelled and no-show are final. Patient, practitioner, type and time can never change, and bookings are never deleted. |
| `consents_guard` | trigger | Only the patient's own account or a registered guardian can give consent, only to an approved practitioner. A single-visit consent must point at an open booking between the same two people. The only change allowed is withdrawing, once. Consents are never deleted. |
| `consents_one_ongoing`, `consents_one_per_booking` | unique indexes | One live ongoing consent per patient and practitioner, and one live single-visit consent per booking. |
| `practitioner_free_slots(id, day)` | function | Turns weekly availability (stored in Zambian local time) into real start and end times for one day, skipping past times and live bookings. The API only accepts bookings at one of these exact times. |

## Assessment and file access (007_assessment_and_file_access.sql)

| Name | Kind | What it does |
| --- | --- | --- |
| `file_access_requests` + `file_access_requests_guard` | table + trigger | A practitioner asks from an open booking with the patient, with a reason. One pending request per booking. A request is decided once (approved, which must point at the consent it created, or declined) and is never deleted. |
| `consents_guard` (replaced) | trigger | As before, **plus**: a consent can only be created while the practitioner has a pending request from this patient, so it can only come from approving that request. |
| `triage_assessments` | table | One WHO ETAT triage per encounter: each sign as yes/no, plus AVPU. |
| `triage_calculate()` | trigger | Works out `category`, `emergency_signs` and `priority_signs` from the signs and the child's age every time the row is written. It refuses patients aged `etat_max_age_years()` (15) or more. |
| `encounter_children_guard()` (replaced) | trigger | Vitals, triage and diagnoses: locked once the encounter is signed **and** writable only while the author still has the patient's authorisation. |
| `is_active_admin(id)` | function | Used to let administrators share any file. |
| `file_shares` + `file_shares_guard` | table + trigger | Share links. Only the SHA-256 of the token is stored. Created by the patient or guardian (by their own request or for a referral) or by an administrator (any reason). Always expires (90 days at most) and has a view limit. Only views and revoking change a row; never deleted. |
| `assessment_modules` | table | SmartCare-style modules and their fields as data. |
| `vitals` (added columns) | columns | MUAC, head and abdominal circumference, pain score (0–10), who recorded it. |
| `encounters` (added columns) | columns | `module_code`, `histories` (incl. Obs & Gynae, paediatric), `module_data`, `investigations`, `medications`, `referral`. |

## How the migration runner works (migrate.js)

1. Takes a PostgreSQL advisory lock so two runners can't run at once.
2. Creates `schema_migrations` if needed. It stores each applied file's name and a SHA-256 checksum.
3. For each `.sql` file not yet applied, in name order: runs it inside a transaction and records it. If the file fails, the transaction rolls back and the database is unchanged.
4. If an already-applied file has been edited, its checksum no longer matches and the runner stops with an error.

**To change the schema, add a new file** (`006_something.sql`). Never edit an applied one.

## Commands

| Command | What it does |
| --- | --- |
| `npm run db:migrate` | Apply new migrations |
| `npm run db:seed` | Load or refresh reference data (safe to repeat) |
| `npm run db:status` | List applied and pending migrations |
| `npm run db:test` | Rebuild the **test** database (`TEST_DATABASE_URL`) and run `db/tests/*.sql` on it. Your development data is not touched. Needs `psql` |
| `npm run db:reset` | **Development only**: drop everything, migrate and seed again |

## Using the pool in code

```js
const pool = require('../../db/pool');
const { rows } = await pool.query('SELECT * FROM cadres WHERE code = $1', [code]);
```

Always pass values as `$1, $2…` parameters. Never build SQL by joining strings: that is how SQL injection happens.

## Patient numbers (008_patient_numbers.sql)

Format: `HC` + six digits + `-` + district NRC code, for example **`HC000001-64`** (Chingola).

- The six digits come from one national sequence, so the number is unique even without the suffix. After `HC999999` it simply grows (`HC1000000-64`).
- The suffix is the two-digit district code printed on NRCs (first digit = province, second = district), taken from the district the patient chose when signing up.
- **Only codes confirmed from reliable sources are loaded** (`seeds/003_locations.sql`): Lusaka `11`, Ndola `61`, Chingola `64`, Mongu `82`. No complete official list is published online, so the rest must be entered by an administrator from the Department of National Registration, Passport and Citizenship's list: `PUT /api/admin/districts/:id` with `{"nrc_code": "NN"}`.
- A patient in a district whose code is not entered yet gets **`-00`**. When the code is entered, the database changes those patients' `-00` to the code automatically. That is the only change ever allowed: otherwise a number can never be edited or reused, and a district code, once set, cannot be changed (two districts can't share a code either).
- A number is used up even if registration fails part-way, so there can be gaps in the sequence. That is normal.

Towns: there is no official national list, so `towns` starts empty. When a patient types a town that is not listed, it is added to that district (case and spaces are ignored when checking for duplicates) and offered to the next person.
