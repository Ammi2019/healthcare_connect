# Healthcare Connect

A website and app where verified health workers register their credentials, and patients find them, book them and have each visit documented in a patient file.

The full requirements are in the "Healthcare Worker Connect — System Requirements & Capabilities" doc. This repository starts with the **database**.

## Project map

```
healthcare_connect/
├── db/        PostgreSQL schema, business rules, seeds and rule tests   → db/README.md
├── src/       the REST API (Node.js + Express 5)                        → src/README.md
├── test/      unit tests and the end-to-end API test                    → test/README.md
├── scripts/   create the first admin, generate secrets, demo data       → scripts/README.md
├── docs/      code walkthrough, administrator guide                      → docs/ADMIN_GUIDE.md
├── docs/references/  every guideline, law and form the system follows   → docs/references/README.md
├── app/       the mobile and web app (React Native + Expo)              → app/README.md
├── docs/      CODE_WALKTHROUGH.md: a guided tour of the code
├── .env.example   copy to .env and fill in
└── uploads/   uploaded documents (created automatically, private, not in git)
```

**Try it quickly:** `npm run db:reset && npm run demo:data && npm run dev`, then start the app (see [app/README.md](app/README.md)) and sign in as patient `0961000001` / `Demo-pass-123` (nurse `0971000001`, pharmacist `0971000004`; the demo prints a prescription number to dispense).

**New to the code?** Start with [docs/CODE_WALKTHROUGH.md](docs/CODE_WALKTHROUGH.md). It follows a nurse from sign-up to being bookable and explains each file on the way.

## 1. Install PostgreSQL (once)

1. Download **Postgres.app** from https://postgresapp.com, drag it to Applications, open it and click **Initialize**.
2. Let Terminal find the `psql` and `createdb` commands:

   ```
   sudo mkdir -p /etc/paths.d
   echo /Applications/Postgres.app/Contents/Versions/latest/bin | sudo tee /etc/paths.d/postgresapp
   ```

   Close Terminal and open a new window.
3. Create the database:

   ```
   createdb healthcare_connect
   ```

## 2. Set up the project

```
cd ~/healthcare_connect
npm install
cp .env.example .env
```

Open `.env` and replace `YOUR_MAC_USERNAME` with your Mac username (run `whoami` to see it).

## 3. Build the database

```
npm run db:migrate   # create all tables, rules and functions
npm run db:seed      # load cadres, equipment checklist and pledges
npm run db:test      # check every rule works (on the separate test database)
```

Other commands:

| Command | What it does |
| --- | --- |
| `npm run db:status` | Shows which migrations have been applied |
| `npm run db:reset` | Development only: deletes everything and rebuilds |

To change the database later, **add a new file** such as `db/migrations/006_add_xyz.sql`. Never edit a migration that has already been applied: the runner will refuse to continue.

## 4. Run the API

```
npm install                 # once, to get the new API packages
npm run admin:create -- --email you@example.com --password 'choose-a-long-password-1'
npm run dev                 # starts http://localhost:4000 and restarts when you save
```

Your `.env` already has `JWT_SECRET` and `DATA_ENCRYPTION_KEY`. To make new ones, run `npm run secrets`.
**Never change `DATA_ENCRYPTION_KEY` once real data exists**: stored national ID numbers would become unreadable.

Check it works: open http://localhost:4000/api/health.

### Test the API

```
npm test                    # fast checks, no database needed
createdb healthcare_connect_test
npm run test:api            # full journey against a real PostgreSQL test database (wiped each run)
```

### Endpoints

Send `Authorization: Bearer <token>` (from register or login) on every endpoint marked with a role.
Errors always look like `{ "error": "message", "details": { "field": "problem" } }`.

