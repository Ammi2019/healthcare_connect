// A patient's file, read by a health worker the patient has authorised.
// The API checks the authorisation on every opening and records it in the patient's access log.
import { useLocalSearchParams } from 'expo-router';
import { type PatientFile } from '@/lib/api';
import { formatDate, placeText } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { VisitRecord } from '@/components/VisitRecord';
import { Card, Heading, Loading, Notice, Row, Screen, Title } from '@/ui/components';

const SUMMARY: [string, string][] = [
    ['allergies', 'Allergies'], ['chronic_conditions', 'Long-term conditions'], ['current_medicines', 'Current medicines'],
    ['past_medical', 'Past medical'], ['past_surgical', 'Past surgical'], ['obstetric_history', 'Obstetric'],
    ['family_history', 'Family'], ['social_history', 'Social'], ['immunisations', 'Immunisations'],
];

export default function WorkPatientFile() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const { data, error } = useApi<{ file: PatientFile }>(`/patients/${id}/file`);
    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const f = data.file;
    return (
        <Screen>
            <Notice text="Opened with the patient's permission. This opening is recorded in their access log." />
            <Title>{f.patient.full_name}</Title>
            <Card>
                <Row label="Patient number" value={f.patient.patient_number} />
                <Row label="Date of birth" value={f.patient.date_of_birth ? `${formatDate(f.patient.date_of_birth)} (${f.patient.age_years} y)` : '—'} />
                <Row label="Sex" value={f.patient.sex} />
                <Row label="Lives in" value={placeText(f.patient)} />
                {SUMMARY.map(([k, label]) => <Row key={k} label={label} value={f.standing_history?.[k] || 'Not recorded'} />)}
            </Card>
            <Heading>Visits ({f.encounters.length})</Heading>
            {f.encounters.map(e => <Card key={e.id}><VisitRecord e={e} /></Card>)}
        </Screen>
    );
}
