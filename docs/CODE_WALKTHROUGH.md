# Code walkthrough

A guided tour of Healthcare Connect: what each part does, in the order you would meet it. It follows one real journey: a nurse signs up, gets verified, and becomes searchable by patients.

---

## 1. The big picture

```
 Website / mobile app
        │  HTTPS, JSON, "Authorization: Bearer <token>"
        ▼
 ┌──────────────────────────────┐
 │  API  (src/)                 │   Node.js + Express 5
 │  middleware → routes → lib   │   checks who you are and what you may do
 └──────────────┬───────────────┘
                │  SQL with $1, $2 parameters (db/pool.js)
                ▼
 ┌──────────────────────────────┐
 │  PostgreSQL  (db/)           │   tables + RULES (functions, views, triggers)
 └──────────────────────────────┘
```

**The key design idea: two layers of protection.** The API checks roles and input. The database has its own rules (`db/migrations/005_rules.sql`) for the things that must never go wrong:

- an unverified practitioner can't be booked
- a patient file can't be opened without consent
- a signed clinical note can't be edited

Even if an API route has a bug, the database still says no.

---

## 2. Starting up — `src/server.js` and `src/config.js`

1. `config.js` loads `.env` and builds one `config` object (port, secrets, upload folder, allowed websites).
2. `assertConfig()` stops the server straight away if `JWT_SECRET` is shorter than 32 characters, `DATA_ENCRYPTION_KEY` isn't 32 bytes, or `DATABASE_URL` is missing. Better to fail at start-up than halfway through someone's sign-up.
3. `server.js` calls `createApp()` and starts listening on port 4000.
4. It runs **housekeeping** now and every hour. Two database functions do the work:
   - `expire_lapsed_approvals()`: an expired licence or piece of equipment makes the practitioner unbookable.
   - `purge_finished_location_shares()`: deletes live GPS positions after a visit.
5. On Ctrl+C it finishes open requests and closes the database pool cleanly.

---

## 3. Building the app — `src/app.js`

`createApp()` sets up the pipeline every request passes through:

| Order | Piece | Why |
| --- | --- | --- |
| 1 | `securityHeaders` | Stops browsers sniffing file types, blocks framing, **disables caching** so patient data never sits in a cache |
| 2 | `cors` | Only websites listed in `CORS_ORIGINS` may call the API from a browser |
| 3 | `express.json({ limit: '100kb' })` | Reads JSON bodies, with a size limit |
| 4 | the routers | `/api/auth`, `/api/reference`, `/api/practitioner`, `/api/practitioners`, `/api/verification`, `/api/admin` |
| 5 | `notFound` + `errorHandler` | Unknown paths get a 404; every error becomes `{ "error": "...", "details": {...} }` |

`createApp()` is separate from `server.js` so the tests can start the app on a random port without touching the real server.

---

## 4. The helpers — `src/lib/`

### validate.js — checking input
```js
const v = check(req.body);
const full_name = v.string('full_name', { required: true, max: 150, label: 'Full name' });
const phone     = v.phone('phone');          // 0971234567 → +260971234567
const password  = v.password('password');    // ≥10 chars, letters and numbers
v.done();   // throws ONE 400 listing every bad field
```
Collecting all the problems at once lets a form highlight every wrong field together, instead of one at a time.

### errors.js — one error format
- `HttpError` carries a status code. Shortcuts: `badRequest` (400), `unauthorized` (401), `forbidden` (403), `notFound` (404), `conflict` (409).
- `fromPg()` translates PostgreSQL error codes. For example, a duplicate phone number (`23505` on `users_phone_key`) becomes "That phone number is already registered.", and a database rule (`23514`) becomes a 409 with the rule's own message.
- `errorHandler` logs unknown errors on the server, but only ever shows the user "Something went wrong", so SQL and stack traces never leak.

### crypto.js — encrypting NRC numbers
- AES-256-GCM. The stored value is `"v1:" + base64(IV | auth tag | ciphertext)`.
- GCM detects tampering: an altered value fails to decrypt instead of returning wrong data.
- `mask()` shows only the last 3 characters to the practitioner. Verifiers see the full number, and that view is audited.

