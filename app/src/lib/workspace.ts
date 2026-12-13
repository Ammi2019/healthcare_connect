// Clinician workspace logic shared by the form screen: answer keys, lab result flags, immunisation
// status and "is this field filled?". The same rules as the Clinician Services Mockup and as the
// server's src/lib/workspace.js (which writes the readable record).
import type { WsCatalogue, WsDiagnosis, WsField, WsForm, WsValues } from './api';

export const fieldKey = (form: WsForm, si: number, fi: number) => `${form.id}:${si}:${fi}`;
export const yes = (v: unknown) => v === true;
export const str = (v: unknown) => (v === undefined || v === null ? '' : String(v));

export const ROS_STATUS = ['No complaints', 'Complaints present', 'Not asked'];
export const EXAM_STATUS = ['Normal', 'Abnormal', 'Not examined'];
export const IMAGING_URGENCY = ['Not requested', 'Routine', 'Urgent'];
export const IMAGING_REPORT = ['Awaiting report', 'Report available'];
export const IMM_RECORD = ['Given', 'Not given', 'Deferred – contraindication', 'Refused by caregiver', 'Vaccine out of stock'];

/** H (high) or L (low) when a number is outside a reference range such as "11.0–18.0" or "up to 6.7". */
export function labFlag(val: unknown, ref: string): '' | 'H' | 'L' {
    const s = str(val);
    const v = parseFloat(s);
    if (s === '' || Number.isNaN(v) || !ref) return '';
    let m = ref.match(/^([\d.]+)–([\d.]+)/);
    if (m) return v < parseFloat(m[1]!) ? 'L' : v > parseFloat(m[2]!) ? 'H' : '';
    m = ref.match(/^(?:up to|≤)\s*([\d.]+)/);
    return m && v > parseFloat(m[1]!) ? 'H' : '';
}

export type ImmRow = {
    id: string; name: string; visit: string; dueDate: string; code: 'given' | 'up' | 'due' | 'missed' | 'late' | 'na';
    status: string; lateNote: string;
};

/** Each vaccine's status for a child born on `dob` (Zambia EPI under-five card; R21 malaria vaccine). */
export function immunisation(cat: WsCatalogue, key: string, values: WsValues, dob: string | null): { rows: ImmRow[]; ageText: string; malaria: boolean } {
    const malaria = values[`${key}:imm:malaria`] !== 'No';
    if (!dob) return { rows: [], ageText: 'Date of birth not recorded', malaria };
    const DAY = 86400000;
    const born = new Date(dob + 'T00:00:00');
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const ageD = Math.floor((today.getTime() - born.getTime()) / DAY);
    const given = (id: string) => values[`${key}:imm:r:${id}`] === 'Given';
    const rows: ImmRow[] = [];
    for (const vis of cat.immunisation) {
        for (const v of vis.vax) {
            const g = given(v.id), grace = v.grace || 28;
            let code: ImmRow['code'], status: string;
            if (v.malaria && !malaria) { code = 'na'; status = 'Not in this district'; }
            else if (v.girls) { code = g ? 'given' : ageD < v.due ? 'up' : 'due'; status = g ? 'Given' : ageD < v.due ? 'Upcoming' : 'Due (girls)'; }
            else if (v.ifMissed && given(v.ifMissed)) { code = 'na'; status = 'Not needed'; }
            else if (g) { code = 'given'; status = 'Given'; }
            else if (ageD < v.due) { code = 'up'; status = 'Upcoming'; }
            else if (v.max && ageD > v.max) { code = 'late'; status = 'Missed – too late'; }
            else if (ageD < v.due + grace) { code = 'due'; status = 'Due now'; }
            else { code = 'missed'; status = 'Missed – catch up'; }
            rows.push({ id: v.id, name: v.n, visit: vis.age, dueDate: new Date(born.getTime() + v.due * DAY).toISOString().slice(0, 10),
                code, status, lateNote: code === 'late' ? v.lateNote || '' : '' });
        }
    }
    const ageText = ageD < 0 ? 'Not born yet' : ageD < 84 ? `${Math.floor(ageD / 7)} weeks`
        : ageD < 730 ? `${Math.floor(ageD / 30.44)} months` : `${Math.floor(ageD / 365.25)} years ${Math.floor((ageD % 365.25) / 30.44)} months`;
    return { rows, ageText, malaria };
}

/** Is a field filled in? (for the "x of y fields" progress, as in the mockup) */
export function fieldFilled(cat: WsCatalogue, f: WsField, key: string, values: WsValues): boolean {
    switch (f.type) {
        case 'chk': return f.extra.split(',').some((_, oi) => yes(values[`${key}:${oi}`]));
        case 'dx': return ((values[`${key}:list`] as WsDiagnosis[] | undefined) || []).length > 0;
        case 'lab': case 'lablink': return Object.keys(values).some(k => k.startsWith(`${key}:lab:`) && /:lab:\d+:\d+$/.test(k) && yes(values[k]));
        case 'img': return f.extra.split(',').some((_, mi) => { const u = str(values[`${key}:i${mi}:urg`]); return !!u && u !== 'Not requested'; });
        case 'imm': return cat.immunisation.some(v => v.vax.some(x => values[`${key}:imm:r:${x.id}`] === 'Given'));
        default: return str(values[key]) !== '';
    }
}
