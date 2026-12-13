// Shared connection pool for the app. Use: const db = require('./db/pool');
//   const { rows } = await db.query('SELECT * FROM cadres WHERE code = $1', [code]);
// Always pass values as $1, $2 ... parameters, never by building SQL strings.
require('dotenv').config();
const { Pool, types } = require('pg');

// Plain dates (date of birth, expiry, follow-up) stay as "YYYY-MM-DD" text. By default the
// driver turns them into midnight in the server's time zone, which shifts them by a day
// once converted to UTC (e.g. on a server set to Zambian time, 1 May became 30 April).
types.setTypeParser(1082, value => value);

// Up to DB_POOL_MAX (default 10) open connections are shared by all requests of this copy of the
// API; idle ones close after 30 s. A request waits at most 10 s for a free connection, and a single
// query may run at most 15 s, so one slow query cannot hold up everyone during a traffic peak.
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: Math.max(Number(process.env.DB_POOL_MAX) || 10, 1),
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    statement_timeout: Number(process.env.DB_STATEMENT_TIMEOUT_MS) || 15000,
});

pool.on('error', err => console.error('Unexpected database error:', err.message));

module.exports = pool;