### audit.js — audit log, notifications, transactions
- `audit(req, action, objectType, objectId, details)` records who, what, when, IP address and browser. The database blocks edits and deletes on this table.
- `notify(userId, title, body, link)` adds an in-app notification.
- `transaction(async db => { … })` makes several writes all-or-nothing.

---

## 5. The middleware — `src/middleware/`

### auth.js — who are you, and what may you do?
1. **Login** gives a JWT: `{ sub: userId, role }`, signed with `JWT_SECRET`, expiring in 1 hour.
2. **`requireAuth`** reads `Authorization: Bearer <token>`, checks the signature and expiry, then **loads the user from the database again**. That is why suspending someone signs them out at once, even if their token hasn't expired yet.
3. **`requireRole('verifier', 'admin')`** lets only those roles continue.

### security.js
Security headers, CORS and `rateLimit()`. The rate limiter is a simple in-memory counter per IP (and, for login, per IP + phone/email). Sign-up allows 20 per hour, login 10 per 15 minutes, and search 60 per minute.

### upload.js — documents and photos
- One file per request, saved under `uploads/<folder>/` with a **random name**.
- Allowed: PDF, JPEG, PNG; maximum 10 MB.
- `signatureMatches()` reads the first bytes: a PDF must start with `%PDF`, a PNG with its 8-byte signature, a JPEG with `FF D8 FF`. A `.exe` renamed to `.pdf` is refused.
- `absolute()` refuses any path that escapes the upload folder (`../../`).
- Files are **never** served as public links. They are only sent through routes that check who is asking.

---

## 6. The journey through the routes

### Step 1 — the nurse signs up (`routes/auth.js`)
`POST /api/auth/register/practitioner`
1. Validates name, phone or email, password, cadre and registration number.
2. Checks the cadre exists (`cadres` table).
3. Hashes the password with **bcrypt** (cost 12).
4. In one transaction: creates the `users` row (role `practitioner`), the `practitioner_profiles` row, and an audit entry.
5. Returns a token and a "next steps" message.

`POST /api/auth/login` always runs bcrypt, even when the account doesn't exist (it uses a decoy hash). Then a wrong phone number and a wrong password take the same time, so attackers can't use timing to discover which numbers are registered.

### Step 2 — the nurse completes the profile (`routes/practitioner.js`)
Everything here requires `role = practitioner`.

| Endpoint | What happens |
| --- | --- |
| `GET /readiness` | Reads the database view `practitioner_readiness` and turns it into a to-do list, e.g. "Upload your practising licence", "Read and sign the confidentiality pledge". |
| `PUT /profile` | Updates bio, location, services and fee. **Name and registration number lock** once a verifier approves them. |
| `POST /credentials` | Upload a licence, NRC and so on. The NRC number must look like `123456/78/1` and is **encrypted** before saving. If saving fails, the uploaded file is deleted. |
| `GET` / `POST /pledge` | Shows the current NMCZ/HPCZ pledge. Signing needs the name typed exactly as registered and `agree: true`. If a newer version is published meanwhile, the nurse must re-read it. |
| `PUT /equipment/:itemId` | Photo evidence (plus serial number or calibration date for items like a BP machine). **Any change sends the item back to "pending" review.** |
| `PUT /availability` | Weekly time slots. Overlapping slots are refused; the whole week is replaced in one transaction. |

### Step 3 — the verifier reviews (`routes/verification.js`)
Requires `verifier` or `admin`.

1. `GET /queue` lists pending documents, equipment and profiles.
2. `GET /practitioners/:id` shows everything about one person, including the **full NRC number**. This view is audited.
3. `GET /files/credential/:id` opens a document (also audited).
4. `POST /credentials/:id/review` approves, rejects or asks for more information. Rejecting **requires a note** for the practitioner. An expired document cannot be approved.
5. `POST /practitioners/:id/review` will only approve the profile once an in-date licence **and** the NRC are approved.
6. `POST /equipment/:id/review`: approval is valid for 12 months by default.

Each decision sends the practitioner a notification and writes to the audit log, inside one transaction.

**Reading and checking documents.** Straight after an upload, `lib/credentialChecks.js` starts a scan in the background (`scanInBackground`), so the upload answers at once. `lib/documentScan.js` gets the text (from the PDF, or OCR for a photo; damaged images are reported as unreadable, never handed to OCR), reads any QR code, and `compare()` checks the name, numbers, council and expiry against the profile. The result goes into `credential_checks` and the worker sees it on *My documents*.

