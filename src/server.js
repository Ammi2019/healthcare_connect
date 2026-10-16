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
async function housekeeping() {
    try {
        const { rows: [a] } = await pool.query('SELECT expire_lapsed_approvals() AS n');
        const { rows: [b] } = await pool.query('SELECT purge_finished_location_shares() AS n');
        if (a.n || b.n) console.log(`Housekeeping: ${a.n} approval(s) expired, ${b.n} location share(s) cleared.`);
    } catch (err) {
        console.error('Housekeeping failed:', err.message);
    }
}

// Start listening, run housekeeping once now and then every hour.
// .unref() lets the process exit normally even though the timer is still scheduled.
const server = createApp().listen(config.port, () => {
    console.log(`Healthcare Connect API listening on http://localhost:${config.port}`);
    housekeeping();
    setInterval(housekeeping, 60 * 60 * 1000).unref();
});

// Ctrl+C or a stop signal: finish open requests, close database connections, then exit.
function shutdown() {
    server.close(() => pool.end().then(() => process.exit(0)));
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