| Area | Method and path | Who |
| --- | --- | --- |
| Health | `GET /api/health` | anyone |
| Sign up | `POST /api/auth/register/patient` (needs `sex`: female or male, and `date_of_birth`), `POST /api/auth/register/practitioner` (**email required**) | anyone |
| Sign in | `POST /api/auth/login` `{ identifier: phone or email, password }` | anyone |
| My account | `GET /api/auth/me`, `POST /api/auth/password`, `GET /api/auth/notifications` | signed in |
| Reference | `GET /api/reference/cadres`, `/cadres/:code/equipment`, `/pledges/:regulator` | anyone |
| Profile | `GET` / `PUT /api/practitioner/profile`, `GET /api/practitioner/readiness`, `PUT /api/practitioner/photo` (JPEG or PNG; waits for a verifier), `GET /api/practitioner/photo` | practitioner |
| Email | `PUT /api/auth/email` `{email}` (health workers cannot remove theirs) | signed in |
| Documents | `GET` / `POST /api/practitioner/credentials` (file upload), `GET /credentials/:id/file` | practitioner |
| Pledge | `GET /api/practitioner/pledge`, `POST /api/practitioner/pledge/sign` | practitioner |
| Equipment | `GET /api/practitioner/equipment`, `PUT /api/practitioner/equipment/:itemId` (photo upload) | practitioner |
| Availability | `GET` / `PUT /api/practitioner/availability` | practitioner |
| Review queue | `GET /api/verification/queue`, `GET /api/verification/practitioners/:id` | verifier, admin |
| Decisions | `POST /api/verification/credentials/:id/review` (`basis` = `council` or `document` to approve a licence), `/equipment/:id/review`, `/practitioners/:id/review`, `/practitioners/:id/photo` (a new photo after approval) | verifier, admin |
| Document checks | `POST /api/verification/credentials/:id/scan` (read it again), `POST /api/verification/credentials/:id/council-check` (`{}` = ask the council register; `{method, outcome, reference}` = record what the council confirmed) | verifier, admin |
| Documents | `GET /api/verification/files/credential/:id`, `/files/equipment/:id` (audited) | verifier, admin |
| Search | `GET /api/practitioners/nearby?lat=&lng=&radius_km=&cadre=&home_visit=`, `GET /api/practitioners/:id`, `GET /api/practitioners/:id/photo` (approved photo) | anyone |
| Free times | `GET /api/practitioners/:id/slots?date=YYYY-MM-DD` (Zambian local time) | anyone |
| Bookings | `POST /api/bookings`, `GET /api/bookings?status=&when=upcoming\|past`, `GET /api/bookings/:id` | patient (or guardian), practitioner |
| Visit steps | `POST /api/bookings/:id/confirm`, `/check-in`, `/check-out`, `/no-show` | practitioner |
| Cancel | `POST /api/bookings/:id/cancel` `{ reason }` | patient or practitioner |
| Ask for the file | `POST /api/bookings/:id/request-access` `{ reason, scope? }` | practitioner |
| Consent | `GET /api/consents`, `POST /api/consents/:id/withdraw` | patient (or guardian); practitioners can list |
| My file (patient holds it) | `GET /api/my-file`, `/export`, `/access-log`; `GET /api/my-file/requests`, `POST …/requests/:id/approve` `{ scope? }`, `…/decline`; `GET` / `POST /api/my-file/shares`, `POST …/shares/:id/revoke` (add `?patient_id=` to act for a dependant) | patient (or guardian) |
| Assessment | `POST /api/encounters` `{ booking_id, module_code }`, `GET` / `PUT /api/encounters/:id`, `POST …/vitals`, `PUT …/triage`, `POST` / `DELETE …/diagnoses`, `POST …/sign`, `POST …/amendments` | practitioner (authorised by the patient) |
| Patient file | `GET` / `PUT /api/patients/:patientId/file` (health summary; a field sent empty is cleared), `PUT /api/patients/:patientId/details` (phone, address, landmarks, next of kin; not name, date of birth or sex) | practitioner (authorised by the patient) |
| Reference | `GET /api/reference/assessment-modules`, `GET /api/reference/triage`, `GET /api/reference/locations` (provinces with their districts), `GET /api/reference/districts/:id/towns` | anyone |
| Districts | `GET /api/admin/districts` (with patient counts), `PUT /api/admin/districts/:id` `{nrc_code}` to enter a district's NRC code | admin |
| Admin files | `GET /api/admin/patients?q=` (patient number such as `HC000001-64`, name or phone), `GET /api/admin/patients/:id/file`, `GET` / `POST /api/admin/patients/:id/shares`, `POST /api/admin/shares/:id/revoke` | admin |
| Share link | `GET /api/shared/:token` | anyone holding the link |
| Services menu | `GET /api/reference/services?sex=&age=` (groups and their services, marked as fitting the patient or not, with the documents each follows), `GET /api/reference/documents`, `GET /api/reference/formulary?q=&category=` | anyone |
| Prescribing | `POST /api/prescriptions` `{ encounter_id }` (the draft), `GET /api/prescriptions?encounter_id=`, `GET /api/prescriptions/:id`, `POST` / `PUT` / `DELETE …/items[/:itemId]`, `DELETE /api/prescriptions/:id` (draft), `POST …/sign` `{ password }`, `POST …/cancel` `{ reason }` | practitioner who wrote the assessment (authorised by the patient) |
| Dispensing | `GET /api/pharmacy/prescriptions/:number`, `POST /api/pharmacy/prescriptions/:number/dispense`, `GET /api/pharmacy/dispensings` | approved pharmacist or pharmacy technologist |
| Admin | `GET /api/admin/overview` (dashboard numbers), `POST /api/admin/staff`, `GET /api/admin/users`, `PATCH /api/admin/users/:id/status`, `GET /api/admin/audit?action=` | admin |

