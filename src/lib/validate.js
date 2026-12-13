// Small input checker. Collects every problem, then throws one 400 listing them by field.
//   const v = check(req.body);
//   const name = v.string('full_name', { required: true, max: 150 });
//   v.done();
const { badRequest } = require('./errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const E164 = /^\+[1-9][0-9]{7,14}$/;

// Accepts Zambian local numbers: 0971234567, 260971234567, +260 97 123 4567
function normalisePhone(v) {
    if (v === undefined || v === null || v === '') return null;
    let p = String(v).replace(/[\s\-().]/g, '');
    if (/^0\d{9}$/.test(p)) p = '+260' + p.slice(1);
    else if (/^260\d{9}$/.test(p)) p = '+' + p;
    return E164.test(p) ? p : undefined; // undefined = invalid
}

const isUuid = v => typeof v === 'string' && UUID.test(v);

function isDate(v) {
    if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
    const d = new Date(v + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().slice(0, 10) === v;
}

/**
 * Start validating an object (req.body or req.query).
 * Each method reads one field, records a message if it is wrong, and returns the cleaned value
 * (or null when it is missing). Call done() at the end: it throws one 400 error listing all
 * problems at once, so the form can highlight every bad field together.
 * @param {object} src
 */
function check(src = {}) {
    const errors = {};
    const has = k => src[k] !== undefined && src[k] !== null && src[k] !== '';
    const fail = (k, msg) => { if (!errors[k]) errors[k] = msg; };
    const v = {
        errors,
        has,
        string(k, { required = false, max = 500, min = 0, pattern, label = k } = {}) {
            if (!has(k)) { if (required) fail(k, `${label} is required.`); return null; }
            const s = String(src[k]).trim();
            if (s.length < min) fail(k, `${label} must be at least ${min} characters.`);
            if (s.length > max) fail(k, `${label} must be at most ${max} characters.`);
            if (pattern && !pattern.test(s)) fail(k, `${label} is not in the right format.`);
            return s;
        },
        email(k, { required = false, label = 'Email' } = {}) {
            const s = v.string(k, { required, max: 254, label });
            if (s && !EMAIL.test(s)) fail(k, 'Enter a valid email address.');
            return s ? s.toLowerCase() : null;
        },
        phone(k, { required = false } = {}) {
            if (!has(k)) { if (required) fail(k, 'Phone number is required.'); return null; }
            const p = normalisePhone(src[k]);
            if (p === undefined) fail(k, 'Enter a valid phone number, e.g. 0971234567 or +260971234567.');
            return p || null;
        },
        password(k) {
            const s = has(k) ? String(src[k]) : '';
            if (s.length < 10 || !/[A-Za-z]/.test(s) || !/\d/.test(s)) {
                fail(k, 'Password must be at least 10 characters and include letters and numbers.');
            }
            return s;
        },
        date(k, { required = false, notFuture = false, label = k } = {}) {
            if (!has(k)) { if (required) fail(k, `${label} is required.`); return null; }
            if (!isDate(src[k])) { fail(k, `${label} must be a date like 2026-12-31.`); return null; }
            if (notFuture && src[k] > new Date().toISOString().slice(0, 10)) fail(k, `${label} cannot be in the future.`);
            return src[k];
        },
        number(k, { required = false, min = -Infinity, max = Infinity, integer = false, label = k } = {}) {
            if (!has(k)) { if (required) fail(k, `${label} is required.`); return null; }
            const n = Number(src[k]);
            if (!Number.isFinite(n) || (integer && !Number.isInteger(n)) || n < min || n > max) {
                fail(k, `${label} must be a number between ${min} and ${max}.`);
                return null;
            }
            return n;
        },
        bool(k) {
            if (!has(k)) return null;
            if (typeof src[k] === 'boolean') return src[k];
            if (['true', '1', 'yes'].includes(String(src[k]).toLowerCase())) return true;
            if (['false', '0', 'no'].includes(String(src[k]).toLowerCase())) return false;
            fail(k, `${k} must be true or false.`);
            return null;
        },
        oneOf(k, options, { required = false, label = k } = {}) {
            if (!has(k)) { if (required) fail(k, `${label} is required.`); return null; }
            if (!options.includes(src[k])) { fail(k, `${label} must be one of: ${options.join(', ')}.`); return null; }
            return src[k];
        },
        list(k, { max = 20, itemMax = 60 } = {}) {
            if (!has(k)) return null;
            const arr = Array.isArray(src[k]) ? src[k] : String(src[k]).split(',');
            const clean = arr.map(x => String(x).trim()).filter(Boolean);
            if (clean.length > max || clean.some(x => x.length > itemMax)) fail(k, `${k} has too many or too long items.`);
            return clean;
        },
        fail,
        done() {
            if (Object.keys(errors).length) throw badRequest('Please correct the highlighted fields.', errors);
        }
    };
    return v;
}

/**
 * Is a point inside Zambia? Uses the same bounding box as in_zambia() in the database
 * (about 8.2°S–18.1°S, 22.0°E–33.7°E), so the API and the database agree.
 */
function inZambia(lat, lng) {
    return lat >= -18.08 && lat <= -8.20 && lng >= 21.99 && lng <= 33.71;
}

module.exports = { check, normalisePhone, isUuid, isDate, inZambia };
