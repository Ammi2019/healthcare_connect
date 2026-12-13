# Scaling Healthcare Connect

The API is built so that more traffic is handled by **running more copies of it**, not by a bigger
single server. This page explains what makes that work and how to grow, step by step.

## Why more copies just work

| Part | Why it is safe to copy |
|---|---|
| Sign-in | A signed token (JWT) in each request. No sessions are kept in memory, so any copy can answer any request. |
| Data | Everything lives in PostgreSQL. The copies share nothing else. |
| Rules | Access, bookings, signing and prescriptions are enforced **inside the database** (triggers), so two copies can never disagree. Taking a nearby request locks the row, so two staff members cannot take the same one. |
| Rate limits | `RATE_LIMIT_STORE=database` counts sign-in attempts and registry searches in one shared table (`rate_limit_hits`), so 4 copies do not give 4 times the allowed attempts. |
| Hourly jobs | Only the copy that gets the database's advisory lock runs them; the others skip. |
| Slow queries | Each query may run at most `DB_STATEMENT_TIMEOUT_MS` (15 s), and a request waits at most 10 s for a database connection, so one slow query cannot block everyone during a peak. |

## How big searches stay fast

- **Patient registry**: names use a trigram index (`pg_trgm`), so a misspelt name ("mery banda") is
  found without reading the whole table. Tested with 200,000 patients: a name search takes about
  0.1–0.15 s, a patient-number search about 5 ms. Searches need at least 3 characters (the index
  works on groups of three letters), pages are 20 rows, and only those 20 rows get the access checks.
- **NRC**: searched by a keyed hash (exact match on an index); the NRC itself stays encrypted.
- **My patients**: keyset paging (`next_cursor`), so page 50 is as fast as page 1.
- **Nearby**: distance searches use GiST indexes on the staff locations and on open requests; a
  new request notifies every nearby staff member with a single database statement.

## Growing, step by step

1. **One server** (now): `npm start`. Defaults are fine.
2. **Use every CPU core**: `npm run start:cluster` runs one copy per core and replaces a copy that
   crashes. Set `RATE_LIMIT_STORE=database`.
3. **Several machines**: run the same app on each machine behind a load balancer (nginx, or your
   cloud provider's). All of them point at the same `DATABASE_URL`. Health check: `GET /api/health`.
4. **Many copies**: total database connections = copies × `DB_POOL_MAX`. Keep that under
   PostgreSQL's `max_connections` (100 by default), or put **PgBouncer** (transaction mode) between
   the copies and PostgreSQL and raise the number of copies freely.
5. **A bigger database**: move PostgreSQL to a managed service with automatic backups and a
   standby. Reports and exports can later read from a read-only replica.

## One thing to change before running on several machines

**Uploaded files** (licences, equipment photos, profile photos) are saved on the server's disk under
`UPLOAD_DIR`. On several machines that folder must be **shared** (a network drive mounted at the same
path on every machine), or the files moved to object storage (for example S3-compatible storage).
Until then, run the copies on one machine (`npm run start:cluster`), where they share the disk.
