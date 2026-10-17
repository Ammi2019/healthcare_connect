// One visit record, laid out like the OPD Patient Record Card (adult or paediatric, by the
// patient's age at the visit): observations, patient details, medical history, on examination,
// provisional diagnosis, laboratory investigations, management, the diagnosis box, staff.
// Used by the patient's own file, the health worker's view and the share-link page.
import { View } from 'react-native';
import { type Encounter } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { cardForAge, cardTitle, diagnosisText, historyLines, observationLines, OUTCOME, PATIENT_DETAILS } from '@/lib/recordCard';
import { Badge, Body, Row, Small } from '@/ui/components';
import { space, useColors } from '@/ui/theme';

const SYSTEMS: Record<string, string> = {
    general: 'General', heent: 'Head, eyes, ears, nose, throat', respiratory: 'Respiratory', cardiovascular: 'Cardiovascular',
    abdomen: 'Abdomen', genitourinary: 'Genitourinary', musculoskeletal: 'Musculoskeletal', neurological: 'Neurological', skin: 'Skin', mental_state: 'Mental state',
};
export const VITALS: [string, string, string][] = [
    ['temperature_c', 'Temperature', '°C'], ['pulse_bpm', 'Pulse', '/min'], ['resp_rate', 'Breathing rate', '/min'], ['spo2_pct', 'Oxygen', '%'],
    ['weight_kg', 'Weight', 'kg'], ['height_cm', 'Height', 'cm'], ['bmi', 'BMI', ''], ['muac_cm', 'MUAC', 'cm'],
    ['head_circumference_cm', 'Head circumference', 'cm'], ['abdominal_circumference_cm', 'Abdominal circumference', 'cm'],
    ['glucose_mmol_l', 'Blood glucose', 'mmol/L'], ['pain_score', 'Pain', '/10'],
];
const label = (k: string) => k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const show = (v: unknown) => (Array.isArray(v) ? v.map(x => label(String(x))).join(', ') : typeof v === 'boolean' ? (v ? 'Yes' : 'No') : label(String(v)));

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    const c = useColors();
    return (
        <View style={{ marginTop: space.md, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: c.border }}>
            <Small muted={false}>{title.toUpperCase()}</Small>
            <View style={{ marginTop: space.xs }}>{children}</View>
        </View>
    );
}
/** A card line: the label, then what was written (or a dash). */
function Line({ label: l, value }: { label: string; value: string | null | undefined }) {
    return (
        <View style={{ marginBottom: space.sm }}>
            <Small>{l}</Small>
            <Body>{value && String(value).trim() ? value : '—'}</Body>
        </View>
    );
}

