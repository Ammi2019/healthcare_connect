// Share links: a random token is given to the creator ONCE; only its SHA-256 hash is stored,
// so a database leak does not leak working links.
const crypto = require('crypto');
const pool = require('../../db/pool');
const { check } = require('./validate');

const BASES = ['patient_request', 'referral_continuity_of_care', 'court_order', 'public_health_reporting', 'regulator_investigation', 'administrative'];
const hashToken = t => crypto.createHash('sha256').update(String(t)).digest('hex');

/**
 * Validate a share request body. Patients may only use patient_request or referral_continuity_of_care.
 * @param {object} body
 * @param {'patient'|'admin'} by
 */
function readShare(body, by) {
    const v = check(body);
    const allowed = by === 'patient' ? ['patient_request', 'referral_continuity_of_care'] : BASES;
    const out = {
        lawful_basis: v.oneOf('lawful_basis', allowed, { label: 'Reason for sharing' }) || (by === 'patient' ? 'patient_request' : 'administrative'),
        note: v.string('note', { max: 1000 }),
        recipient_name: v.string('recipient_name', { required: true, max: 150, label: 'Recipient name' }),
        recipient_organisation: v.string('recipient_organisation', { max: 150 }),
        recipient_contact: v.string('recipient_contact', { required: true, max: 254, label: 'Recipient email or phone' }),
        expires_in_days: v.number('expires_in_days', { min: 1, max: 90, integer: true, label: 'Days the link works' }) || 7,
        max_views: v.number('max_views', { min: 1, max: 50, integer: true, label: 'Number of views' }) || 3
    };
    return { v, out };
}

/** Create the share and return the one-time token. */
async function createShare(patientId, createdBy, s) {
    const token = crypto.randomBytes(32).toString('base64url');
    const { rows: [row] } = await pool.query(
        `INSERT INTO file_shares (patient_id, created_by, lawful_basis, note, recipient_name, recipient_organisation,
                                  recipient_contact, token_hash, expires_at, max_views)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(days => $9), $10)
         RETURNING id, lawful_basis, recipient_name, recipient_organisation, recipient_contact, created_at, expires_at, max_views`,
        [patientId, createdBy, s.lawful_basis, s.note, s.recipient_name, s.recipient_organisation, s.recipient_contact,
         hashToken(token), s.expires_in_days, s.max_views]);
    return { share: row, token, link_path: `/api/shared/${token}` };
}

const SHARE_LIST_SQL = `
    SELECT s.id, s.lawful_basis, s.note, s.recipient_name, s.recipient_organisation, s.recipient_contact,
           s.created_at, s.expires_at, s.max_views, s.view_count, s.last_viewed_at, s.revoked_at,
           u.role AS created_by_role,
           (s.revoked_at IS NULL AND s.expires_at > now() AND s.view_count < s.max_views) AS active
    FROM file_shares s JOIN users u ON u.id = s.created_by`;

module.exports = { hashToken, readShare, createShare, SHARE_LIST_SQL };
