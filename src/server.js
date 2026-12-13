// Starts the API and the hourly housekeeping jobs defined in the database.
const { config, assertConfig } = require('./config');
const pool = require('../db/pool');

try {
    assertConfig();
} catch (err) {
    console.error(err.message);
    process.exit(1);
}

const { createApp } = require('./app');

/**
 * Hourly clean-up that the database itself defines (see db/migrations/005_rules.sql):
 *  - expire_lapsed_approvals(): practitioners whose licence or equipment has expired stop being bookable
 *  - purge_finished_location_shares(): live GPS positions are deleted once a visit is over
 * Errors are logged, never thrown, so a failed run cannot crash the API.
 */
// When several copies of the API run, only ONE does the hourly jobs: whoever gets the database's
// advisory lock first. The others skip that hour.
const HOUSEKEEPING_LOCK = 727275;
async function housekeeping() {
    let db;
    try {
        db = await pool.connect();
        const { rows: [l] } = await db.query('SELECT pg_try_advisory_lock($1) AS got', [HOUSEKEEPING_LOCK]);
        if (!l.got) return;
        try {
            const { rows: [a] } = await db.query('SELECT expire_lapsed_approvals() AS n');
            const { rows: [b] } = await db.query('SELECT purge_finished_location_shares() AS n');
            await db.query('SELECT purge_rate_limits()');
            if (a.n || b.n) console.log(`Housekeeping: ${a.n} approval(s) expired, ${b.n} location share(s) cleared.`);
        } finally {
            await db.query('SELECT pg_advisory_unlock($1)', [HOUSEKEEPING_LOCK]);
        }
    } catch (err) {
        console.error('Housekeeping failed:', err.message);
    } finally {
        if (db) db.release();
    }
}

// On start-up, warn loudly when db/migrations has files the database has not applied yet:
// the code would then call tables, columns or functions that do not exist ("database not up to date").
async function checkMigrations() {
    try {
        const fs = require('fs'), path = require('path');
        const files = fs.readdirSync(path.join(__dirname, '..', 'db', 'migrations')).filter(f => f.endsWith('.sql'));
        const { rows } = await pool.query('SELECT filename FROM schema_migrations');
        const done = new Set(rows.map(r => r.filename));
        const pending = files.filter(f => !done.has(f));
        if (pending.length) {
            console.error(`\n*** The database is missing ${pending.length} update(s): ${pending.join(', ')}`);
            console.error('*** Stop the API, run "npm run db:migrate", then start it again. Until then some screens fail.\n');
        }
    } catch (err) {
        console.error('Could not check database updates:', err.message);
    }
}

// Start listening, run housekeeping once now and then every hour.
// .unref() lets the process exit normally even though the timer is still scheduled.
const server = createApp().listen(config.port, () => {
    console.log(`Healthcare Connect API listening on http://localhost:${config.port}`);
    checkMigrations();
    housekeeping();
    setInterval(housekeeping, 60 * 60 * 1000).unref();
});

// Ctrl+C or a stop signal: finish open requests, close database connections, then exit.
function shutdown() {
    server.close(() => pool.end().then(() => process.exit(0)));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
