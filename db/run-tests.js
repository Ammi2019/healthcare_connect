// Runs db/tests/*.sql against TEST_DATABASE_URL, the same separate database the API tests
// use. It is rebuilt first (migrations + seeds, no demo data), because the tests expect an
// empty database: demo patients and practitioners would change their counts.
// Each test file also rolls itself back. Needs psql on your PATH (Postgres.app: see README).
require('dotenv').config();
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const TEST_DB = process.env.TEST_DATABASE_URL;
if (!TEST_DB) { console.error('Set TEST_DATABASE_URL in .env to a separate database (see .env.example).'); process.exit(1); }
if (TEST_DB === process.env.DATABASE_URL) { console.error('TEST_DATABASE_URL must be different from DATABASE_URL: the test database is wiped.'); process.exit(1); }
process.env.DATABASE_URL = TEST_DB;
process.env.NODE_ENV = 'test';
console.log('Rebuilding the test database ...');
execFileSync(process.execPath, [path.join(__dirname, 'migrate.js'), 'reset'], { env: process.env, stdio: 'inherit' });

const dir = path.join(__dirname, 'tests');
let failed = false;
for (const name of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
    console.log(`\n== ${name}`);
    try {
        const out = execFileSync('psql', [process.env.DATABASE_URL, '-X', '-q', '-t', '-f', path.join(dir, name)],
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
        console.log(out.split('\n').filter(l => l.trim()).join('\n'));
    } catch (err) {
        failed = true;
        console.log((err.stdout || '').trim());
        console.error((err.stderr || err.message).trim());
    }
}
process.exit(failed ? 1 : 0);