The reviewer can scan again (`POST /credentials/:id/scan`) and check with the council (`POST /credentials/:id/council-check`). `lib/councilRegistry.js` answers "not connected" until a council gives the platform register access; meanwhile the reviewer records what the council confirmed, with a reference. Approving a licence needs a `basis`, and the database refuses `council` unless a council check says "valid".

### Step 4 — the database decides "bookable"
The API never sets a "bookable" flag. The database **calculates** it every time:

```
approved  = account active + profile verified + licence in date + current pledge signed
bookable  = approved + every essential equipment item approved and in date
```

So a licence expiring tomorrow automatically makes the nurse unbookable. Nobody has to remember to switch them off.

### Step 5 — patients find the nurse (`routes/search.js`)
- `GET /api/practitioners/nearby?lat=&lng=&radius_km=` calls the database function `nearby_practitioners`. It returns **bookable practitioners only**, with location rounded to about 1 km and no phone number.
- `GET /api/practitioners/:id` gives the public profile, weekly availability, average rating and trust badges.

### Step 6 — the patient books a visit (`routes/bookings.js`, `routes/consents.js`)

1. **Pick a time.** `GET /api/practitioners/:id/slots?date=…` calls the database function `practitioner_free_slots`. It turns the nurse's weekly hours (for example Monday 08:00–12:00 in 30-minute slots) into real times, minus past times and anything already booked.
2. **Book.** `POST /api/bookings` checks, in order:
   - the input (a home visit needs a pin; the time must include its time zone)
   - who the booking is for (`lib/patients.js`: yourself, or someone you are a guardian of)
   - that the nurse is bookable and offers this kind of visit
   - that the home is inside the nurse's service radius
   - that the time is exactly one of the free slots

   The booking, optional file-sharing consent, a notification for the nurse and the audit entry are then saved in **one transaction**. If two patients press "book" at the same instant, the database's overlap rule lets only one through.
3. **What each side sees** (`shape()` in `bookings.js`):

| | Before confirmation | Confirmed / in progress | After the visit |
| --- | --- | --- | --- |
| Nurse | patient name, age, sex, **distance only** | + phone, exact pin, landmarks | name, age, sex only |
| Patient | nurse name and cadre | + nurse phone (and clinic address) | name and cadre only |

4. **The visit.**
   - **Confirm:** the nurse accepts the request.
   - **Check-in:** opens 30 minutes before the start; a home visit needs GPS, and the API reports how far the nurse is from the pin.
   - **Check-out:** closes the visit.
   - **No-show:** possible from 15 minutes after the start.
   - **Cancel:** either side, with a reason.
5. **The database guards every move** (`006_booking_rules.sql`). Even a direct SQL update can't skip check-in, reopen a closed booking, change its time, or delete it.

### Step 7 — the nurse asks to open the patient's file

Booking a visit does **not** open the file.

1. The nurse sends `POST /api/bookings/:id/request-access` with a reason (and `single_visit` or `ongoing`). Only an approved practitioner with an open booking can ask, and only one request can be waiting per booking.
2. The patient sees it in `GET /api/my-file/requests` and approves or declines (`routes/myFile.js`). Approving creates the consent and marks the request approved in **one transaction**. The database refuses any consent that doesn't come from a pending request.
3. `single_visit` opens the file from a day before the visit until a day after it; `ongoing` lasts until the patient withdraws it (`POST /api/consents/:id/withdraw`). Withdrawing works immediately, and the record is kept.

### Step 8 — the standard assessment (`routes/encounters.js`)

For general patients the record is the **OPD Patient Record Card** (adult from 15 years, paediatric under 15), copied from the paper cards; `db/migrations/010_opd_record_card.sql` lists where each line of the card is stored. The API adds the card's extra parts to the steps below: `patient_details`, `examination_notes` and `outcome` in `PUT /api/encounters/:id`, the immunisation ticks in `histories.paediatric.immunisations`, and `glucose_test` (RBS/FBS) and `malaria_rdt` in the vitals. `GET /api/encounters/:id` says which card to use (`card: adult | paediatric`). A provisional diagnosis can be written in words, without a code.