### How the API protects data

- Passwords are hashed with bcrypt. Sign-in uses signed tokens that expire after an hour, and suspension takes effect immediately, even for existing tokens.
- Each area checks the user's role on the server. The database rules above still apply underneath, so even an API bug cannot book an unverified practitioner or open a file without consent.
- National ID numbers are encrypted (AES-256-GCM) before they are stored. The practitioner sees them masked; only verifiers see them in full.
- Uploads must be PDF, JPEG or PNG, up to 10 MB, and the file content must match its type. Files get random names and are stored privately, never as public links.
- Sign-in, sign-up and search are rate limited. Sign-ins, document views, reviews and status changes are written to the audit log, which cannot be edited.
- Search shows only bookable practitioners, at about 1 km precision, with no phone number or exact location.

### Still to build

Chat, live location, SOS, payments, ratings and complaints (the database for these is ready); adding dependants (children) through the API.

### Checking health workers' documents

1. The health worker uploads a document: a PDF (for example the licence downloaded from the HPCZ portal) or a photo taken in the app.
2. The server **reads it automatically** (`src/lib/documentScan.js`): the text inside a PDF, or OCR of a photo (Tesseract, English, running inside the server, so nothing is sent to an outside service), plus any QR code. It compares what it read with the profile: **name, document number, council registration number, council, expiry date, still in date**. The worker sees the result straight away, so a wrong file or a typo can be fixed before review.
3. A **verifier or administrator** opens the document, sees the scan (what matched, what did not, the text that was read, the QR code and whether it points to a council website), and **checks with the council**:
   * **automatically**, through the council's register, once a council gives the platform access (`HPCZ_REGISTRY_URL` / `NMCZ_REGISTRY_URL`, `src/lib/councilRegistry.js`). Neither council offers this publicly today, so the check answers "not connected" and offers the council portal; or
   * **by hand**: checking the council portal, phoning, emailing or writing, then recording the method, the result and a reference.
4. To approve a practising licence the reviewer records the basis: **confirmed with the council** (needs a council check saying "valid") or **I examined the document**. The database enforces this (`009_document_checks.sql`). A scan never approves anything by itself: OCR makes mistakes and a good fake can contain the right words.

Every scan and council check is kept permanently (`credential_checks`), and every opening, scan, check and decision is in the audit log.

### Who can see a patient's file

