// Runs db/tests/*.sql against DATABASE_URL. Each test file rolls itself back,
// so it is safe on a development database. Needs psql on your PATH
// (Postgres.app: see README).
require('dotenv').config();
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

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
