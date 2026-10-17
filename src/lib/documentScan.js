// Reads an uploaded document and compares it with the health worker's profile.
//
//   PDF   -> the text inside the PDF (licences downloaded from the council portal have it)
//   photo -> OCR (Tesseract, English, runs inside this server: nothing is sent anywhere)
//   both  -> any QR code on a photo is read too and reported to the reviewer
//
// The result is ADVICE for the reviewer, never an approval: OCR makes mistakes, and a
// convincing fake can contain the right words. What it is good at is catching honest mistakes
// early (wrong document, expired licence, typo in the number) and pointing the reviewer at
// anything that does not match.
const fs = require('fs');
const path = require('path');

const MIN_TEXT = 25;   // fewer readable characters than this = "could not read"

// ---------- Reading ----------
async function pdfText(file) {
    const { extractText, getDocumentProxy } = require('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(file)));
    const { text } = await extractText(pdf, { mergePages: true });
    return text || '';
}

let workerPromise = null;   // one OCR worker, reused (starting one takes about a second)
function ocrWorker() {
    if (!workerPromise) {
        const { createWorker } = require('tesseract.js');
        const langPath = path.dirname(require.resolve('@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz'));
        // errorHandler: report a failed job to its caller instead of throwing inside the worker,
        // which would stop the whole server
        workerPromise = createWorker('eng', 1, { langPath, gzip: true, cacheMethod: 'none', errorHandler: () => {} })
            .catch(err => { workerPromise = null; throw err; });
    }
    return workerPromise;
}

const MAX_PIXELS = 40e6;   // about 40 megapixels: bigger than any phone photo of a document

/** Width and height from the file header, without decoding the image. */
function imageSize(file) {
    const b = fs.readFileSync(file);
    if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };   // PNG IHDR
    if (b[0] === 0xff && b[1] === 0xd8) {                                                                            // JPEG: find the frame header
        let i = 2;
        while (i + 9 < b.length && b[i] === 0xff) {
            const marker = b[i + 1], len = b.readUInt16BE(i + 2);
            if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) };
            i += 2 + len;
        }
    }
    return null;
}

/** Decode the photo first: a damaged, fake or absurdly large image is reported as unreadable, never handed to OCR. */
async function loadImage(file) {
    const size = imageSize(file);
    if (!size || size.w * size.h > MAX_PIXELS) return null;   // a small file can claim huge dimensions and exhaust memory
    const { Jimp } = require('jimp');
    try { return await Jimp.read(file); } catch (e) { return null; }
}

let queue = Promise.resolve();   // OCR one document at a time, so a burst of uploads cannot overload the server
function imageText(img) {
    const job = queue.then(async () => {
        const im = img.bitmap.width > 2500 ? img.clone().resize({ w: 2500 }) : img;   // big phone photos: faster, same result
        const png = await im.getBuffer('image/png');
        try {
            return (await (await ocrWorker()).recognize(png)).data.text || '';
        } catch (err) {
            await stop();   // start a fresh worker next time
            throw err;
        }
    });
    queue = job.catch(() => {});
    return job;
}

function imageQr(img) {
    const jsQR = require('jsqr');
    const tryRead = im => jsQR(new Uint8ClampedArray(im.bitmap.data), im.bitmap.width, im.bitmap.height);
    let found = tryRead(img);
    if (!found && img.bitmap.width > 1600) found = tryRead(img.clone().resize({ w: 1200 }));   // large phone photos
    return found ? found.data : null;
}

/** Stop the OCR worker (tests and shutdown). */
async function stop() {
    if (workerPromise) { const w = await workerPromise.catch(() => null); workerPromise = null; if (w) await w.terminate(); }
}

// ---------- Understanding ----------
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const iso = (y, m, d) => {
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d ? dt.toISOString().slice(0, 10) : null;
};

/** Every date in the text, with its position. Zambian documents write day first (31/12/2026). */
function findDates(text) {
    const out = [];
    const add = (at, value) => { if (value) out.push({ at, value }); };
    for (const m of text.matchAll(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})\b/g)) add(m.index, iso(+m[3], +m[2], +m[1]));
    for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) add(m.index, iso(+m[1], +m[2], +m[3]));
    for (const m of text.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*,?\s+(\d{4})\b/gi)) {
        add(m.index, iso(+m[3], MONTHS[m[2].toLowerCase()], +m[1]));
    }
    return out.sort((a, b) => a.at - b.at);
}

/** The expiry date: the first date after "valid until / expires / expiry", else the latest date. */
function findExpiry(text) {
    const dates = findDates(text);
    if (!dates.length) return null;
    const label = /(valid\s*(until|to|thru|through)|expir(y|es|ing|ation)|date\s+of\s+expiry)/gi;
    for (const m of text.matchAll(label)) {
        const next = dates.find(d => d.at >= m.index && d.at - m.index < 80);
        if (next) return next.value;
    }
    return dates.map(d => d.value).sort().at(-1);
}

const squash = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
// Letters OCR often confuses with digits
const ocrLoose = s => squash(s).replace(/O/g, '0').replace(/[IL]/g, '1').replace(/S/g, '5').replace(/B/g, '8');