| Step | Endpoint | Checks |
| --- | --- | --- |
| Start | `POST /api/encounters { booking_id, module_code }` | Your open booking; the patient's authorisation; the module fits the patient (e.g. Antenatal only for women aged 10–60, Under Five only for children under 5) |
| Reason, histories, exam, module fields, plan | `PUT /api/encounters/:id` | Known examination systems only; "abnormal" needs findings; Obs & Gynae only for women, paediatric history only for children; module fields type-checked against `assessment_modules` |
| Vitals and anthropometry | `POST …/vitals` | Ranges; diastolic below systolic; BMI calculated by the database |
| Triage (children) | `PUT …/triage` | WHO ETAT. The database calculates the category and reasons, and refuses adults |
| Diagnosis | `POST …/diagnoses` | ICD-11 and/or ICD-10 code format; one primary; Zambia STG section linked automatically when known |
| Sign | `POST …/sign` | Chief complaints, observations, examination findings, a provisional diagnosis, management, required module fields, and triage for children; then locked for good |
| Correct | `POST …/amendments` | Only after signing; field, new value and reason |

**ETAT in one paragraph:** if any emergency sign is present (obstructed or absent breathing, severe respiratory distress, central cyanosis, shock, coma, convulsing, severe dehydration) the child is **emergency**. Otherwise, any priority sign (tiny baby under 2 months, very hot, trauma, severe pallor, poisoning, severe pain, respiratory distress, restless or lethargic, urgent referral, severe wasting, oedema of both feet, major burns) makes them **priority**. Otherwise they are **non-urgent**. This lives in `triage_calculate()` in the database, so no one can type a different category.

### Step 9 — the patient holds the file (`routes/myFile.js`)

- `GET /api/my-file` and `/export`: the whole file (signed visits) built by `lib/patientFile.js`. The same builder serves practitioners, administrators and share links, so everyone sees the same record.
- `GET /api/my-file/access-log`: every opening, change, export and share, with the practitioner's name, "Administrator" or "Share link".
- Sharing: `POST /api/my-file/shares` returns a link **once**. Only a hash of it is stored. Every opening uses one view, is audited, and notifies the patient.
- Guardians add `?patient_id=` to act for their child.

### Step 10 — administrators

By the owner's decision, an administrator can open any file (`GET /api/admin/patients/:id/file`) and share it with anyone (`POST /api/admin/patients/:id/shares`) without a reason. These two safeguards always apply:
- the action goes into the append-only audit log, which the patient sees in their access log
- the patient gets a notification

### The admin (`routes/admin.js`)
Creates verifier and admin accounts, suspends or reactivates users (a reason is required and recorded), and reads the audit log with filters. An admin cannot change their own account status.

---

## 7. Security summary

| Threat | Protection | Where |
| --- | --- | --- |
| Stolen database dump | bcrypt passwords; encrypted NRC numbers; share links stored only as hashes | `routes/auth.js`, `lib/crypto.js`, `lib/shares.js` |
| Practitioner reading files without permission | Request → patient approval only; checked on every read and write | `007_assessment_and_file_access.sql`, `routes/patientFiles.js` |
| A tampered triage category | Calculated by the database from the signs | `triage_calculate()` |
| SQL injection | Parameterised queries only | every `pool.query` |
| Someone using another role's pages | `requireAuth` + `requireRole` on every router | `middleware/auth.js` |
| Suspended user with a valid token | User re-read on every request | `middleware/auth.js` |
| Password guessing | Rate limits; same response time for unknown accounts | `middleware/security.js`, `routes/auth.js` |
| Malicious uploads | Type + content check, random names, private storage | `middleware/upload.js` |
| Cover-ups | Append-only audit log | `001_foundation.sql`, `lib/audit.js` |
| App bugs bypassing rules | Rules enforced in PostgreSQL | `005_rules.sql` |
| Stalking via search | ~1 km location, no phone number | `nearby_practitioners` |

---

## 8. Where to go next

The database already has tables for: chat, live location, SOS, payments, reviews and complaints. To build each one, follow "Adding a new area" in [src/README.md](../src/README.md#adding-a-new-area-for-example-encounters), using `routes/bookings.js` as the model.

Other documentation:
- [README.md](../README.md): install, run, endpoints
- [db/README.md](../db/README.md): tables, rules, migrations
- [test/README.md](../test/README.md): what the tests check
- [scripts/README.md](../scripts/README.md): admin and secrets helpers
