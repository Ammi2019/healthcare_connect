# Administrator guide

There are two ways to work as an administrator: the **app** (day-to-day work) and the
**backend** (setting up, fixing and inspecting the system on the server).

## 1. In the app

Sign in with an administrator account (demo: `admin@demo.zm`, password `Demo-pass-123`).
The staff workspace opens with five tabs:

| Tab | What you do there |
| --- | --- |
| **Dashboard** | What needs attention (documents, profiles and equipment waiting, licences expiring in 30 days, districts without an NRC code, suspended accounts) and how the platform is used (patients, health workers, visits today, records signed, active share links). Tap a tile to go to the right screen. |
| **To review** | Health workers waiting for checks. Open one to see their photo (compare it with the NRC), documents (with what the scanner read), check with the council, approve or return documents and equipment, and approve the profile. A profile needs a photo and an email before it can be approved. New photos from approved health workers also appear here. |
| **Patients** | Find any patient by patient number (`HC000001-64`), name or phone; open their whole file; download it as a PDF; create a share link (recipient, lawful basis, how long, how many views) and revoke links. **Every search, opening and share is in the audit log and the patient is told.** |
| **Users** | Every account, filtered by role and status. Suspend, reactivate or deactivate an account (a reason is required and recorded); jump to a health worker's review or a patient's file. |
| **More** | **Audit log** (filter by kind: patient files, shares, documents, profiles, admin actions, sign-ins, assessments, bookings, consent) · **Districts and NRC codes** (enter the official code; `-00` patient numbers in that district change at once; a code cannot be changed once saved) · **Staff accounts** (create verifiers and administrators) · sign out. |

Verifiers see only **To review** and **Account**.

## 2. On the backend (the server)

All commands run in the project folder (`~/healthcare_connect`).

| Task | Command |
| --- | --- |
| Start the API | `npm run dev` |
| Create the **first** administrator (on a new, empty database) | `npm run admin:create -- --email you@example.com --password 'a-long-password-1'` |
| Apply new database changes after an update | `npm run db:migrate` |
| See which changes are applied | `npm run db:status` |
| Start again with demo data (development only, wipes everything) | `npm run db:reset && npm run demo:data` |
| Run the checks | `npm test`, `npm run test:api`, `npm run db:test` |
| Look inside the database | `psql healthcare_connect` (Postgres.app), e.g. `SELECT action, created_at FROM audit_log ORDER BY id DESC LIMIT 20;` |

Every admin screen uses the API under `/api/admin/...` and `/api/verification/...`; the full list
is in the main README (*Endpoints*). With a token from `POST /api/auth/login` you can call them
directly, for example:

```
curl -s http://localhost:4000/api/admin/overview -H "Authorization: Bearer <token>"
```

## Rules that apply to administrators too

- The **audit log** cannot be edited or deleted, by anyone.
- **Signed visit records** cannot be changed; only their author can add a correction.
- An administrator cannot change their **own** account status.
- **District NRC codes** cannot be changed once set, because patient numbers carry them.
- Administrator access to patient files is unrestricted **by design** (owner's decision). Check this
  against the Data Protection Act 2021 with a lawyer before launch.
