// Database migration runner.
//
//   npm run db:migrate   apply new files in db/migrations, in order
//   npm run db:seed      (re)load reference data from db/seeds
//   npm run db:status    list applied and pending migrations
//   npm run db:reset     DEV ONLY: wipe everything, then migrate + seed
//
// Each migration runs inside its own transaction, so a failure leaves the
// database exactly as it was. Applied files are recorded with a checksum;
// editing a file after it has been applied is reported as an error.

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('pg');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');
const SEEDS_DIR = path.join(__dirname, 'seeds');
const LOCK_ID = 727274; // any constant; stops two runners at once

function sqlFiles(dir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
}

function checksum(text) {
    return crypto.createHash('sha256').update(text).digest('hex');
}

async function ensureTable(db) {
    await db.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
            filename   text PRIMARY KEY,
            checksum   text NOT NULL,
            applied_at timestamptz NOT NULL DEFAULT now()
        )`);
}

async function applied(db) {
    const { rows } = await db.query('SELECT filename, checksum FROM schema_migrations');
    return new Map(rows.map(r => [r.filename, r.checksum]));
}

async function runFile(db, file, record) {
    const sql = fs.readFileSync(file, 'utf8');
    await db.query('BEGIN');
    try {
        await db.query(sql);
        if (record) {
            await db.query('INSERT INTO schema_migrations (filename, checksum) VALUES ($1, $2)',
                [path.basename(file), checksum(sql)]);
        }
        await db.query('COMMIT');
    } catch (err) {
        await db.query('ROLLBACK');
        err.message = `${path.basename(file)}: ${err.message}`;
        throw err;
    }
}

async function migrate(db) {
    await ensureTable(db);
    const done = await applied(db);
    let count = 0;
    for (const name of sqlFiles(MIGRATIONS_DIR)) {
        const file = path.join(MIGRATIONS_DIR, name);
        const sum = checksum(fs.readFileSync(file, 'utf8'));
        if (done.has(name)) {
            if (done.get(name) !== sum) {
                throw new Error(`${name} was changed after it was applied. ` +
                    'Never edit an applied migration; add a new file instead.');
            }
            continue;
        }
        process.stdout.write(`Applying ${name} ... `);
        await runFile(db, file, true);
        console.log('done');
        count++;
    }
    console.log(count ? `${count} migration(s) applied.` : 'Database is up to date.');
}

async function seed(db) {
    for (const name of sqlFiles(SEEDS_DIR)) {
        process.stdout.write(`Seeding ${name} ... `);
        await runFile(db, path.join(SEEDS_DIR, name), false);
        console.log('done');
    }
}

async function status(db) {
    await ensureTable(db);
    const done = await applied(db);
    for (const name of sqlFiles(MIGRATIONS_DIR)) {
        console.log(`${done.has(name) ? '[applied]' : '[pending]'} ${name}`);
    }
}

async function reset(db) {
    if (process.env.NODE_ENV === 'production') {
        throw new Error('db:reset is disabled when NODE_ENV=production');
    }
    console.log('Dropping all tables in the public schema ...');
    await db.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
    await migrate(db);
    await seed(db);
}

async function main() {
    const command = process.argv[2] || 'migrate';
    const actions = { migrate, seed, status, reset };
    if (!actions[command]) {
        console.error(`Unknown command "${command}". Use: migrate | seed | status | reset`);
        process.exit(1);
    }
    if (!process.env.DATABASE_URL) {
        console.error('DATABASE_URL is not set. Copy .env.example to .env and fill it in.');
        process.exit(1);
    }

    const db = new Client({ connectionString: process.env.DATABASE_URL });
    await db.connect();
    try {
        await db.query('SELECT pg_advisory_lock($1)', [LOCK_ID]);
        await actions[command](db);
    } finally {
        await db.query('SELECT pg_advisory_unlock($1)', [LOCK_ID]).catch(() => {});
        await db.end();
    }
}

main().catch(err => {
    console.error('\nDatabase error:', err.message);
    process.exit(1);
});
