// All settings come from .env. The server refuses to start if a required secret is missing or weak.
require('dotenv').config();
const path = require('path');

const config = {
    env: process.env.NODE_ENV || 'development',
    port: Number(process.env.PORT) || 4000,
    jwtSecret: process.env.JWT_SECRET || '',
    jwtExpiresIn: process.env.JWT_EXPIRES_IN || '1h',
    encryptionKey: process.env.DATA_ENCRYPTION_KEY || '',
    uploadDir: path.resolve(process.env.UPLOAD_DIR || path.join(__dirname, '..', 'uploads')),
    corsOrigins: (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
    maxUploadBytes: 10 * 1024 * 1024,
    // How long an approved equipment item stays valid before it must be re-checked
    equipmentValidMonths: 12,
    // Read uploaded documents automatically (OCR / PDF text) and compare them with the profile.
    // Set SCAN_DOCUMENTS=off to switch it off (reviewers can still start a scan by hand).
    scanDocuments: !/^(off|false|0|no)$/i.test(process.env.SCAN_DOCUMENTS || ''),
    // ---- Scaling (see docs/SCALING.md) ----
    // 'database' when several copies of the API run behind a load balancer
    rateLimitStore: process.env.RATE_LIMIT_STORE === 'database' ? 'database' : 'memory',
    // Database connections per copy of the API. Total = copies x this; keep it under the database's
    // max_connections (or put PgBouncer in front of PostgreSQL).
    dbPoolMax: Math.max(Number(process.env.DB_POOL_MAX) || 10, 1),
    // Copies of the API to run on this machine with `npm run start:cluster` (default: one per CPU core)
    workers: Number(process.env.WEB_CONCURRENCY) || 0
};

/**
 * Stop the server at start-up if a secret is missing or too weak, instead of failing later.
 * @throws {Error} listing every problem found
 */
function assertConfig() {
    const problems = [];
    if (config.jwtSecret.length < 32) problems.push('JWT_SECRET must be at least 32 characters (run: node scripts/make-secrets.js)');
    if (Buffer.from(config.encryptionKey, 'base64').length !== 32) problems.push('DATA_ENCRYPTION_KEY must be 32 bytes, base64-encoded (run: node scripts/make-secrets.js)');
    if (!process.env.DATABASE_URL) problems.push('DATABASE_URL is not set');
    if (problems.length) {
        throw new Error('Configuration problem:\n  - ' + problems.join('\n  - '));
    }
}

module.exports = { config, assertConfig };
