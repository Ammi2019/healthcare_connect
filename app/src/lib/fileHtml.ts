// The patient's health file as a printable page (used to make the PDF the patient downloads,
// prints or sends). Plain HTML and CSS so it looks the same from a phone or a browser.
import type { PatientFile } from './api';
import { formatDate, formatDateTime, placeText } from './format';
import { VITALS } from '@/components/VisitRecord';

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
        const v = e.vitals[e.vitals.length - 1];
        const vitals = v ? VITALS.filter(([k]) => v[k] !== null && v[k] !== undefined).map(([k, l, u]) => `${esc(l)} ${esc(v[k])}${u ? ' ' + esc(u) : ''}`).join(' · ') : '';
        return `
        <section class="visit">
          <h3>${esc(formatDateTime(e.encounter_at))} · ${esc(e.module_name)}</h3>
          <p class="by">${esc(e.practitioner_name)} (${esc(e.cadre_name)})${e.signed_at ? ' · signed' : ''}</p>
          <table>
            ${e.triage ? row('Triage', TRIAGE[e.triage.category] + ([...e.triage.emergency_signs, ...e.triage.priority_signs].length ? ': ' + [...e.triage.emergency_signs, ...e.triage.priority_signs].join(', ') : '')) : ''}
            ${row('Reason for visit', e.presenting_complaint)}
            ${row('History', e.history_of_complaint)}
            ${row('Vital signs', vitals)}
            ${e.diagnoses.map(d => row(d.is_primary ? 'Diagnosis' : 'Other diagnosis',
                `${d.icd11_title || d.icd10_title || d.notes || ''}${d.icd10_code ? ` (ICD-10 ${d.icd10_code})` : ''}${d.icd11_code ? ` (ICD-11 ${d.icd11_code})` : ''}${d.certainty !== 'confirmed' ? ` — ${d.certainty}` : ''}`)).join('')}
            ${row('Assessment', e.assessment_notes)}
            ${e.medications.map(m => row('Medicine', [m.drug, m.dose, m.route, m.frequency, m.duration].filter(Boolean).join(' '))).join('')}
            ${e.investigations.map(i => row('Test', `${i.test}${i.result ? ': ' + i.result : ` (${i.status.replace(/_/g, ' ')})`}`)).join('')}
            ${row('Plan', e.plan)}
            ${e.referral ? row('Referred to', `${e.referral.to_facility} (${e.referral.urgency}): ${e.referral.reason}`) : ''}
            ${row('Follow-up', e.follow_up_on ? formatDate(e.follow_up_on) : null)}
            ${e.amendments.map(a => row(`Correction ${formatDateTime(a.created_at)}`, `${a.field}: ${a.new_value} (${a.reason})`)).join('')}
          </table>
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
  h3 { font-size: 13.5px; margin: 0; } .by { color: #5A6B73; margin: 2px 0 8px; }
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