/** Is this number written in the text (ignoring spaces, slashes, dashes and common OCR slips)? */
function containsNumber(text, number) {
    const want = ocrLoose(number);
    return want.length >= 3 && ocrLoose(text).includes(want);
}

/** Which parts of the person's name appear in the text. */
function nameParts(text, fullName) {
    const words = squashWords(text);
    const parts = String(fullName || '').toUpperCase().split(/[^A-Z]+/).filter(p => p.length >= 2);
    return { parts, found: parts.filter(p => words.has(p)) };
}
const squashWords = text => new Set(String(text).toUpperCase().split(/[^A-Z]+/).filter(Boolean));

const COUNCILS = {
    HPCZ: /health\s+professions\s+council|\bHPCZ\b/i,
    NMCZ: /nursing\s+and\s+midwifery\s+council|\bNMCZ\b|general\s+nursing\s+council|\bGNC\b/i,
};
const COUNCIL_SITES = /(^|\.)(hpcz\.org\.zm|nmcz\.org\.zm|gnc\.org\.zm)$/i;

/** What the QR code says, and whether it points at a council's own website. */
function describeQr(data) {
    if (!data) return null;
    let host = null;
    try { host = new URL(data).hostname; } catch (e) { /* not a web address */ }
    return { text: data.slice(0, 500), host, council_site: !!host && COUNCIL_SITES.test(host) };
}

/**
 * Compare what was read with what the worker told us.
 * @param {string} text  everything read from the document
 * @param {{type: string, number?: string|null, expires_on?: string|null}} credential
 * @param {{full_name: string, registration_number?: string|null, regulator?: string}} profile
 * @param {string} today  YYYY-MM-DD
 */
function compare(text, credential, profile, today) {
    const checks = [];
    const add = (field, label, expected, found, ok) => checks.push({ field, label, expected, found, ok });

    const name = nameParts(text, profile.full_name);
    if (name.parts.length) {
        add('name', 'Name', profile.full_name, name.found.join(' ') || null,
            name.found.length >= Math.min(2, name.parts.length));
    }

    // The number on THIS document, and (for council documents) the council registration number
    const isNrc = credential.type === 'national_id';
    if (credential.number) {
        add('number', isNrc ? 'NRC number' : 'Document number', isNrc ? '(hidden)' : credential.number,
            null, containsNumber(text, credential.number));
    }
    if (!isNrc && profile.registration_number && ['practising_licence', 'registration_certificate'].includes(credential.type)
        && squash(profile.registration_number) !== squash(credential.number)) {
        add('registration_number', 'Council registration number', profile.registration_number, null,
            containsNumber(text, profile.registration_number));
    }

    if (['practising_licence', 'registration_certificate'].includes(credential.type) && profile.regulator) {
        const named = Object.keys(COUNCILS).filter(k => COUNCILS[k].test(text));
        add('council', 'Council', profile.regulator, named.join(', ') || null, named.includes(profile.regulator));
    }

    if (credential.type === 'practising_licence' || credential.expires_on) {
        const expiry = findExpiry(text);
        if (credential.expires_on) add('expires_on', 'Expiry date', credential.expires_on, expiry, expiry === credential.expires_on);
        if (expiry) add('in_date', 'Still in date', `after ${today}`, expiry, expiry >= today);
    }
    return checks;
}

/**
 * Scan one document file.
 * @returns {Promise<{outcome: 'match'|'mismatch'|'unreadable', method: 'pdf_text'|'ocr', details: object}>}
 */
async function scanDocument(file, mime, credential, profile, today = new Date(Date.now() + 2 * 3600e3).toISOString().slice(0, 10)) {
    const isPdf = mime === 'application/pdf' || file.toLowerCase().endsWith('.pdf');
    const method = isPdf ? 'pdf_text' : 'ocr';
    let text = '', qr = null;
    if (isPdf) {
        text = await pdfText(file).catch(() => '');
    } else {
        const img = await loadImage(file);
        if (img && img.bitmap.width >= 200 && img.bitmap.height >= 100) {   // too small to hold a readable document otherwise
            text = await imageText(img);
            try { qr = describeQr(imageQr(img)); } catch (e) { qr = null; }
        }
    }
    const readable = text.replace(/\s+/g, '').length >= MIN_TEXT;

    const details = { qr };
    if (!readable) {
        details.hint = isPdf
            ? 'This PDF has no text inside (it is probably a scan). Open it and check it by eye, or ask for a clear photo.'
            : 'The photo could not be read. It may be blurred, dark or at an angle. Open it and check it by eye.';
        return { outcome: 'unreadable', method, details };
    }
    details.checks = compare(text, credential, profile, today);
    // keep a short extract for the reviewer, but never the text of a national ID
    if (credential.type !== 'national_id') details.excerpt = text.replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim().slice(0, 1500);
    const outcome = details.checks.every(c => c.ok) ? 'match' : 'mismatch';
    return { outcome, method, details };
}

module.exports = { scanDocument, stop, findDates, findExpiry, containsNumber, compare, describeQr };
