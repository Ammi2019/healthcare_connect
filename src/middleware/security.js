// Security headers, CORS for the website and mobile app, and a simple rate limiter.
const { config } = require('../config');
const { HttpError } = require('../lib/errors');

/** Add protective HTTP headers to every response (HSTS only in production, where HTTPS is used). */
function securityHeaders(req, res, next) {
    res.set({
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Referrer-Policy': 'no-referrer',
        'Cross-Origin-Resource-Policy': 'same-site',
        'Cache-Control': 'no-store'          // patient data must not sit in caches
    });
    if (config.env === 'production') res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
}

/**
 * Allow browser calls only from the origins in CORS_ORIGINS (the website, the app's web view).
 * Mobile apps and server-to-server calls send no Origin header and are not affected.
 */
function cors(req, res, next) {
    const origin = req.get('origin');
    if (origin && config.corsOrigins.includes(origin)) {
        res.set({
            'Access-Control-Allow-Origin': origin,
            'Vary': 'Origin',
            'Access-Control-Allow-Headers': 'Authorization, Content-Type',
            'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
            'Access-Control-Max-Age': '600'
        });
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
}

// Rate limiter: at most `max` requests per key in `windowMs`.
//   RATE_LIMIT_STORE=memory    (default) counts in this process. Right for ONE server.
//   RATE_LIMIT_STORE=database  counts in PostgreSQL (rate_limit_hits, migration 014), shared by every
//                              copy of the API. Use this when running several copies behind a load balancer.

function rateLimit({ windowMs, max, key = req => req.ip, message = 'Too many attempts. Please wait a few minutes and try again.' }) {
    const tooMany = (res, resetMs) => {
        res.set('Retry-After', String(Math.max(Math.ceil(resetMs / 1000), 1)));
        throw new HttpError(429, message);
    };
    if (config.rateLimitStore === 'database') {
        const pool = require('../../db/pool');
        const seconds = Math.max(Math.round(windowMs / 1000), 1);
        return async (req, res, next) => {
            const { rows: [r] } = await pool.query('SELECT hits, reset_at FROM rate_limit_hit($1, $2)', [String(key(req)).slice(0, 300), seconds]);
            if (r.hits > max) tooMany(res, new Date(r.reset_at).getTime() - Date.now());
            next();
        };
    }
    const hits = new Map();
    setInterval(() => {
        const now = Date.now();
        for (const [k, v] of hits) if (v.reset < now) hits.delete(k);
    }, windowMs).unref();
    return (req, res, next) => {
        const k = key(req);
        const now = Date.now();
        const entry = hits.get(k) || { count: 0, reset: now + windowMs };
        if (entry.reset < now) { entry.count = 0; entry.reset = now + windowMs; }
        entry.count++;
        hits.set(k, entry);
        if (entry.count > max) tooMany(res, entry.reset - now);
        next();
    };
}

module.exports = { securityHeaders, cors, rateLimit };
