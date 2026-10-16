// Writes to the append-only audit_log. Use the transaction client when inside a transaction.
const pool = require('../../db/pool');

async function audit(req, action, objectType = null, objectId = null, details = null, db = pool) {
    await db.query(
        `INSERT INTO audit_log (actor_id, action, object_type, object_id, details, ip, user_agent)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [req.user ? req.user.id : null, action, objectType, objectId === null ? null : String(objectId),
         details ? JSON.stringify(details) : null, req.ip || null, (req.get && req.get('user-agent')) || null]
    );
}

async function notify(userId, title, body = null, link = null, db = pool) {
    await db.query('INSERT INTO notifications (user_id, title, body, link) VALUES ($1, $2, $3, $4)', [userId, title, body, link]);
}

// Run fn(client) inside BEGIN/COMMIT; rolls back on any error.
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
