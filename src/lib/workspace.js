// The clinician workspace: the assessment forms from the Clinician Services Mockup, which is the
// platform's only assessment tool for new visits. The catalogue (services, forms, sections, fields,
// laboratory tests, immunisation schedule) is data in src/data/workspace-forms.json; this file
// expands a form, checks saved answers, and turns answers into a readable record.
//
// A form's answers are one flat object, keyed like the mockup:
//   <form>:<section>:<field>               the field's value (text, number, date, choice)
//   <form>:<section>:<field>:<option>      a ticked option of a "select all that apply" field
//   <form>:<section>:<field>:f<i> / :n     ROS / examination: complaint or finding i ticked, notes
//   <form>:<section>:<field>:list          diagnoses: [{ sys, code, title, certainty, basis }]
//   <form>:<section>:<field>:lab:<d>:<t>   a laboratory test requested; ...:r<i> its result, ...:text free text
//   <form>:<section>:<field>:i<m>:urg|site|ind|rs|date|rep|rc|cc   an imaging request and its report
//   <form>:<section>:<field>:imm:r|d|why:<vaccine>, ...:imm:malaria   immunisation record
//   <form>:<section>:comment, <form>:general   comments
const catalogue = require('../data/workspace-forms.json');

const FORMS = new Map();
for (const g of catalogue.groups) {
    for (const f of g.forms) {
        // Every clinical form starts with triage & vital signs and ends with diagnosis & plan,
        // unless it is a complete card of its own (the mockup's "own" forms)
        const sections = f.own ? f.sections : [catalogue.pre, ...f.sections, catalogue.post];
        FORMS.set(f.id, { ...f, group: g.name, sections });
    }
}

const getForm = id => FORMS.get(id) || null;

/** The services menu: groups and their forms (names and standards only). */
function menu() {
    return catalogue.groups.map(g => ({ name: g.name, forms: g.forms.map(f => ({ id: f.id, name: f.name, standards: f.standards })) }));
}

// ---------- Checking saved answers ----------
const KEY = /^[A-Za-z0-9:_-]{1,120}$/;
const isPlain = o => o !== null && typeof o === 'object' && !Array.isArray(o);

/**
 * Clean the answers sent by the app. Returns { values, error }.
 * Only keys that belong to this form are kept; text is trimmed and capped.
 */
function cleanValues(formId, raw) {
    if (!isPlain(raw)) return { error: 'Send the answers as an object.' };
    const keys = Object.keys(raw);
    if (keys.length > 3000) return { error: 'Too many answers.' };
    const out = {};
    for (const k of keys) {
        if (!KEY.test(k) || !(k.startsWith(formId + ':'))) continue;
        const v = raw[k];
        if (v === null || v === '' || v === false) continue;
        if (typeof v === 'boolean' || typeof v === 'number') { out[k] = v; continue; }
        if (typeof v === 'string') { out[k] = v.slice(0, 8000); continue; }
        if (Array.isArray(v) && k.endsWith(':list')) {
            out[k] = v.slice(0, 30).filter(isPlain).map(d => ({
                sys: d.sys === 'ICD-10' ? 'ICD-10' : 'ICD-11',
                code: String(d.code || '').slice(0, 20), title: String(d.title || '').slice(0, 300),
                certainty: ['Suspected', 'Confirmed'].includes(d.certainty) ? d.certainty : '',
                basis: String(d.basis || '').slice(0, 1000),
            })).filter(d => d.code);
        }
    }
    return { values: out };
}

// ---------- Reading answers back ----------
const yes = v => v === true || v === 'true';

/** Every diagnosis field's list, in form order (the first is the primary diagnosis). */
function diagnosesOf(form, values) {
    const out = [];
    form.sections.forEach((s, si) => s.fields.forEach((f, fi) => {
        if (f.type === 'dx') out.push(...(values[`${form.id}:${si}:${fi}:list`] || []));
    }));
    return out;
}