/** bare: leave out the heading (date, worker, badges) when a list already shows it. */
export function VisitRecord({ e, bare }: { e: Encounter; bare?: boolean }) {
    const card = cardForAge(e.age_at_visit);
    const v = e.vitals[e.vitals.length - 1];
    const details = e.patient_details || {};
    const primary = e.diagnoses.find(d => d.is_primary) || e.diagnoses[0];
    const examined = Object.entries(e.examination || {});
    return (
        <View>
            {!bare ? (
                <>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                        <Badge tone="info" text={e.module_code === 'opd' || !e.module_code ? cardTitle(card) : e.module_name} />
                        {e.signed_at ? <Badge tone="success" text="Signed" /> : <Badge tone="warning" text="Draft" />}
                    </View>
                    <Body style={{ fontWeight: '600', marginTop: space.sm }}>{formatDateTime(e.encounter_at)}</Body>
                    <Small>{e.practitioner_name} · {e.cadre_name}</Small>
                </>
            ) : null}

            {e.triage ? (
                <Section title="Emergency triage (WHO ETAT)">
                    <Badge tone={e.triage.category === 'emergency' ? 'danger' : e.triage.category === 'priority' ? 'warning' : 'success'}
                        text={e.triage.category === 'non_urgent' ? 'Non-urgent' : label(e.triage.category)} />
                    {[...e.triage.emergency_signs, ...e.triage.priority_signs].map(s => <Small key={s} muted={false}>• {s}</Small>)}
                </Section>
            ) : null}

            <Section title="Observations/vitals">
                {observationLines(v).map(([l, val]) => <Row key={l} label={l} value={val} />)}
                {!v ? <Small>—</Small> : null}
            </Section>

            {Object.keys(details).length ? (
                <Section title="Patient details">
                    {PATIENT_DETAILS.filter(([k]) => details[k]).map(([k, l]) => <Row key={k} label={l} value={details[k]} />)}
                </Section>
            ) : null}

            <Section title="Medical history">
                {historyLines(e, card).map(([l, val]) => <Line key={l} label={l} value={val} />)}
                {e.histories?.obs_gynae ? Object.entries(e.histories.obs_gynae).filter(([k]) => k !== 'lmp').map(([k, val]) => <Row key={'og' + k} label={label(k)} value={String(val)} />) : null}
            </Section>

            <Section title="On examination">
                {e.examination_notes ? <Body>{e.examination_notes}</Body> : null}
                {examined.map(([sys, x]) => (
                    <Row key={sys} label={SYSTEMS[sys] || label(sys)} value={x.status === 'abnormal' ? x.findings || 'Abnormal' : label(x.status)} />
                ))}
                {!e.examination_notes && !examined.length ? <Body>—</Body> : null}
            </Section>

            {Object.keys(e.module_data || {}).length ? (
                <Section title={e.module_name}>
                    {Object.entries(e.module_data).map(([k, val]) => <Row key={k} label={label(k)} value={show(val)} />)}
                </Section>
            ) : null}

            <Section title="Provisional diagnosis">
                {e.diagnoses.length === 0 ? <Body>—</Body> : e.diagnoses.map(d => (
                    <View key={d.id} style={{ marginBottom: space.xs }}>
                        <Body style={{ fontWeight: d.is_primary ? '600' : '400' }}>{diagnosisText(d)}</Body>
                        {d.certainty === 'confirmed' || d.certainty === 'differential' ? <Small>{label(d.certainty)}</Small> : null}
                        {d.stg_section ? <Small>Zambia STG: {d.stg_section}</Small> : null}
                    </View>
                ))}
                {e.assessment_notes ? <Small muted={false}>{e.assessment_notes}</Small> : null}
            </Section>

            <Section title="Laboratory investigations">
                {e.investigations.length === 0 ? <Body>—</Body> : e.investigations.map((t, i) => (
                    <Body key={i}>{t.test}{t.result ? `: ${t.result}` : ` (${label(t.status)})`}</Body>
                ))}
            </Section>

            <Section title="Management">
                <Body>{e.plan || '—'}</Body>
                {e.medications.map((m, i) => <Small key={i} muted={false}>• {[m.drug, m.dose, m.route, m.frequency, m.duration].filter(Boolean).join(' ')}</Small>)}
                {e.referral ? <Small muted={false}>Referred to {e.referral.to_facility} ({e.referral.urgency}): {e.referral.reason}</Small> : null}
                {e.follow_up_on ? <Small muted={false}>Review: {formatDate(e.follow_up_on)}</Small> : null}
            </Section>

            <Section title="Diagnosis">
                <Row label="OPD diagnosis" value={primary ? diagnosisText(primary) : '—'} />
                {OUTCOME.filter(([k]) => e.outcome?.[k]).map(([k, l]) => <Row key={k} label={l} value={e.outcome![k]} />)}
            </Section>

            <Section title="Staff">
                <Row label="Name" value={e.practitioner_name} />
                <Row label="Designation" value={e.cadre_name} />
                <Row label="Signed" value={e.signed_at ? formatDateTime(e.signed_at) : 'Not yet signed'} />
            </Section>

            {e.amendments.length ? (
                <Section title="Corrections">
                    {e.amendments.map(a => (
                        <View key={a.id} style={{ marginBottom: space.sm }}>
                            <Small>{formatDateTime(a.created_at)} · {label(a.field)}</Small>
                            <Body>{a.new_value}</Body>
                            <Small>Reason: {a.reason}</Small>
                        </View>
                    ))}
                </Section>
            ) : null}
        </View>
    );
}
