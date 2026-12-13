// A signed prescription, or a dispensing record, as a printable page: used to make the PDF the
// prescriber, patient or pharmacist downloads, prints or sends. The prescription number is
// printed large so any pharmacy on the platform can look the prescription up.
import { FREQUENCY_LABEL, RX_STATUS, type Dispensing, type Prescription } from './api';
import { formatDate, formatDateTime } from './format';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const qty = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
const OUTCOME: Record<string, string> = { dispensed: 'Dispensed in full', partial: 'Partly dispensed', out_of_stock: 'Out of stock', substituted: 'Substituted' };

const STYLE = `
  body { font-family: -apple-system, 'Segoe UI', Roboto, Arial, sans-serif; color: #14232B; margin: 28px; font-size: 13px; }
  .top { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #14232B; padding-bottom: 10px; }
  .kind { font-size: 18px; font-weight: 700; letter-spacing: 2px; }
  .no { font-family: 'Courier New', monospace; font-size: 20px; font-weight: 700; text-align: right; }
  .muted { color: #5A6B73; }
  h3 { font-size: 13px; letter-spacing: 1px; margin: 18px 0 6px; text-transform: uppercase; }
  table { width: 100%; border-collapse: collapse; }
  th, td { text-align: left; vertical-align: top; padding: 6px 8px; border: 1px solid #C9D3D7; }
  th { background: #EEF2F3; font-weight: 600; }
  .grid td { border: none; padding: 2px 8px 2px 0; }
  .sig { margin-top: 22px; display: flex; gap: 40px; }
  .sig div { flex: 1; border-top: 1px solid #14232B; padding-top: 4px; }
  .note { margin-top: 18px; font-size: 11px; color: #5A6B73; }
  .cd { color: #9A3412; font-weight: 600; }`;

function header(kind: string, number: string, sub: string) {
    return `<div class="top"><div><div class="kind">${esc(kind)}</div><div class="muted">Healthcare Connect · ${esc(sub)}</div></div>
      <div class="no">${esc(number)}</div></div>`;
}

function people(rx: Prescription) {
    const sex = rx.patient_sex === 'female' ? 'Female' : rx.patient_sex === 'male' ? 'Male' : rx.patient_sex;
    return `<table class="grid">
      <tr><td><b>Patient</b></td><td>${esc(rx.patient_name)} · ${esc(rx.patient_number)} · ${rx.patient_age ?? '—'} years · ${esc(sex)}</td></tr>
      ${rx.patient_allergies !== undefined ? `<tr><td><b>Allergies</b></td><td>${esc(rx.patient_allergies || 'None recorded')}</td></tr>` : ''}
      <tr><td><b>Diagnosis</b></td><td>${esc(rx.diagnoses.map(d => [d.text, d.icd10_code && `ICD-10 ${d.icd10_code}`].filter(Boolean).join(' ')).join('; ') || '—')}</td></tr>
      <tr><td><b>Prescriber</b></td><td>${esc(rx.prescriber_name)} · ${esc(rx.prescriber_cadre)} · ${esc(rx.prescriber_regulator)} ${esc(rx.prescriber_registration || '')}</td></tr>
      <tr><td><b>Service</b></td><td>${esc(rx.service)} · visit ${esc(formatDateTime(rx.encounter_at))}</td></tr>
    </table>`;
}

function directions(i: Prescription['items'][number]) {
    return `${esc(i.dose)} ${esc(FREQUENCY_LABEL[i.frequency] || i.frequency)}${i.duration_days ? ` for ${i.duration_days} days` : ''}`;
}

/** The prescription the prescriber signed. */
export function prescriptionHtml(rx: Prescription): string {
    const rows = rx.items.map((i, n) => `<tr>
        <td>${n + 1}</td>
        <td><b>${esc(i.medicine)}</b><br>${esc(i.dosage_form)} ${esc(i.strength)}${i.controlled ? ' <span class="cd">(controlled)</span>' : ''}</td>
        <td>${esc(i.route)}</td>
        <td>${directions(i)}${i.instructions ? `<br><span class="muted">${esc(i.instructions)}</span>` : ''}</td>
        <td>${qty(i.quantity)} ${esc(i.unit)}</td></tr>`).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(rx.rx_number || 'Prescription')}</title><style>${STYLE}</style></head><body>
      ${header('PRESCRIPTION', rx.rx_number || 'DRAFT — NOT VALID', rx.signed_at ? `Signed ${formatDateTime(rx.signed_at)}` : 'Not signed')}
      ${people(rx)}
      <h3>Medicines</h3>
      <table><tr><th>#</th><th>Medicine and formulation</th><th>Route</th><th>Directions</th><th>Quantity</th></tr>${rows}</table>
      <p><b>Status:</b> ${esc(RX_STATUS[rx.status])}${rx.status === 'cancelled' ? ` — ${esc(rx.cancel_reason || '')}` : ''}</p>
      <div class="sig"><div>Prescriber: ${esc(rx.prescriber_name)}<br><span class="muted">Signed electronically ${rx.signed_at ? esc(formatDateTime(rx.signed_at)) : '—'}</span></div>
        <div>Dispensed by<br><span class="muted">&nbsp;</span></div></div>
      <p class="note">Any pharmacy on Healthcare Connect can look this prescription up by its number. Medicines are given only up to the prescribed quantity; if only part is given, the rest can be collected later on the same number. Printed ${esc(formatDateTime(new Date()))}.</p>
    </body></html>`;
}

/** One dispensing record (what the pharmacy gave on one occasion). */
export function dispensingHtml(rx: Prescription, d: Dispensing): string {
    const rows = d.items.map(di => {
        const i = rx.items.find(x => x.id === di.prescription_item_id);
        return `<tr><td><b>${esc(i ? i.medicine : '?')}</b><br>${esc(i ? `${i.dosage_form} ${i.strength}` : '')}</td>
          <td>${esc(OUTCOME[di.outcome] || di.outcome)}${di.substitute ? `<br><span class="muted">Given: ${esc(di.substitute)}</span>` : ''}</td>
          <td>${qty(di.quantity)} ${esc(i ? i.unit : '')}</td>
          <td>${esc(di.batch_number || '—')}</td><td>${di.expiry_date ? esc(formatDate(di.expiry_date)) : '—'}</td>
          <td>${esc(di.controlled_register_ref || '')}</td></tr>`;
    }).join('');
    return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.dispensing_number)}</title><style>${STYLE}</style></head><body>
      ${header('DISPENSING RECORD', d.dispensing_number, `Dispensed ${formatDateTime(d.dispensed_at)} · prescription ${rx.rx_number}`)}
      ${people(rx)}
      <h3>Given</h3>
      <table><tr><th>Medicine</th><th>Outcome</th><th>Quantity</th><th>Batch</th><th>Expiry</th><th>CD register</th></tr>${rows}</table>
      <p><b>Counselling:</b> ${esc(d.counselling.map(c => c.replace(/_/g, ' ')).join(', ') || '—')}${d.notes ? `<br><b>Notes:</b> ${esc(d.notes)}` : ''}</p>
      <p><b>Prescription status now:</b> ${esc(RX_STATUS[rx.status])}</p>
      <div class="sig"><div>Dispensed by: ${esc(d.pharmacist_name)}<br><span class="muted">${esc(d.pharmacist_cadre)} ${esc(d.pharmacist_registration || '')} · signed electronically</span></div>
        <div>Received by (patient or carer)</div></div>
    </body></html>`;
}
