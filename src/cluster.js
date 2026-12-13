// Runs several copies of the API on one machine, one per CPU core (or WEB_CONCURRENCY), sharing the
// same port. If a copy crashes it is replaced. Use: npm run start:cluster
//
// Each copy is stateless (sign-in is a token, everything else is in PostgreSQL), so copies can also
// run on several machines behind a load balancer. See docs/SCALING.md.
const cluster = require('node:cluster');
const os = require('node:os');
const { config } = require('./config');

if (cluster.isPrimary) {
    const n = config.workers || os.availableParallelism();
    if (n > 1 && config.rateLimitStore !== 'database') {
        console.warn('Several copies are running: set RATE_LIMIT_STORE=database so sign-in limits are shared.');
    }
    console.log(`Starting ${n} copies of the API ...`);
    for (let i = 0; i < n; i++) cluster.fork();
    cluster.on('exit', (worker, code, signal) => {
        if (signal === 'SIGTERM' || signal === 'SIGINT' || code === 0) return;
        console.error(`A copy of the API stopped (code ${code}); starting a new one.`);
        cluster.fork();
    });
} else {
    require('./server');
}
