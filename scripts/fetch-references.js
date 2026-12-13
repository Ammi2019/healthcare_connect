// Downloads the reference documents that have a direct PDF link into docs/references/files/,
// and lists the ones to save by hand. Safe to run again: files already there are skipped.
//   npm run references:fetch
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'docs', 'references');
const sources = require(path.join(DIR, 'sources.json'));

(async () => {
    const byHand = [];
    let saved = 0, skipped = 0, failed = 0;
    for (const s of sources) {
        const target = path.join(DIR, s.file);
        if (fs.existsSync(target)) { skipped++; continue; }
        if (!s.pdf) { byHand.push(s); continue; }
        process.stdout.write(`Downloading ${s.code} ... `);
        try {
            const res = await fetch(s.pdf, { redirect: 'follow', signal: AbortSignal.timeout(120000) });
            const buf = Buffer.from(await res.arrayBuffer());
            if (!res.ok || buf.subarray(0, 4).toString() !== '%PDF') throw new Error(res.ok ? 'not a PDF' : `HTTP ${res.status}`);
            fs.mkdirSync(path.dirname(target), { recursive: true });
            fs.writeFileSync(target, buf);
            saved++; console.log(`saved (${Math.round(buf.length / 1024)} KB)`);
        } catch (err) {
            failed++; console.log(`failed: ${err.message}`);
            byHand.push(s);
        }
    }
    console.log(`\n${saved} downloaded, ${skipped} already there, ${failed} failed.`);
    if (byHand.length) {
        console.log('\nSave these by hand into docs/references/files/ (see docs/references/README.md):');
        for (const s of byHand) console.log(`  ${s.file.padEnd(42)} ${s.url || 'ask the Ministry of Health'}`);
    }
})();
