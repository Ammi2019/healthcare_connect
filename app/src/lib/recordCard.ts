// The OPD Patient Record Card (adult and paediatric), used as the standard assessment for
// general patients. One place for its sections and labels, so the form the health worker fills
// in, the record the patient reads and the printed PDF all follow the same card.
// (The card's letterhead is not used.)
import type { Encounter } from './api';

export type CardType = 'adult' | 'paediatric';
export const cardTitle = (c: CardType) => (c === 'paediatric' ? 'Paediatric patient record' : 'Adult patient record');
/** Adult card from 15 years, paediatric under 15 (as the server decides). */
export const cardForAge = (age: number | null | undefined): CardType => (age !== null && age !== undefined && age < 15 ? 'paediatric' : 'adult');

export const PATIENT_DETAILS: [string, string][] = [
    ['address', 'Address'], ['chief', 'Chief'], ['district', 'District'], ['religion', 'Religion'],
    ['next_of_kin_name', 'Name of next of kin'], ['next_of_kin_address', 'Address of next of kin'],
];

export const IMMUNISATIONS: [string, string][] = [
    ['bcg_opv0', 'BCG + OPV 0'],
    ['dose1', 'OPV 1 + HepB-Hib 1 + PCV 1 + Rota 1'],
    ['dose2', 'OPV 2 + HepB-Hib 2 + PCV 2 + Rota 2'],
    ['dose3', 'OPV 3 + HepB-Hib 3 + PCV 3 + Rota 3'],
    ['opv4', 'OPV 4'],
    ['measles_9m', 'Measles (9 months)'],
    ['measles_18m', 'Measles (18 months)'],
];

export const RDT: Record<string, string> = { positive: 'Positive', negative: 'Negative', invalid: 'Invalid', not_done: 'Not done' };

export const OUTCOME: [string, string][] = [
    ['admitted_to_ward', 'Admitted to ward'],
    ['final_diagnosis', 'Final diagnosis on discharge/death'],
    ['unconfirmed_diagnosis', 'Unconfirmed diagnosis on discharge/death'],
];

/** The card's "Medical history" lines for this card type, as [label, value]. */
export function historyLines(e: Pick<Encounter, 'presenting_complaint' | 'history_of_complaint' | 'systems_review' | 'histories'>, card: CardType): [string, string | null][] {
    const h = e.histories || {};
    const p = h.paediatric || {};
    const lines: [string, string | null][] = [
        ['Chief complaints', e.presenting_complaint],
        ['History of presenting complaints', e.history_of_complaint],
        ['Review of systems (CVS, RS, GIT, GUT, MS, CNS)', e.systems_review ?? null],
    ];
    if (card === 'adult' && h.obs_gynae) lines.push(['LMP', h.obs_gynae.lmp || null]);   // women only
    if (card === 'paediatric') {
        lines.push(['Birth/neonatal history', p.birth_history || null]);
        const given: string[] = Array.isArray(p.immunisations) ? p.immunisations : [];
        lines.push(['Immunisation history', given.length ? IMMUNISATIONS.filter(([k]) => given.includes(k)).map(([, l]) => '✓ ' + l).join('\n') : p.immunisation_history || null]);
    }
    lines.push(['Past medical history', h.past_medical || null], ['Drug history', h.drug_history || null], ['Family history', h.family_history || null]);
    if (card === 'adult') lines.push(['Social history', h.social_history || null]);
    if (h.allergies) lines.push(['Allergies', h.allergies]);
    return lines;
}

/** The card's observations as [label, value], from one set of vitals. */
export function observationLines(v: Record<string, any> | undefined): [string, string][] {
    if (!v) return [];
    const out: [string, string][] = [];
    if (v.systolic_mmhg) out.push(['BP', `${v.systolic_mmhg}/${v.diastolic_mmhg ?? '—'} mmHg`]);
    if (v.pulse_bpm) out.push(['Pulse', `${v.pulse_bpm} /min`]);
    if (v.temperature_c) out.push(['Temperature', `${Number(v.temperature_c)} °C`]);
    if (v.weight_kg) out.push(['Weight', `${Number(v.weight_kg)} kg`]);
    if (v.glucose_mmol_l) out.push([v.glucose_test === 'fbs' ? 'FBS' : 'RBS', `${Number(v.glucose_mmol_l)} mmol/L`]);
    if (v.malaria_rdt) out.push(['RDT', RDT[v.malaria_rdt] || v.malaria_rdt]);
    const extra: [string, string, string][] = [['resp_rate', 'Breathing rate', '/min'], ['spo2_pct', 'Oxygen saturation', '%'], ['height_cm', 'Height', 'cm'],
        ['muac_cm', 'MUAC', 'cm'], ['head_circumference_cm', 'Head circumference', 'cm'], ['pain_score', 'Pain', '/10']];
    for (const [k, l, u] of extra) if (v[k] !== null && v[k] !== undefined) out.push([l, `${Number(v[k])} ${u}`]);
    return out;
}

export const diagnosisText = (d: Encounter['diagnoses'][number]) =>
    `${d.notes && !d.icd10_title && !d.icd11_title ? d.notes : d.icd11_title || d.icd10_title || d.notes || ''}${d.icd10_code ? ` (ICD-10 ${d.icd10_code})` : ''}${d.icd11_code ? ` (ICD-11 ${d.icd11_code})` : ''}`;
