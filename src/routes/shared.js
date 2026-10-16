// Public: open a share link. No sign-in, because the recipient is outside the platform:
// the random token in the link is the key. Each opening uses up one view, is audited,
// and the patient is told.
const express = require('express');
const pool = require('../../db/pool');
const { notFound } = require('../lib/errors');
const { audit, notify } = require('../lib/audit');
const { buildPatientFile } = require('../lib/patientFile');
const { hashToken } = require('../lib/shares');
const { rateLimit } = require('../middleware/security');

const router = express.Router();
router.use(rateLimit({ windowMs: 15 * 60 * 1000, max: 30 }));

// GET /api/shared/:token
router.get('/:token', async (req, res) => {
    const token = String(req.params.token || '');
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) throw notFound('This link is not valid.');
    // One atomic step: only counts the view if the link is still live
    const { rows: [s] } = await pool.query(
        `UPDATE file_shares SET view_count = view_count + 1, last_viewed_at = now()
         WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now() AND view_count < max_views
         RETURNING id, patient_id, recipient_name, recipient_organisation, lawful_basis, expires_at, max_views, view_count`,
        [hashToken(token)]);
    if (!s) throw notFound('This link is not valid, has expired, was revoked, or has been used up.');
    const file = await buildPatientFile(s.patient_id);
    await audit(req, 'share.view', 'patient', s.patient_id, { share_id: s.id, recipient: s.recipient_name, view: s.view_count });
    const { rows: [p] } = await pool.query('SELECT user_id FROM patients WHERE id = $1', [s.patient_id]);
    if (p && p.user_id) await notify(p.user_id, 'Your shared file was opened', `Opened by the link given to ${s.recipient_name}.`, '/my-file/shares');
    res.json({
        shared_with: { name: s.recipient_name, organisation: s.recipient_organisation },
        reason: s.lawful_basis,
        views_left: s.max_views - s.view_count,
        link_expires_at: s.expires_at,
        notice: 'Confidential health information. Use only for the purpose it was shared for. Do not copy or pass on.',
        file
    });
});

module.exports = router;