| Who | How |
| --- | --- |
| The patient (or guardian) | Always. They can read it, download it, see every opening in their access log, and share it with a link. |
| A practitioner | Only after asking. From an open booking the practitioner sends a request with a reason; the patient approves (for that visit, or ongoing) or declines. The patient can withdraw access at any time. |
| An administrator | Any file, no reason needed, and can share it with anyone (owner's decision). Every view and share is in the audit log and the patient is notified. |
| Someone outside the platform | Only with a share link, which always has an expiry date (up to 90 days) and a view limit. |

### The standard assessment: the OPD Patient Record Card

General patients are assessed on the **OPD Patient Record Card**, copied from the paper cards (without their letterhead): the **adult card** from 15 years, the **paediatric card** under 15. The health worker fills it in, in the card's order:

1. **Record no.** (the patient number), date and time of registration
2. **Observations/vitals**: BP, pulse, temperature, weight, RBS/FBS, malaria RDT
3. **Patient details**: name, age, sex, address, chief, district, religion, next of kin and their address (filled in from the last visit and the patient's profile)
4. **Medical history**: chief complaints, history of presenting complaints, review of systems (CVS, RS, GIT, GUT, MS, CNS), then
   * adult: LMP (women), past medical, drug, family and social history
   * child: birth/neonatal history, the **immunisation ticks** (BCG + OPV 0 … Measles 18 months), past medical, drug and family history
5. **On examination**
6. **Provisional diagnosis** (in words; an ICD-10 code is optional and helps reporting)
7. **Laboratory investigations**
8. **Management** (and medicines)
9. The card's **diagnosis box**: OPD diagnosis, admitted to ward, final and unconfirmed diagnosis on discharge/death
10. **Staff**, signature and time

Children are also triaged with **WHO ETAT**; the database works out the category from the signs. Programme modules (Under Five, Antenatal, Family Planning, TB Screening) add their own fields to the card; they are data in `assessment_modules` (`db/seeds/002_assessment_modules.sql`). A card cannot be signed without the chief complaints, observations, examination findings, a provisional diagnosis and management (and triage for children). Once signed it never changes; corrections are added as amendments. The patient sees the same card in their file and in the PDF.

### The Services menu

The health worker starts a visit's record from the **Services** menu, laid out like the clinic's diagram: General Cases (Paeds, Adults), Emergency, Maternity (antenatal, labour and delivery, postnatal), Neonatal, Child health, Nutrition, Family planning, HIV/ART, TB, NCDs, Mental health, Physio, Dental, Eye, Surgery, Cervical screening, STI. Each service is an assessment module with its own fields, following the documents listed under it (WHO ETAT and IMCI, the WHO ANC model and Labour Care Guide, the Zambia HIV and TB guidelines, WHO PEN, mhGAP, the ASA classification and WHO Surgical Safety Checklist, and others). Services that do not fit the patient's age or sex are greyed out. The groups and modules are data (`db/seeds/004_services.sql`), and every document is listed in [docs/references](docs/references/README.md).

### Prescriptions and the pharmacy

1. From the record card the health worker opens **Prescription**, searches the formulary (`db/seeds/005_formulary.sql`: medicines available in Zambia in their standard formulations, following the Essential Medicines List) and adds each medicine with dose, frequency and duration. For tablets and capsules the quantity is worked out.
2. They sign with their password. The prescription gets its number, appears in the patient's file (and the patient is notified), and can be downloaded as a PDF by the prescriber or the patient.
3. At the pharmacy, the pharmacist enters the number and sees only that prescription and the patient's recorded allergies (the opening is audited). They do the four checks, record what was given (batch, expiry, register entry for controlled medicines, out of stock or substituted), and sign with their password. Part can be given now and the rest later on the same number. Each dispensing record can be downloaded as a PDF.

### How a booking works

1. The patient picks a free time from `GET /api/practitioners/:id/slots` and sends `POST /api/bookings`. A home visit needs a pinned location inside the practitioner's service area. Booking does not open the patient's file: the practitioner asks separately and the patient decides.
2. The practitioner sees the request with the patient's name, age and **distance only**, then confirms or declines.
3. Once confirmed, both sides see each other's phone number, and the practitioner sees the exact pin and landmarks. These stop being shown once the visit is closed.
4. The practitioner checks in (from 30 minutes before the start, with GPS for home visits) and checks out at the end. A no-show can be recorded from 15 minutes after the start.
5. Either side can cancel a requested or confirmed booking, with a reason. The time becomes free again straight away.

## What is in the database

| Area | Tables |
| --- | --- |
| Accounts | `users`, `notifications`, `audit_log` |
| Practitioners | `cadres`, `practitioner_profiles`, `credentials`, `facilities`, `facility_members`, `availability_slots` |
| Confidentiality pledge | `pledge_versions`, `pledge_signatures` |
| Equipment readiness | `equipment_items`, `equipment_requirements`, `practitioner_equipment` |
| Patients | `patients`, `patient_guardians`, `patient_files`, `consents` |
| Visits | `bookings`, `messages`, `location_shares`, `safety_contacts`, `sos_alerts` |
| Clinical record | `encounters`, `vitals`, `diagnoses`, `stg_links`, `encounter_attachments`, `encounter_amendments` |
| Money and feedback | `payments`, `reviews`, `complaints` |
| Services and standards | `service_groups`, `reference_documents`, `assessment_modules.service_group` / `.standards` |
| Medicines | `medicines`, `medicine_formulations`, `prescriptions`, `prescription_items`, `dispensings`, `dispensing_items` |

## Rules the database enforces

These are checked inside PostgreSQL, so a bug in the app cannot skip them. `db/tests/rules_test.sql` proves each one.

- A practitioner is **approved** only with an active account, a verified profile, an approved practising licence that is in date, and a signed confidentiality pledge for their council (current version).
- A health worker must have an **email address** (required at registration, cannot be removed) and a **profile photo** before their profile can be approved. Every new photo waits for a verifier before patients see it (`011_practitioner_photo_and_email.sql`).
- A practitioner is **bookable** only when approved and every essential equipment item for their cadre is approved and in date.
- Only an approved practitioner **with the patient's consent** can open or add to a patient's file. Access ends when consent is withdrawn or the licence lapses.
- A **signed encounter** (and its vitals, diagnoses and attachments) can never be edited or deleted. Corrections go in `encounter_amendments`, which are also permanent.
- Every patient gets a permanent **patient number** such as `HC000001-64`: a national six-digit count plus their home district's NRC code (64 = Chingola). Districts whose code is not entered yet give `-00`, which changes to the code once an administrator enters it; nothing else about a number can ever change, and numbers are never reused (`008_patient_numbers.sql`).
- A practitioner cannot have two **overlapping bookings**. A home visit needs a pinned location.
- A booking follows a fixed path: requested → confirmed → in progress → completed, or cancelled / no-show. A visit can only start with a check-in and end with a check-out, a cancellation needs a reason, and closed bookings can't be reopened, changed or deleted (`006_booking_rules.sql`).
- **Consent** can only be created by the patient or their guardian **approving a practitioner's request**, only for an approved practitioner, and can only be withdrawn, never edited or deleted. A decided request can't be changed (`007_assessment_and_file_access.sql`).
- **Triage** (WHO ETAT): emergency if any emergency sign (shock needs cold hands, capillary refill over 3 s and a weak, fast pulse; severe dehydration needs diarrhoea plus two of its three signs; AVPU P or U is coma), otherwise priority if any priority sign (including a baby under 2 months, from the date of birth), otherwise non-urgent. It only applies to children under 15.
- Vitals, triage and diagnoses can only be written by a practitioner who still has the patient's authorisation, and freeze when the encounter is signed.
- **Share links** store only a hash of the token, always expire, have a view limit, and can only be revoked, never edited or deleted. Patients can share by their own request or for a referral; administrators can use any reason.
- Diagnoses carry **ICD-11 and ICD-10** codes and can link to the **Zambia Standard Treatment Guidelines** through `stg_links`.
- **Live location** keeps only the last position, and `purge_finished_location_shares()` deletes it after the visit. Only check-in and check-out points are kept on the booking.
- Ratings only after a **completed** visit. The **audit log** cannot be edited or deleted.
- Search (`nearby_practitioners`) returns only bookable practitioners, with their position rounded to about 1 km.
- A **prescription** can only be written by the author of the assessment, while they have the patient's authorisation, by a cadre that may prescribe, and only with medicines in the formulary. Signing needs at least one medicine; the database then gives it a permanent number (`ZM-RX-YYMMDD-NNNNNN`) and freezes it. It can be cancelled (with a reason) only before anything is dispensed, and never deleted (`012_services_and_pharmacy.sql`).
- **Dispensing** needs an approved health worker whose cadre may dispense (pharmacist, pharmacy technologist), a signed prescription and all four pharmacist checks. Each line needs a batch number and an unexpired expiry date, controlled medicines need the controlled-drugs register entry, and nobody can dispense more than was prescribed. Dispensing records (`ZM-DS-…`) are permanent, and the prescription's status (partly dispensed, dispensed) follows automatically.

## Before launch: to do

- **HPCZ pledge is a draft.** HPCZ's Code of Ethics is not online. Get it from HPCZ, replace the wording in a new seed or migration and set its status to `active`. Until then, doctors, clinical officers and physiotherapists cannot be approved (by design).
- **Cadre list and equipment checklist are drafts** for the clinical review panel.
- **Assessment modules and triage are drafts.** The clinical review panel should check every module's fields against current Ministry of Health guidelines and SmartCare Pro forms (then set `clinically_reviewed = true`), and confirm the ETAT signs and the under-15 age limit.
- **No adult triage scale yet.** ETAT is for children. Choose an adult scale (for example SATS) before adult emergency use.
- **Administrator access is unrestricted by design.** Before launch, check this against the Data Protection Act 2021 and NMCZ/HPCZ confidentiality rules with a lawyer; the audit log and patient notifications are the safeguards.
- **Service modules and the formulary are drafts.** Check every service's fields and the formulary (`004_services.sql`, `005_formulary.sql`) against the current Ministry of Health guidelines, Essential Medicines List and ZAMRA register, including which medicines are controlled. Keep the documents in `docs/references/` current.
- **Pharmacists are HPCZ cadres**, so they cannot be approved (and cannot dispense) until the HPCZ pledge is active. The demo data switches the draft pledge on for its pharmacist; never do that on a real system.
- **`stg_links` is empty.** The clinical team needs to map common diagnoses to sections of the Zambia STG.
- **Ask HPCZ and NMCZ for register access.** With an API (or even a regularly published register file) licences can be confirmed automatically; adapt `src/lib/councilRegistry.js` to their format.
- Location search uses PostgreSQL's built-in `earthdistance`. PostGIS can be added later if more advanced map features are needed.
