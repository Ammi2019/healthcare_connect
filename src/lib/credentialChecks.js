// Scans and council checks on health workers' documents, stored in credential_checks
// (009_document_checks.sql). Used by the practitioner routes (scan after upload) and the
// verification routes (scan again, check with the council, record a manual council check).
const path = require('path');
const pool = require('../../db/pool');
const { config } = require('../config');
const { decrypt } = require('./crypto');
const { absolute } = require('../middleware/upload');
const { scanDocument } = require('./documentScan');
const { checkRegistration } = require('./councilRegistry');

const MIME = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
const safeDecrypt = v => { try { return decrypt(v); } catch (e) { return null; } };

async function load(credentialId) {
    const { rows: [row] } = await pool.query(
        `SELECT c.*, p.full_name, p.registration_number, cd.regulator
         FROM credentials c JOIN practitioner_profiles p ON p.user_id = c.practitioner_id
         JOIN cadres cd ON cd.code = p.cadre_code WHERE c.id = $1`, [credentialId]);
    return row || null;
}

/** Scan a document now and store the result. Returns the stored check. */
async function scanCredential(credentialId) {
    const c = await load(credentialId);
    if (!c) return null;
    const credential = {
        type: c.type,
        number: c.type === 'national_id' ? safeDecrypt(c.number) : c.number,
        expires_on: c.expires_on,
    };
    let result;
    try {
        result = await scanDocument(absolute(c.file_path), MIME[path.extname(c.file_path).toLowerCase()], credential,
            { full_name: c.full_name, registration_number: c.registration_number, regulator: c.regulator });
    } catch (err) {
        result = { outcome: 'error', method: c.file_path.toLowerCase().endsWith('.pdf') ? 'pdf_text' : 'ocr', details: { message: err.message } };
    }
    const { rows: [check] } = await pool.query(
        `INSERT INTO credential_checks (credential_id, kind, outcome, method, details) VALUES ($1, 'scan', $2, $3, $4) RETURNING *`,
        [credentialId, result.outcome, result.method, result.details]);
    return check;
}

/** Start a scan without making the person wait. Failures are stored as an 'error' check. */
function scanInBackground(credentialId) {
    if (!config.scanDocuments) return;
    setImmediate(() => scanCredential(credentialId).catch(err => console.error('Document scan failed:', err.message)));
}

/** Ask the council's register automatically (if connected) and store the answer. */
async function councilCheck(credentialId) {
    const c = await load(credentialId);
    if (!c) return null;
    const { outcome, details } = await checkRegistration({
        regulator: c.regulator, registration_number: c.registration_number,
        licence_number: c.type === 'national_id' ? null : c.number, full_name: c.full_name,
    });
    const { rows: [check] } = await pool.query(
        `INSERT INTO credential_checks (credential_id, kind, outcome, method, details) VALUES ($1, 'council', $2, 'registry', $3) RETURNING *`,
        [credentialId, outcome, details]);
    return check;
}

/** Record what the council confirmed to a verifier or administrator. */
async function recordCouncilCheck(credentialId, { outcome, method, reference, note }, userId, db = pool) {
    const { rows: [check] } = await db.query(
        `INSERT INTO credential_checks (credential_id, kind, outcome, method, details, reference, checked_by)
         VALUES ($1, 'council', $2, $3, $4, $5, $6) RETURNING *`,
        [credentialId, outcome, method, { note: note || null }, reference, userId]);
    return check;
}

/** All checks for some documents, newest first, grouped by document id. */
async function checksFor(credentialIds) {
    if (!credentialIds.length) return {};
    const { rows } = await pool.query(
        `SELECT ch.*, u.email AS checked_by_email FROM credential_checks ch LEFT JOIN users u ON u.id = ch.checked_by
         WHERE ch.credential_id = ANY($1) ORDER BY ch.created_at DESC, ch.id DESC`, [credentialIds]);
    const by = {};
    for (const r of rows) (by[r.credential_id] ||= []).push(r);
    return by;
}

module.exports = { scanCredential, scanInBackground, councilCheck, recordCouncilCheck, checksFor };
