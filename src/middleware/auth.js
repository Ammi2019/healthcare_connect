// Sign-in check (JWT in "Authorization: Bearer <token>") and role checks.
// The user is re-read on every request, so suspending an account takes effect immediately.
const jwt = require('jsonwebtoken');
const pool = require('../../db/pool');
const { config } = require('../config');
const { unauthorized, forbidden } = require('../lib/errors');

/**
 * Create a signed sign-in token (JWT) holding the user id ("sub") and role.
 * It expires after JWT_EXPIRES_IN (default 1 hour).
 */
function issueToken(user) {
    return jwt.sign({ sub: user.id, role: user.role }, config.jwtSecret, { expiresIn: config.jwtExpiresIn });
}

/**
 * Middleware: the request must carry a valid token for an ACTIVE account.
 * Sets req.user = { id, role, status, phone, email } for the handlers that follow.
 */
async function requireAuth(req, res, next) {
    const header = req.get('authorization') || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw unauthorized();
    let payload;
    try {
        payload = jwt.verify(token, config.jwtSecret);
    } catch (err) {
        throw unauthorized(err.name === 'TokenExpiredError' ? 'Your session has expired. Please sign in again.' : 'Please sign in.');
    }
    const { rows } = await pool.query('SELECT id, role, status, phone, email FROM users WHERE id = $1', [payload.sub]);
    if (!rows.length || rows[0].status !== 'active') throw unauthorized('Your account is not active.');
    req.user = rows[0];
    next();
}

/**
 * Middleware factory: only the listed roles may continue. Use after requireAuth.
 *   router.use(requireAuth, requireRole('verifier', 'admin'));
 */
const requireRole = (...roles) => (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) throw forbidden();
    next();
};

module.exports = { issueToken, requireAuth, requireRole };
