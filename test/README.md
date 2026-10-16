# test/ — API tests

There are two levels of API tests. The database rules have their own tests in `db/tests/`.

| File | Command | Needs a database? | What it checks |
| --- | --- | --- | --- |
| `unit.test.js` | `npm test` | No | Helpers and the HTTP layer, with the database replaced by a stand-in |
| `api.e2e.js` | `npm run test:api` | Yes, a **separate** test database | A full real-world journey through the API |
| `../db/tests/rules_test.sql` | `npm run db:test` | Yes, your dev database (rolled back) | Every rule in `005_rules.sql` |

## unit.test.js (fast, no database)

Uses Node's built-in test runner (`node:test`). Before loading the app it swaps `db/pool.js` for a fake pool, so each test decides what "the database" returns.

What it covers:

- encryption round-trip and tamper detection (`lib/crypto.js`)
- phone number normalising (`0971234567` → `+260971234567`) and the validator (`lib/validate.js`)
- PostgreSQL error codes → HTTP errors (`lib/errors.js`)
- upload content checks: a file pretending to be a PDF is refused (`middleware/upload.js`)
- the HTTP layer: missing or expired tokens, wrong roles, validation messages, security headers, CORS, rate limiting

## api.e2e.js (full journey, real PostgreSQL)

Setup, once:

```
createdb healthcare_connect_test
# in .env:
TEST_DATABASE_URL=postgres://YOUR_MAC_USERNAME@localhost:5432/healthcare_connect_test
```

Each run **wipes and rebuilds** the test database (`migrate.js reset`), starts the API on a random port and makes real HTTP calls. It refuses to run if `TEST_DATABASE_URL` is the same as `DATABASE_URL`, so your development data is safe.

The journey, in order:

1. Admin bootstrap and sign-in; admin creates a verifier
2. Reference data: cadres, checklist, NMCZ pledge
3. A nurse registers (local phone format); duplicates are refused
4. Readiness lists what is missing; profile updated with a location in Chipata
5. Credential uploads: validation, a fake file rejected, licence and NRC accepted
6. Pledge: wrong name refused, correct signature recorded
7. Equipment: evidence required, serial number needed for calibrated items
8. Patients and the public cannot see the unverified nurse
9. Verifier queue; profile cannot be approved before the documents
10. Verifier sees the full NRC and opens the file (audited); reject needs a reason
11. Profile approved but not bookable until equipment is checked; then bookable
12. Verified name is locked; availability overlap refused
13. Public search finds the nurse with an approximate location only
14. A clinical officer (HPCZ) cannot sign the draft pledge
15. A patient registers and is kept out of practitioner and verifier areas
16. Free slots: Monday 08:00–12:00 becomes eight 30-minute times; nothing on Tuesdays; past dates refused
17. Booking checks: pin, time zone, exact free slots, visit type offered, service area, practitioners can't book
18. A home visit is booked; the slot disappears, double booking is refused, the nurse is notified
19. Before confirming, the nurse sees distance only; the patient cannot confirm their own booking
20. Confirming shares the pin, landmarks and phone numbers
21. File access only by request: booking gives no access; the nurse asks with a reason; one pending request; the patient declines, then approves; consent without a request is refused by the database
22. Standard OPD assessment: module must fit the patient; one per booking; examination checks; incomplete record cannot be signed; vitals ranges and BMI; ETAT refused for adults; ICD code checks and one primary diagnosis; signing locks it (also in the database); amendments
23. Child (guardian booking): ETAT categories worked out by the database (shock needs all three signs, severe dehydration needs two signs plus diarrhoea, AVPU V is priority), a typed-in category is recalculated, Under Five fields validated and required, triage locked after signing
24. The patient holds the file: view, export, the child's file as guardian, access log with names
25. Patient sharing: allowed reasons only, view limit, used-up and fake links refused, revoke, only a hash stored, the patient is told when it is opened
26. Administrator: verifiers can't open files; search; open any file with no consent; share with a regulator; the patient sees and is told about it; only the admin revokes their own links; share rows can't be edited or deleted
27. Withdrawing consent closes the file to the nurse; consent records can't be deleted
28. The visit: check-in window, home GPS, fixed times, no going backwards, check-out, contact details hidden afterwards, closed bookings locked
29. Cancelling needs a reason, frees the slot and notifies the other side; the nurse can decline
30. Strangers and verifiers can't see a booking or book for someone else; the audit log has every step
31. Suspension signs the nurse out and removes them from search
32. A lapsed licence is expired by housekeeping
33. The audit log recorded the important actions and cannot be altered

Each step prints `PASS`. The first failure stops the run and shows which step failed.
