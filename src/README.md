# src/ — the API

A REST API built with **Node.js and Express 5**. It sits between the website/app and the PostgreSQL database.

```
src/
├── server.js            starts the API and the hourly housekeeping (one copy at a time, see docs/SCALING.md)
├── cluster.js           runs one copy of the API per CPU core: npm run start:cluster
├── app.js               builds the Express app: middleware + routers + error handler
├── config.js            reads .env and refuses to start with weak secrets
├── middleware/          code that runs BEFORE a route
│   ├── auth.js          sign-in (JWT) and role checks
│   ├── security.js      security headers, CORS, rate limiting
│   └── upload.js        file uploads with type and content checks
├── lib/                 small helpers used by the routes
│   ├── validate.js      input checking with per-field messages
│   ├── errors.js        HttpError, shortcuts and the error handler
│   ├── crypto.js        AES-256-GCM encryption for NRC numbers
│   ├── audit.js         audit log, notifications, transactions
│   ├── patients.js      which patients a user may act for (self + guardianships)
│   ├── patientFile.js   builds the whole patient file (used by patient, practitioner, admin, share links)
│   ├── modules.js       assessment modules: fit the patient? validate the module's fields
│   └── shares.js        share links: one-time token, only its hash stored
└── routes/              one file per area of the API
    ├── auth.js          sign-up, sign-in, my account, notifications
    ├── reference.js     cadres, equipment checklists, pledge texts (public)
    ├── practitioner.js  a practitioner's own profile, documents, pledge, equipment, availability
    ├── verification.js  verifier review queue and decisions
    ├── search.js        public search, public profile, free time slots
    ├── bookings.js      book, confirm, check in/out, no-show, cancel; "any health worker near me"
    │                    requests: nearby staff are notified and one takes it
    ├── consents.js      list and withdraw access to a patient file
    ├── registry.js      staff: search all patients, register a walk-in, my patients (migration 013)
    ├── encounters.js    the standard assessment: histories, vitals, ETAT triage, exam, diagnosis, plan, sign;
    │                    started from a booking or for a walk-in (any approved staff member, anywhere in Zambia)
    ├── patientFiles.js  an authorised practitioner reads or updates a patient's file
    ├── myFile.js        the patient's own file: view, export, access log, requests, sharing
    ├── shared.js        public: open a share link
    └── admin.js         staff accounts, suspensions, audit log
```

## How a request flows

```
Browser / app
   │  HTTPS  +  Authorization: Bearer <token>
   ▼
securityHeaders → cors → express.json          (app.js, every request)
   ▼
router for the path, e.g. /api/practitioner    (app.js)
   ▼
requireAuth → requireRole('practitioner')      (middleware/auth.js)
   ▼
route handler                                   (routes/practitioner.js)
   │  check(req.body) … v.done()                (lib/validate.js)
   │  pool.query('… $1 …', [value])              (db/pool.js)  ──► PostgreSQL rules apply here too
   │  audit(req, 'action', …)                   (lib/audit.js)
   ▼
res.json({...})      or      throw badRequest(...)
                                   ▼
                     errorHandler → { "error": "...", "details": {...} }   (lib/errors.js)
```

## Conventions used in every route

- **Validate first.** `const v = check(req.body); … v.done();` collects all field problems and returns them together as a 400.
- **Throw, don't `res.status()`.** Throw `badRequest`, `notFound`, `conflict` and so on from `lib/errors.js`. Express 5 sends errors from async handlers to `errorHandler` automatically.
- **Parameterised SQL only.** Values go in as `$1, $2…`, never pasted into the SQL text.
- **Several writes together → `transaction()`.** Pass the `db` client it gives you to `audit()` and `notify()` too, so everything commits or rolls back together.
- **Audit sensitive actions.** Sign-ins, document views, reviews and status changes all call `audit()`.
- **Database errors are translated.** If a database rule blocks something (unique key, trigger, overlap), `fromPg()` in `lib/errors.js` turns it into a friendly 409 or 400.

## Roles

| Role | Can use |
| --- | --- |
| anyone | `/api/health`, `/api/auth/register/*`, `/api/auth/login`, `/api/reference/*`, `/api/practitioners/*` |
| any signed-in user | `/api/auth/me`, `/api/auth/password`, `/api/auth/notifications` |
| `practitioner` | `/api/practitioner/*` |
| `verifier`, `admin` | `/api/verification/*` |
| `admin` | `/api/admin/*` |
| `patient` (or guardian) | `/api/bookings` (book, list, cancel), `/api/my-file/*` (file, export, access log, approve requests, share), `/api/consents` (list, withdraw) |
| `practitioner` (clinical) | `/api/bookings` (list, confirm, check in/out, no-show, cancel, request access), `/api/encounters/*` and `/api/patients/:id/file` (only with the patient's authorisation), `GET /api/consents` |
| `admin` (files) | `/api/admin/patients/*`: any file, share with anyone (audited, patient notified) |
| anyone with a link | `GET /api/shared/:token` |

## Adding a new area (for example encounters)

`routes/bookings.js` is a complete example to copy.

1. Create `src/routes/encounters.js` with `const router = express.Router();`.
2. Protect it: `router.use(requireAuth, requireRole('practitioner'));`.
3. Write each handler: validate → query → audit → `res.json`.
4. Register it in `app.js`: `app.use('/api/encounters', require('./routes/encounters'));`.
5. Add the endpoints to the table in the main README and add steps to `test/api.e2e.js`.

The full endpoint list is in the main [README](../README.md#endpoints). For a guided tour of the code, read [docs/CODE_WALKTHROUGH.md](../docs/CODE_WALKTHROUGH.md).
