// Builds the Express app. server.js starts it; tests import it directly.
const express = require('express');
const pool = require('../db/pool');
const { notFound, errorHandler } = require('./lib/errors');
const { securityHeaders, cors } = require('./middleware/security');

function createApp() {
    const app = express();
    app.disable('x-powered-by');
    app.set('trust proxy', 'loopback'); // correct client IPs behind a local reverse proxy (nginx)
    app.use(securityHeaders);
    app.use(cors);
    app.use(express.json({ limit: '100kb' }));

    app.get('/api/health', async (req, res) => {
        await pool.query('SELECT 1');
        res.json({ status: 'ok', time: new Date().toISOString() });
    });

    app.use('/api/auth', require('./routes/auth'));
    app.use('/api/reference', require('./routes/reference'));
    app.use('/api/practitioner', require('./routes/practitioner'));
    app.use('/api/practitioners', require('./routes/search'));
    app.use('/api/verification', require('./routes/verification'));
    app.use('/api/admin', require('./routes/admin'));

    app.use((req, res, next) => next(notFound('No such endpoint.')));
    app.use(errorHandler);
    return app;
}

module.exports = { createApp };
