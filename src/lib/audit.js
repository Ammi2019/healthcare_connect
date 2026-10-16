// Writes to the append-only audit_log. Use the transaction client when inside a transaction.
const pool = require('../../db/pool');

/**
 * Record who did what in the audit log (the database forbids editing or deleting these rows).
 * @param {object} req          Express request: supplies the signed-in user, IP address and browser
 * @param {string} action       short code such as 'login' or 'credential.review'
 * @param {string} [objectType] what was acted on, e.g. 'user', 'credential'
 * @param {string|number} [objectId] id of that object
 * @param {object} [details]    extra facts, stored as JSON
 * @param {object} [db]         pass the transaction client when inside transaction()
 */
async function audit(req, action, objectType = null, objectId = null, details = null, db = pool) {
    await db.query(
        `INSERT INTO audit_log (actor_id, action, object_type, object_id, details, ip, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [req.user ? req.user.id : null, action, objectType, objectId === null ? null : String(objectId),
         details ? JSON.stringify(details) : null, req.ip || null, (req.get && req.get('user-agent')) || null]
    );
}

/**
 * Put a message in a user's in-app notifications (read with GET /api/auth/notifications).
 * @param {string} userId
 * @param {string} title
 * @param {string} [body]
 * @param {string} [link]  where the app should take the user, e.g. '/practitioner/equipment'
 * @param {object} [db]    transaction client, when inside transaction()
 */
async function notify(userId, title, body = null, link = null, db = pool) {
    await db.query('INSERT INTO notifications (user_id, title, body, link) VALUES ($1, $2, $3, $4)', [userId, title, body, link]);
}

/**
 * Run several queries as one all-or-nothing unit.
 * fn receives a client; use it (not the pool) for every query inside.
 * If fn throws, everything is rolled back and the error is re-thrown.
 * @template T
 * @param {(db: import('pg').PoolClient) => Promise<T>} fn
 * @returns {Promise<T>} whatever fn returns
 */
async function transaction(fn) {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

module.exports = { audit, notify, transaction };
