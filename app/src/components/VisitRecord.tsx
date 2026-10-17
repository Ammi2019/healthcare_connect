// One visit record (encounter), laid out in the order of the assessment.
// Used by the patient's own file and by the share-link page.
import { View } from 'react-native';
import { type Encounter } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { Badge, Body, Card, Heading, Row, Small } from '@/ui/components';
import { space } from '@/ui/theme';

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

export function VisitRecord({ e }: { e: Encounter }) {
    const v = e.vitals[e.vitals.length - 1];
    const histories = Object.entries(e.histories || {}).filter(([k]) => k !== 'obs_gynae' && k !== 'paediatric');
    return (
        <View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                <Badge tone="info" text={e.module_name} />
                {e.signed_at ? <Badge tone="success" text="Signed" /> : <Badge tone="warning" text="Draft" />}
            </View>
            <Body style={{ fontWeight: '600', marginTop: space.sm }}>{formatDateTime(e.encounter_at)}</Body>
            <Small>{e.practitioner_name} ({e.cadre_name})</Small>

            {e.triage ? (
                <>
                    <Heading>Triage (WHO ETAT)</Heading>
                    <Card>
                        <Badge tone={e.triage.category === 'emergency' ? 'danger' : e.triage.category === 'priority' ? 'warning' : 'success'}
                            text={e.triage.category === 'non_urgent' ? 'Non-urgent' : label(e.triage.category)} />
                        {[...e.triage.emergency_signs, ...e.triage.priority_signs].map(s => <Small key={s} muted={false}>• {s}</Small>)}
                    </Card>
                </>
            ) : null}

            <Heading>Reason for the visit</Heading>
            <Card>
                <Body>{e.presenting_complaint || '—'}</Body>
                {e.history_of_complaint ? <Small muted={false}>{e.history_of_complaint}</Small> : null}
            </Card>

            {histories.length || e.histories?.obs_gynae || e.histories?.paediatric ? (
                <>
                    <Heading>Histories</Heading>
                    <Card>
                        {histories.map(([k, val]) => <Row key={k} label={label(k)} value={String(val)} />)}
                        {Object.entries(e.histories?.obs_gynae || {}).map(([k, val]) => <Row key={'og' + k} label={`Obs & Gynae: ${label(k)}`} value={String(val)} />)}
                        {Object.entries(e.histories?.paediatric || {}).map(([k, val]) => <Row key={'p' + k} label={label(k)} value={String(val)} />)}
                    </Card>
                </>
            ) : null}

            {v ? (
                <>
                    <Heading>Vital signs</Heading>
                    <Card>
                        {v.systolic_mmhg ? <Row label="Blood pressure" value={`${v.systolic_mmhg}/${v.diastolic_mmhg ?? '—'} mmHg`} /> : null}
                        {VITALS.filter(([k]) => v[k] !== null && v[k] !== undefined).map(([k, l, u]) => <Row key={k} label={l} value={`${Number(v[k])} ${u}`.trim()} />)}
                    </Card>
                </>
            ) : null}

            {Object.keys(e.examination || {}).length ? (
                <>
                    <Heading>Examination</Heading>
                    <Card>
                        {Object.entries(e.examination).map(([sys, x]) => (
                            <Row key={sys} label={SYSTEMS[sys] || label(sys)} value={x.status === 'abnormal' ? x.findings || 'Abnormal' : label(x.status)} />
                        ))}
                    </Card>
                </>
            ) : null}

            {Object.keys(e.module_data || {}).length ? (
                <>
                    <Heading>{e.module_name}</Heading>
                    <Card>{Object.entries(e.module_data).map(([k, val]) => <Row key={k} label={label(k)} value={show(val)} />)}</Card>
                </>
            ) : null}

            <Heading>Diagnosis</Heading>
            <Card>
                {e.diagnoses.length === 0 ? <Small>—</Small> : e.diagnoses.map(d => (
                    <View key={d.id} style={{ marginBottom: space.sm }}>
                        <Body style={{ fontWeight: d.is_primary ? '600' : '400' }}>{d.icd11_title || d.icd10_title || d.notes}</Body>
                        <Small>{[d.icd11_code && `ICD-11 ${d.icd11_code}`, d.icd10_code && `ICD-10 ${d.icd10_code}`, label(d.certainty), d.is_primary && 'Primary'].filter(Boolean).join(' · ')}</Small>
                        {d.stg_section ? <Small>Zambia STG: {d.stg_section}</Small> : null}
                    </View>
                ))}
                {e.assessment_notes ? <Small muted={false}>{e.assessment_notes}</Small> : null}
            </Card>

            <Heading>Plan</Heading>
            <Card>
                <Body>{e.plan || '—'}</Body>
                {e.medications.map((m, i) => <Small key={i} muted={false}>• {[m.drug, m.dose, m.route, m.frequency, m.duration].filter(Boolean).join(' ')}</Small>)}
                {e.investigations.map((t, i) => <Small key={'t' + i}>Test: {t.test} ({label(t.status)}){t.result ? ` — ${t.result}` : ''}</Small>)}
                {e.referral ? <Small muted={false}>Referred to {e.referral.to_facility} ({e.referral.urgency}): {e.referral.reason}</Small> : null}
                {e.follow_up_on ? <Small muted={false}>Follow-up: {formatDate(e.follow_up_on)}</Small> : null}
            </Card>

            {e.amendments.length ? (
                <>
                    <Heading>Corrections</Heading>
                    {e.amendments.map(a => (
                        <Card key={a.id}>
                            <Small>{formatDateTime(a.created_at)} · {label(a.field)}</Small>
                            <Body>{a.new_value}</Body>
                            <Small>Reason: {a.reason}</Small>
                        </Card>
                    ))}
                </>
            ) : null}
        </View>
    );
}
