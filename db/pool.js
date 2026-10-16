// Shared connection pool for the app. Use: const db = require('./db/pool');
//   const { rows } = await db.query('SELECT * FROM cadres WHERE code = $1', [code]);
// Always pass values as $1, $2 ... parameters, never by building SQL strings.
require('dotenv').config();
const { Pool } = require('pg');

// Up to 10 open connections are shared by all requests; idle ones close after 30 s.
const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 10,
    idleTimeoutMillis: 30000,
});

pool.on('error', err => console.error('Unexpected database error:', err.message));

module.exports = pool;