/** Vital signs written in the triage section, as numbers the vitals table accepts (anything else is left out). */
function vitalsOf(form, values) {
    const s0 = form.sections.findIndex(s => s.title === catalogue.pre.title);
    if (s0 < 0) return null;
    const get = label => {
        const fi = form.sections[s0].fields.findIndex(f => f.label === label);
        return fi < 0 ? undefined : values[`${form.id}:${s0}:${fi}`];
    };
    const num = (label, lo, hi) => {
        const n = parseFloat(get(label));
        return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
    };
    const bp = String(get('Blood pressure') || '').match(/^\s*(\d{2,3})\s*\/\s*(\d{2,3})\s*$/);
    const v = {
        temperature_c: num('Temperature', 25, 45), pulse_bpm: num('Pulse', 20, 250), resp_rate: num('Respiratory rate', 4, 80),
        spo2_pct: num('SpO₂', 50, 100), weight_kg: num('Weight', 0.3, 400),
        systolic_mmhg: bp && +bp[1] >= 40 && +bp[1] <= 300 ? +bp[1] : null,
        diastolic_mmhg: bp && +bp[2] >= 20 && +bp[2] <= 200 ? +bp[2] : null,
    };
    for (const k of ['pulse_bpm', 'resp_rate', 'spo2_pct']) if (v[k] !== null) v[k] = Math.round(v[k]);
    return Object.values(v).some(x => x !== null) ? v : null;
}

const labFlag = (val, ref) => {
    const v = parseFloat(val);
    if (val === '' || val === undefined || Number.isNaN(v) || !ref) return '';
    let m = String(ref).match(/^([\d.]+)–([\d.]+)/);
    if (m) return v < parseFloat(m[1]) ? 'L' : v > parseFloat(m[2]) ? 'H' : '';
    m = String(ref).match(/^(?:up to|≤)\s*([\d.]+)/);
    return m && v > parseFloat(m[1]) ? 'H' : '';
};

/** Immunisation status of each vaccine for a child born on `dob`, as of `on` (the mockup's rules). */
function immunisationStatus(key, values, dob, on = new Date()) {
    if (!dob) return [];
    const DAY = 86400000;
    const born = new Date(dob + 'T00:00:00');
    const today = new Date(on.toISOString().slice(0, 10) + 'T00:00:00');
    const ageD = Math.floor((today - born) / DAY);
    const malaria = values[`${key}:imm:malaria`] !== 'No';
    const given = id => values[`${key}:imm:r:${id}`] === 'Given';
    const rows = [];
    for (const vis of catalogue.immunisation) {
        for (const v of vis.vax) {
            const g = given(v.id);
            const grace = v.grace || 28;
            let code, status;
            if (v.malaria && !malaria) { code = 'na'; status = 'Not in this district'; }
            else if (v.girls) { code = g ? 'given' : ageD < v.due ? 'up' : 'due'; status = g ? 'Given' : ageD < v.due ? 'Upcoming' : 'Due (girls)'; }
            else if (v.ifMissed && given(v.ifMissed)) { code = 'na'; status = 'Not needed'; }
            else if (g) { code = 'given'; status = 'Given'; }
            else if (ageD < v.due) { code = 'up'; status = 'Upcoming'; }
            else if (v.max && ageD > v.max) { code = 'late'; status = 'Missed – too late'; }
            else if (ageD < v.due + grace) { code = 'due'; status = 'Due now'; }
            else { code = 'missed'; status = 'Missed – catch up'; }
            rows.push({ id: v.id, name: v.n, visit: vis.age, due: new Date(born.getTime() + v.due * DAY).toISOString().slice(0, 10), code, status,
                record: values[`${key}:imm:r:${v.id}`] || '', date: values[`${key}:imm:d:${v.id}`] || '', reason: values[`${key}:imm:why:${v.id}`] || '',
                late_note: code === 'late' ? v.lateNote || '' : '' });
        }
    }
    return rows;
}

/**
 * The record in words: [{ section, items: [{ label, value }] }], only what was filled in.
 * Used by the patient file, the export and share links, so every reader sees the same record.
 */
