// Shared connection pool for the app. Use: const db = require('./db/pool');
//   const { rows } = await db.query('SELECT * FROM cadres WHERE code = $1', [code]);
// Always pass values as $1, $2 ... parameters, never by building SQL strings.
require('dotenv').config();
const { Pool, types } = require('pg');

// Plain dates (date of birth, expiry, follow-up) stay as "YYYY-MM-DD" text. By default the
// driver turns them into midnight in the server's time zone, which shifts them by a day
// once converted to UTC (e.g. on a server set to Zambian time, 1 May became 30 April).
types.setTypeParser(1082, value => value);

// Up to 10 open connections are shared by all requests; idle ones close after 30 s.
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30000,
});

pool.on('error', err => console.error('Unexpected database error:', err.message));

module.exports = pool;
