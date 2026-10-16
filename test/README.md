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
17. Booking checks: pin required, time zone required, only exact free slots, visit type offered, home inside the 15 km service area, practitioners can't book
18. A home visit is booked with single-visit consent; the slot disappears, double booking is refused, the nurse is notified
19. Before confirming, the nurse sees distance only; the patient cannot confirm their own booking
20. Confirming shares the pin, landmarks and phone numbers
21. Consent: ongoing access opens the file, a duplicate is refused, withdrawing closes it, and withdrawn consents can't be deleted or switched back on
22. The visit: too-early check-in and no-show refused, home check-in needs GPS, times can't be changed, no going backwards, check-out completes it, contact details hidden afterwards, closed bookings can't be edited or deleted
23. Cancelling needs a reason, frees the slot and notifies the other side; the nurse can decline
24. Strangers and verifiers can't see a booking or book for someone else; the audit log has every step
25. Suspension signs the nurse out and removes them from search
26. A lapsed licence is expired by housekeeping
27. The audit log recorded the important actions and cannot be altered

Each step prints `PASS`. The first failure stops the run and shows which step failed.
