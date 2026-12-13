// Builds the Express app. server.js starts it; tests import it directly.
const express = require('express');
const pool = require('../db/pool');
const { notFound, errorHandler } = require('./lib/errors');
const { securityHeaders, cors } = require('./middleware/security');

/**
 * Build the Express application.
 *
 * Every request passes through, in order:
 *   1. securityHeaders  - safe browser headers, no caching of patient data
 *   2. cors             - only the websites listed in CORS_ORIGINS may call the API from a browser
 *   3. express.json     - parses JSON bodies (max 1 MB)
 *   4. the matching router below (each router adds its own sign-in and role checks)
 *   5. notFound / errorHandler - any thrown error becomes { error, details } with the right status
 *
 * Express 5 passes errors thrown inside async handlers to errorHandler automatically,
 * which is why route code can simply `throw badRequest(...)`.
 *
 * @returns {import('express').Express}
 */
function createApp() {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 'loopback'); // correct client IPs behind a local reverse proxy (nginx)
    app.use(securityHeaders);
    app.use(cors);
    app.use(express.json({ limit: '1mb' }));   // a full workspace form with lab results fits comfortably

    app.get('/api/health', async (req, res) => {
        await pool.query('SELECT 1');
        res.json({ status: 'ok', time: new Date().toISOString() });
    });

    // Routers: one file per area in src/routes
    app.use('/api/auth', require('./routes/auth'));
    app.use('/api/reference', require('./routes/reference'));
    app.use('/api/practitioner', require('./routes/practitioner'));      // a staff member's own profile
    app.use('/api/practitioners', require('./routes/search'));
    app.use('/api/verification', require('./routes/verification'));
    app.use('/api/registry', require('./routes/registry'));              // patient search, register, my patients
    app.use('/api/admin', require('./routes/admin'));
    app.use('/api/bookings', require('./routes/bookings'));
    app.use('/api/consents', require('./routes/consents'));
    app.use('/api/encounters', require('./routes/encounters'));
    app.use('/api/patients', require('./routes/patientFiles'));
    app.use('/api/my-file', require('./routes/myFile'));
    app.use('/api/shared', require('./routes/shared'));
    app.use('/api/prescriptions', require('./routes/prescriptions'));
    app.use('/api/pharmacy', require('./routes/pharmacy'));

    app.use((req, res, next) => next(notFound('No such endpoint.')));
    app.use(errorHandler);
    return app;
}

module.exports = { createApp };
