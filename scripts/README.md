# scripts/ — one-off helper commands

| Script | Command | What it does |
| --- | --- | --- |
| `make-secrets.js` | `npm run secrets` | Prints a new random `JWT_SECRET` (48 bytes) and `DATA_ENCRYPTION_KEY` (32 bytes, base64). Paste both into `.env`. |
| `demo-data.js` | `npm run demo:data` | **Development only.** Fills a fresh database (`npm run db:reset` first) with an admin, two verified and bookable practitioners in Chipata, and a patient with a visit record and a pending access request. Every password is `Demo-pass-123`. Refuses to run when `NODE_ENV=production`. |
| `create-admin.js` | `npm run admin:create -- --email you@example.com --password 'a-long-password-1'` | Creates the **first** administrator account (use `--phone 0971234567` instead of `--email` if you prefer). Later staff are created through `POST /api/admin/staff`. |

## Notes

- **Never change `DATA_ENCRYPTION_KEY` once real data exists.** NRC numbers already stored with the old key could no longer be decrypted.
- Changing `JWT_SECRET` is safe. It signs everyone out, and they simply log in again.
- `create-admin.js` applies the same password rule as the API (at least 10 characters, with letters and numbers) and writes an `admin.bootstrap` entry to the audit log.