function summarise(formId, values, { dob = null } = {}) {
    const form = getForm(formId);
    if (!form) return [];
    const out = [];
    form.sections.forEach((s, si) => {
        const items = [];
        s.fields.forEach((f, fi) => {
            const key = `${form.id}:${si}:${fi}`;
            const opts = f.extra ? f.extra.split(',') : [];
            const add = (label, value) => { if (value !== undefined && value !== null && String(value).trim() !== '') items.push({ label, value: String(value) }); };
            switch (f.type) {
                case 'num': case 'txt': add(f.label, values[key] !== undefined ? `${values[key]}${f.extra ? ' ' + f.extra : ''}` : null); break;
                case 'date': case 'time': case 'area': case 'sel': add(f.label, values[key]); break;
                case 'chk': add(f.label, opts.filter((o, oi) => yes(values[`${key}:${oi}`])).join(', ')); break;
                case 'ros': case 'exam': {
                    const st = values[key];
                    if (!st) break;
                    const found = opts.filter((o, oi) => yes(values[`${key}:f${oi}`]));
                    add(f.label, [st, found.length ? found.join(', ') : '', values[`${key}:n`] || ''].filter(Boolean).join(' · '));
                    break;
                }
                case 'dx':
                    (values[`${key}:list`] || []).forEach((d, i) =>
                        add(i === 0 ? 'Primary diagnosis' : 'Diagnosis', `${d.title} (${d.sys} ${d.code})${d.certainty ? ' · ' + d.certainty : ''}${d.basis ? ' · ' + d.basis : ''}`));
                    break;
                case 'lab': case 'lablink':
                    catalogue.lab.forEach((dep, di) => dep.tests.forEach((t, ti) => {
                        const tk = `${key}:lab:${di}:${ti}`;
                        if (!yes(values[tk])) return;
                        const comps = t.comps || [[t.n, '', '']];
                        const res = t.text ? (values[`${tk}:text`] || '') : comps.map((c, ci) => {
                            const r = values[`${tk}:r${ci}`];
                            if (r === undefined || r === '') return null;
                            const fl = labFlag(r, c[1]);
                            return `${comps.length > 1 ? c[0] + ' ' : ''}${r}${c[2] ? ' ' + c[2] : ''}${fl ? ' (' + fl + ')' : ''}`;
                        }).filter(Boolean).join(', ');
                        add(`Lab: ${t.n}`, res ? res : 'Requested');
                    }));
                    break;
                case 'img':
                    opts.forEach((m, mi) => {
                        const b = `${key}:i${mi}`;
                        const urg = values[`${b}:urg`];
                        if (!urg || urg === 'Not requested') return;
                        add(`Imaging: ${m}`, [urg, values[`${b}:site`], values[`${b}:ind`], values[`${b}:rs`] || 'Awaiting report', values[`${b}:rep`]].filter(Boolean).join(' · '));
                    });
                    break;
                case 'imm':
                    immunisationStatus(key, values, dob).filter(r => r.record || r.code === 'missed' || r.code === 'due').forEach(r =>
                        add(`Immunisation: ${r.name}`, [r.record || r.status, r.date, r.reason].filter(Boolean).join(' · ')));
                    break;
                default: add(f.label, values[key]);
            }
        });
        if (values[`${form.id}:${si}:comment`]) items.push({ label: 'Comments', value: values[`${form.id}:${si}:comment`] });
        if (items.length) out.push({ section: s.title, items });
    });
    if (values[`${form.id}:general`]) out.push({ section: 'General comments', items: [{ label: "Clinician's comments", value: values[`${form.id}:general`] }] });
    return out;
}

/** What still needs doing before the record can be signed: { field: message }.
 *  Owner's rules (November 2026): the only required answer is a diagnosis; a record always needs one.
 *  Its status (suspected or confirmed) is optional and is kept as a working diagnosis when left blank. */
function signingProblems(formId, values) {
    const form = getForm(formId);
    if (!form) return { form: 'This visit has no form.' };
    if (!diagnosesOf(form, values || {}).length) return { diagnosis: 'Add at least one diagnosis (ICD-10 or ICD-11).' };
    return {};
}

module.exports = { catalogue, menu, getForm, cleanValues, summarise, signingProblems, diagnosesOf, vitalsOf, immunisationStatus, labFlag };
