# Healthcare Connect

A website and app where verified health workers register their credentials, and patients find them, book them and have each visit documented in a patient file.

The full requirements are in the "Healthcare Worker Connect — System Requirements & Capabilities" doc. This repository starts with the **database**.

## Project map

```
healthcare_connect/
├── db/        PostgreSQL schema, business rules, seeds and rule tests   → db/README.md
├── src/       the REST API (Node.js + Express 5)                        → src/README.md
├── test/      unit tests and the end-to-end API test                    → test/README.md
├── scripts/   create the first admin, generate secrets                  → scripts/README.md
├── docs/      CODE_WALKTHROUGH.md: a guided tour of the code
├── .env.example   copy to .env and fill in
└── uploads/   uploaded documents (created automatically, private, not in git)
```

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
npm run db:test      # check every rule works (changes nothing)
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
| Sign up | `POST /api/auth/register/patient`, `POST /api/auth/register/practitioner` | anyone |
| Sign in | `POST /api/auth/login` `{ identifier: phone or email, password }` | anyone |
| My account | `GET /api/auth/me`, `POST /api/auth/password`, `GET /api/auth/notifications` | signed in |
| Reference | `GET /api/reference/cadres`, `/cadres/:code/equipment`, `/pledges/:regulator` | anyone |
| Profile | `GET` / `PUT /api/practitioner/profile`, `GET /api/practitioner/readiness` | practitioner |
| Documents | `GET` / `POST /api/practitioner/credentials` (file upload), `GET /credentials/:id/file` | practitioner |
| Pledge | `GET /api/practitioner/pledge`, `POST /api/practitioner/pledge/sign` | practitioner |
| Equipment | `GET /api/practitioner/equipment`, `PUT /api/practitioner/equipment/:itemId` (photo upload) | practitioner |
| Availability | `GET` / `PUT /api/practitioner/availability` | practitioner |
| Review queue | `GET /api/verification/queue`, `GET /api/verification/practitioners/:id` | verifier, admin |
| Decisions | `POST /api/verification/credentials/:id/review`, `/equipment/:id/review`, `/practitioners/:id/review` | verifier, admin |
| Documents | `GET /api/verification/files/credential/:id`, `/files/equipment/:id` (audited) | verifier, admin |
| Search | `GET /api/practitioners/nearby?lat=&lng=&radius_km=&cadre=&home_visit=`, `GET /api/practitioners/:id` | anyone |
| Free times | `GET /api/practitioners/:id/slots?date=YYYY-MM-DD` (Zambian local time) | anyone |
| Bookings | `POST /api/bookings`, `GET /api/bookings?status=&when=upcoming\|past`, `GET /api/bookings/:id` | patient (or guardian), practitioner |
| Visit steps | `POST /api/bookings/:id/confirm`, `/check-in`, `/check-out`, `/no-show` | practitioner |
| Cancel | `POST /api/bookings/:id/cancel` `{ reason }` | patient or practitioner |
| Consent | `GET /api/consents`, `POST /api/consents` `{ practitioner_id, scope, booking_id? }`, `POST /api/consents/:id/withdraw` | patient (or guardian); practitioners can list |
| Admin | `POST /api/admin/staff`, `GET /api/admin/users`, `PATCH /api/admin/users/:id/status`, `GET /api/admin/audit` | admin |

### How the API protects data

- Passwords are hashed with bcrypt. Sign-in uses signed tokens that expire after an hour, and suspension takes effect immediately, even for existing tokens.
- Each area checks the user's role on the server. The database rules above still apply underneath, so even an API bug cannot book an unverified practitioner or open a file without consent.
- National ID numbers are encrypted (AES-256-GCM) before they are stored. The practitioner sees them masked; only verifiers see them in full.
- Uploads must be PDF, JPEG or PNG, up to 10 MB, and the file content must match its type. Files get random names and are stored privately, never as public links.
- Sign-in, sign-up and search are rate limited. Sign-ins, document views, reviews and status changes are written to the audit log, which cannot be edited.
- Search shows only bookable practitioners, at about 1 km precision, with no phone number or exact location.

### Still to build

Patient file and encounters (ICD-10/ICD-11 diagnoses), chat, live location, SOS, payments, ratings and complaints. The database for all of these is ready.

### How a booking works

1. The patient picks a free time from `GET /api/practitioners/:id/slots` and sends `POST /api/bookings`. A home visit needs a pinned location inside the practitioner's service area. The patient can share their file for that visit (`share_file: "single_visit"`) or ongoing.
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

## Rules the database enforces

These are checked inside PostgreSQL, so a bug in the app cannot skip them. `db/tests/rules_test.sql` proves each one.

- A practitioner is **approved** only with an active account, a verified profile, an approved practising licence that is in date, and a signed confidentiality pledge for their council (current version).
- A practitioner is **bookable** only when approved and every essential equipment item for their cadre is approved and in date.
- Only an approved practitioner **with the patient's consent** can open or add to a patient's file. Access ends when consent is withdrawn or the licence lapses.
- A **signed encounter** (and its vitals, diagnoses and attachments) can never be edited or deleted. Corrections go in `encounter_amendments`, which are also permanent.
- A practitioner cannot have two **overlapping bookings**. A home visit needs a pinned location.
- A booking follows a fixed path: requested → confirmed → in progress → completed, or cancelled / no-show. A visit can only start with a check-in and end with a check-out, a cancellation needs a reason, and closed bookings can't be reopened, changed or deleted (`006_booking_rules.sql`).
- **Consent** can only be given by the patient or their guardian, only to an approved practitioner, and can only be withdrawn, never edited or deleted.
- Diagnoses carry **ICD-11 and ICD-10** codes and can link to the **Zambia Standard Treatment Guidelines** through `stg_links`.
- **Live location** keeps only the last position, and `purge_finished_location_shares()` deletes it after the visit. Only check-in and check-out points are kept on the booking.
- Ratings only after a **completed** visit. The **audit log** cannot be edited or deleted.
- Search (`nearby_practitioners`) returns only bookable practitioners, with their position rounded to about 1 km.

## Before launch: to do

- **HPCZ pledge is a draft.** HPCZ's Code of Ethics is not online. Get it from HPCZ, replace the wording in a new seed or migration and set its status to `active`. Until then, doctors, clinical officers and physiotherapists cannot be approved (by design).
- **Cadre list and equipment checklist are drafts** for the clinical review panel.
- **`stg_links` is empty.** The clinical team needs to map common diagnoses to sections of the Zambia STG.
- Location search uses PostgreSQL's built-in `earthdistance`. PostGIS can be added later if more advanced map features are needed.
