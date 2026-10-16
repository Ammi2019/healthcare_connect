// Field-level encryption for sensitive values such as national ID numbers.
// AES-256-GCM: tampering with a stored value makes decryption fail instead of returning garbage.
const crypto = require('crypto');
const { config } = require('../config');

const key = () => Buffer.from(config.encryptionKey, 'base64');

/**
 * Encrypt a value for storage.
 * Stored format: "v1:" + base64( 12-byte random IV | 16-byte auth tag | ciphertext ).
 * The "v1:" prefix leaves room to change the method later without breaking old rows.
 * @param {string|null} plain
 * @returns {string|null}
 */
function encrypt(plain) {
    if (plain === null || plain === undefined || plain === '') return null;
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
    const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
    return 'v1:' + Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/**
 * Reverse encrypt(). Throws if the value was altered or the key is wrong.
 * @param {string|null} stored
 * @returns {string|null}
 */
function decrypt(stored) {
    if (!stored) return null;
    if (!stored.startsWith('v1:')) throw new Error('Unknown encryption format');
    const raw = Buffer.from(stored.slice(3), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key(), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

// Show only the last 3 characters, e.g. "******/10/1" -> "*******0/1"
const mask = v => (v ? '*'.repeat(Math.max(v.length - 3, 0)) + v.slice(-3) : null);

module.exports = { encrypt, decrypt, mask };
