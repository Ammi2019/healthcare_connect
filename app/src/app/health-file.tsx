// The patient's complete health file, READ-ONLY. Patients hold their file: they can read it,
// print or save it, and share a copy, but only the health workers they authorise can add to it
// (and signed records can never be changed, only corrected by the author).
import { useState } from 'react';
import { Platform, Share, View } from 'react-native';
import { api, type PatientFile } from '@/lib/api';
import { formatDate, formatDateTime, placeText } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { VisitRecord } from '@/components/VisitRecord';
import { Button, Card, Heading, Loading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { space } from '@/ui/theme';

const SUMMARY: [string, string][] = [
    ['allergies', 'Allergies'], ['chronic_conditions', 'Long-term conditions'], ['current_medicines', 'Current medicines'],
    ['past_medical', 'Past illnesses'], ['past_surgical', 'Operations'], ['obstetric_history', 'Pregnancies'],
    ['family_history', 'Family history'], ['social_history', 'Social history'], ['immunisations', 'Immunisations'],
];

/** A plain-text copy of the file, for sharing from a phone. */
function asText(f: PatientFile): string {
    const lines = [`HEALTH FILE: ${f.patient.full_name} (${f.patient.patient_number})`, `Date of birth: ${f.patient.date_of_birth ? formatDate(f.patient.date_of_birth) : '-'}  Sex: ${f.patient.sex}`, `Lives in: ${placeText(f.patient)}`, ''];
    for (const [k, label] of SUMMARY) if (f.standing_history?.[k]) lines.push(`${label}: ${f.standing_history[k]}`);
    for (const e of f.encounters) {
        lines.push('', `--- ${formatDateTime(e.encounter_at)} · ${e.module_name} · ${e.practitioner_name} (${e.cadre_name})`);
        if (e.triage) lines.push(`Triage: ${e.triage.category}`);
        if (e.presenting_complaint) lines.push(`Reason: ${e.presenting_complaint}`);
        for (const d of e.diagnoses) lines.push(`Diagnosis: ${d.icd11_title || d.icd10_title || d.notes}${d.icd10_code ? ` (ICD-10 ${d.icd10_code})` : ''}${d.icd11_code ? ` (ICD-11 ${d.icd11_code})` : ''}`);
        for (const m of e.medications) lines.push(`Medicine: ${[m.drug, m.dose, m.route, m.frequency, m.duration].filter(Boolean).join(' ')}`);
        if (e.plan) lines.push(`Plan: ${e.plan}`);
        if (e.follow_up_on) lines.push(`Follow-up: ${formatDate(e.follow_up_on)}`);
        for (const a of e.amendments) lines.push(`Correction (${formatDateTime(a.created_at)}): ${a.field}: ${a.new_value}`);
    }
    lines.push('', 'From Healthcare Connect. Confidential.');
    return lines.join('\n');
}

export default function HealthFile() {
    const { data, error } = useApi<{ file: PatientFile }>('/my-file');
    const [note, setNote] = useState<string | null>(null);

    async function download() {
        // Recorded in the access log as an export by the patient
        const r = await api<{ file: PatientFile }>('/my-file/export');
        const blob = new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `health-file-${new Date().toISOString().slice(0, 10)}.json`;
        a.click();
        URL.revokeObjectURL(a.href);
        setNote('Downloaded.');
    }

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const f = data.file;

    return (
        <Screen>
            <Notice text="This is your file. You can read, print and share it. Only health workers you allow can add to it, and signed visit records cannot be changed." />
            {note ? <Notice tone="success" text={note} /> : null}
            <Title>{f.patient.full_name}</Title>
            <Card>
                <Row label="Patient number" value={f.patient.patient_number} />
                <Row label="Date of birth" value={f.patient.date_of_birth ? `${formatDate(f.patient.date_of_birth)} (${f.patient.age_years} years)` : '—'} />
                <Row label="Sex" value={f.patient.sex === 'female' ? 'Female' : f.patient.sex === 'male' ? 'Male' : f.patient.sex} />
                <Row label="Lives in" value={placeText(f.patient)} />
                {f.patient.phone ? <Row label="Phone" value={f.patient.phone} /> : null}
            </Card>

            <Heading>Health summary</Heading>
            <Card>{SUMMARY.map(([k, label]) => <Row key={k} label={label} value={f.standing_history?.[k] || 'Not recorded'} />)}</Card>

            <Heading>Visit records ({f.encounters.length})</Heading>
            {f.encounters.length === 0 ? <Small>No visit records yet. After a visit, the health worker's signed record appears here.</Small> : null}
            {f.encounters.map(e => <Card key={e.id}><VisitRecord e={e} /></Card>)}

            <Heading>Keep a copy</Heading>
            <View style={{ gap: space.sm }}>
                {Platform.OS === 'web' ? (
                    <>
                        <Button title="Print or save as PDF" kind="secondary" onPress={() => window.print()} />
                        <Button title="Download my data (JSON)" kind="secondary" onPress={download} />
                    </>
                ) : (
                    <Button title="Share a copy…" kind="secondary" onPress={() => Share.share({ message: asText(f), title: 'My health file' })} />
                )}
            </View>
        </Screen>
    );
}
