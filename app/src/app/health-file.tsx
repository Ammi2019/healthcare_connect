// The patient's complete health file, READ-ONLY. Patients hold their file: they can read it,
// print or save it, and share a copy, but only the health workers they authorise can add to it
// (and signed records can never be changed, only corrected by the author).
import { useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { api, type PatientFile } from '@/lib/api';
import { printFile, saveFilePdf, SAVE_HINT, SAVE_LABEL } from '@/lib/fileExport';
import { SUMMARY } from '@/lib/fileHtml';
import { formatDate, placeText } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { VisitRecord } from '@/components/VisitRecord';
import { Button, Card, Heading, Loading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { space } from '@/ui/theme';

export default function HealthFile() {
    const { data, error } = useApi<{ file: PatientFile }>('/my-file');
    const [note, setNote] = useState<string | null>(null);

    const [busy, setBusy] = useState<'save' | 'print' | null>(null);

    async function keep(kind: 'save' | 'print') {
        setBusy(kind); setNote(null);
        try {
            // Fetched through /export so the download is recorded in the access log
            const r = await api<{ file: PatientFile }>('/my-file/export');
            if (kind === 'save') await saveFilePdf(r.file); else await printFile(r.file);
        } catch (e) { setNote(formError(e).message); } finally { setBusy(null); }
    }

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const f = data.file;

    return (
        <Screen>
            <Notice text="This is your file. You can read, download and share it. Only health workers you allow can add to it, and signed visit records cannot be changed." />
            <FileActions busy={busy} onSave={() => keep('save')} onPrint={() => keep('print')} />
            {note ? <Notice tone="danger" text={note} /> : null}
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

            <Heading>Keep or share a copy</Heading>
            <FileActions busy={busy} onSave={() => keep('save')} onPrint={() => keep('print')} />
        </Screen>
    );
}

/** Download, print and share, kept together at the top and bottom of the file. */
function FileActions({ busy, onSave, onPrint }: { busy: 'save' | 'print' | null; onSave: () => void; onPrint: () => void }) {
    return (
        <View style={{ gap: space.sm, marginBottom: space.md }}>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button title={SAVE_LABEL} onPress={onSave} busy={busy === 'save'} style={{ flex: 1 }} />
                <Button title="Share" kind="secondary" onPress={() => router.push('/shares')} style={{ flex: 1 }} />
            </View>
            <Button title="Print" kind="ghost" onPress={onPrint} busy={busy === 'print'} />
            <Small>{SAVE_HINT} "Share" makes a secure link for a doctor or hospital, which you can stop at any time.</Small>
        </View>
    );
}
