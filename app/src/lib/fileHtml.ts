// The patient's health file as a printable page (used to make the PDF the patient downloads,
// prints or sends). Plain HTML and CSS so it looks the same from a phone or a browser.
import type { PatientFile } from './api';
import { formatDate, formatDateTime, placeText } from './format';
import { cardForAge, cardTitle, diagnosisText, historyLines, observationLines, OUTCOME, PATIENT_DETAILS } from './recordCard';

export const SUMMARY: [string, string][] = [
    ['allergies', 'Allergies'], ['chronic_conditions', 'Long-term conditions'], ['current_medicines', 'Current medicines'],
    ['past_medical', 'Past illnesses'], ['past_surgical', 'Operations'], ['obstetric_history', 'Pregnancies'],
    ['family_history', 'Family history'], ['social_history', 'Social history'], ['immunisations', 'Immunisations'],
];

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const row = (k: string, v: unknown) => (v === null || v === undefined || v === '' ? '' : `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`);
const TRIAGE: Record<string, string> = { emergency: 'EMERGENCY', priority: 'Priority', non_urgent: 'Non-urgent' };

export function fileHtml(f: PatientFile, printedOn = new Date()): string {
    const p = f.patient;
    const sex = p.sex === 'female' ? 'Female' : p.sex === 'male' ? 'Male' : p.sex;
    const visits = f.encounters.map(e => {
        const card = cardForAge(e.age_at_visit);
        const v = e.vitals[e.vitals.length - 1];
        const det = e.patient_details || {};
        const primary = e.diagnoses.find(d => d.is_primary) || e.diagnoses[0];
        const section = (title: string, body: string) => `<h4>${esc(title)}</h4><table>${body}</table>`;
        const triageSigns = e.triage ? [...e.triage.emergency_signs, ...e.triage.priority_signs] : [];
        return `
        <section class="visit">
          <h3>${esc(e.form_id || (e.module_code && e.module_code !== 'opd') ? e.module_name : cardTitle(card))} · ${esc(formatDateTime(e.encounter_at))}</h3>
          ${e.form_id && e.form_summary ? e.form_summary.map(sec => section(sec.section, sec.items.map(it => row(it.label, it.value)).join(''))).join('') : `
          ${e.triage ? section('Emergency triage (WHO ETAT)', row('Category', TRIAGE[e.triage.category] + (triageSigns.length ? ': ' + triageSigns.join(', ') : ''))) : ''}
          ${section('Observations/vitals', observationLines(v).map(([l, val]) => row(l, val)).join('') || row('Recorded', 'None'))}
          ${Object.keys(det).length ? section('Patient details', PATIENT_DETAILS.map(([k, l]) => row(l, det[k])).join('')) : ''}
          ${section('Medical history', historyLines(e, card).map(([l, val]) => row(l, val || '—')).join(''))}
          ${section('On examination', row('Findings', e.examination_notes || Object.entries(e.examination || {}).map(([k, x]) => `${k}: ${x.status === 'abnormal' ? x.findings : x.status}`).join('; ') || '—'))}
          ${Object.keys(e.module_data || {}).length ? section(e.module_name, Object.entries(e.module_data).map(([k, val]) => row(k.replace(/_/g, ' '), Array.isArray(val) ? val.join(', ') : typeof val === 'boolean' ? (val ? 'Yes' : 'No') : val)).join('')) : ''}
          ${section('Provisional diagnosis', e.diagnoses.map(d => row(d.is_primary ? 'Diagnosis' : 'Other diagnosis', diagnosisText(d))).join('') || row('Diagnosis', '—'))}
          ${section('Laboratory investigations', e.investigations.map(i => row(i.test, i.result || i.status.replace(/_/g, ' '))).join('') || row('Tests', '—'))}
          ${section('Management', row('Plan', e.plan || '—') + e.medications.map(m => row('Medicine', [m.drug, m.dose, m.route, m.frequency, m.duration].filter(Boolean).join(' '))).join('')
              + (e.referral ? row('Referred to', `${e.referral.to_facility} (${e.referral.urgency}): ${e.referral.reason}`) : '') + row('Review', e.follow_up_on ? formatDate(e.follow_up_on) : null))}`}
          ${(e.prescriptions || []).length ? section('Prescriptions', (e.prescriptions || []).map(rx => row(rx.rx_number || '', rx.items.map(i => `${i.medicine} ${i.dosage_form} ${i.strength}: ${i.dose} ${i.frequency_label}${i.duration_days ? ` for ${i.duration_days} days` : ''} (qty ${i.quantity} ${i.unit})`).join('; ') + ` — ${rx.status.replace(/_/g, ' ')}`)).join('')) : ''}
          ${e.form_id ? '' : section('Diagnosis', row('OPD diagnosis', primary ? diagnosisText(primary) : '—') + OUTCOME.map(([k, l]) => row(l, e.outcome?.[k])).join(''))}
          ${section('Staff', row('Staff', `${e.practitioner_name} (${e.cadre_name})`) + row('Signed', e.signed_at ? formatDateTime(e.signed_at) : 'Not signed'))}
          ${e.amendments.length ? section('Corrections', e.amendments.map(a => row(formatDateTime(a.created_at), `${a.field}: ${a.new_value} (${a.reason})`)).join('')) : ''}
        </section>`;
    }).join('');

    return `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Health file ${esc(p.patient_number)}</title>
<style>
  body { font-family: -apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif; color: #14232B; margin: 28px; font-size: 12.5px; line-height: 1.45; }
  header { border-bottom: 3px solid #0B6E69; padding-bottom: 10px; margin-bottom: 16px; }
  .brand { color: #0B6E69; font-weight: 700; letter-spacing: .02em; }
  h1 { font-size: 22px; margin: 6px 0 2px; } h2 { font-size: 15px; color: #0B6E69; margin: 22px 0 8px; }
  h3 { font-size: 13.5px; margin: 0 0 4px; } h4 { font-size: 10.5px; letter-spacing: .06em; color: #0B6E69; margin: 10px 0 2px; text-transform: uppercase; }
  td { white-space: pre-line; }
  table { width: 100%; border-collapse: collapse; } th, td { text-align: left; vertical-align: top; padding: 4px 6px; border-bottom: 1px solid #E3E9EB; }
  th { width: 34%; color: #5A6B73; font-weight: 600; }
  .visit { border: 1px solid #D9E1E4; border-radius: 8px; padding: 10px 12px; margin-bottom: 12px; page-break-inside: avoid; }
  footer { margin-top: 24px; color: #5A6B73; font-size: 11px; border-top: 1px solid #D9E1E4; padding-top: 8px; }
</style></head><body>
<header>
  <div class="brand">Healthcare Connect · Patient health file</div>
  <h1>${esc(p.full_name)}</h1>
  <div>Patient number <b>${esc(p.patient_number)}</b></div>
</header>
<table>
  ${row('Date of birth', p.date_of_birth ? `${formatDate(p.date_of_birth)}${p.age_years !== null ? ` (${p.age_years} years)` : ''}` : null)}
  ${row('Sex', sex)}
  ${row('Lives in', placeText(p))}
  ${row('Phone', p.phone)}
</table>
<h2>Health summary</h2>
<table>${SUMMARY.map(([k, l]) => row(l, f.standing_history?.[k] || 'Not recorded')).join('')}</table>
<h2>Visit records (${f.encounters.length})</h2>
${visits || '<p>No visit records yet.</p>'}
<footer>Printed ${esc(formatDateTime(printedOn.toISOString()))}. Confidential: this file belongs to the patient named above.
Signed visit records cannot be changed; corrections are shown with their date.</footer>
</body></html>`;
}

export const pdfName = (f: PatientFile) => `Health-file-${f.patient.patient_number}.pdf`;
