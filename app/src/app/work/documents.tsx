// Upload the documents a verifier checks: practising licence (with expiry) and national ID (NRC),
// plus optional registration certificate, qualifications and indemnity cover.
import { useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Platform, View } from 'react-native';
import { apiUpload, type Credential, type PickedFile } from '@/lib/api';
import { ScanResult } from '@/components/ScanResult';
import { formatDate } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Field, Heading, Notice, Screen, Small } from '@/ui/components';
import { DateField } from '@/ui/DateField';
import { space } from '@/ui/theme';

type DocType = 'practising_licence' | 'national_id' | 'registration_certificate' | 'qualification' | 'indemnity_cover';
const TYPES: { value: DocType; label: string }[] = [
    { value: 'practising_licence', label: 'Practising licence' }, { value: 'national_id', label: 'National ID (NRC)' },
    { value: 'registration_certificate', label: 'Registration certificate' }, { value: 'qualification', label: 'Qualification' },
    { value: 'indemnity_cover', label: 'Indemnity cover' },
];
const TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
    approved: 'success', pending: 'info', more_info: 'warning', rejected: 'danger', expired: 'danger',
};
const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

export default function Documents() {
    const { data, reload } = useApi<{ credentials: Credential[] }>('/practitioner/credentials');
    const [type, setType] = useState<DocType>('practising_licence');
    const [number, setNumber] = useState('');
    const [issuer, setIssuer] = useState('');
    const [expires, setExpires] = useState('');
    const [file, setFile] = useState<PickedFile | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);
    const [ok, setOk] = useState<string | null>(null);

    async function pick() {
        const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/jpeg', 'image/png'], copyToCacheDirectory: true });
        if (!r.canceled && r.assets?.[0]) setFile(r.assets[0]);
    }

    // Photograph the document with the phone's camera: flat, in good light, all four corners showing
    async function photograph() {
        setErr(null);
        const perm = await ImagePicker.requestCameraPermissionsAsync();
        if (!perm.granted) { setErr({ message: 'Allow camera access to photograph your document, or choose a file instead.', fields: {} }); return; }
        const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.85, allowsEditing: true });
        const a = r.canceled ? null : r.assets?.[0];
        if (a) setFile({ uri: a.uri, name: a.fileName || `document-${Date.now()}.jpg`, mimeType: a.mimeType || 'image/jpeg', file: (a as { file?: File }).file || null });
    }

    async function upload() {
        setBusy(true); setErr(null); setOk(null);
        try {
            const res = await apiUpload<{ message: string }>('/practitioner/credentials', { type, number: number.trim(), issuer: issuer.trim(), expires_on: expires }, file);
            setOk(res.message); setFile(null); setNumber(''); setIssuer(''); setExpires('');
            await reload();
            setTimeout(() => { void reload(); }, 6000);   // the automatic reading takes a few seconds
        } catch (e) { setErr(formError(e)); } finally { setBusy(false); }
    }

    return (
        <Screen>
            <Notice text="Needed before approval: your practising licence and your national ID. PDF, JPEG or PNG, up to 10 MB. Only verifiers can open your documents." />
            <Small>Each document is read automatically and compared with your profile, so you can fix mistakes before a verifier sees it. A verifier then checks it, with your council where possible.</Small>
            <Heading>Upload a document</Heading>
            {ok ? <Notice tone="success" text={ok} /> : null}
            {err ? <Notice tone="danger" text={err.message} /> : null}
            <Choice label="Document" value={type} onChange={setType} options={TYPES} />
            <Field label={type === 'national_id' ? 'NRC number' : 'Document number'} value={number} onChangeText={setNumber}
                placeholder={type === 'national_id' ? '123456/78/1' : ''} error={err?.fields.number} />
            <Field label="Issued by (optional)" value={issuer} onChangeText={setIssuer} error={err?.fields.issuer} />
            {type === 'practising_licence' || type === 'indemnity_cover' ? (
                <DateField label="Expiry date" value={expires} onChange={setExpires} min={today} error={err?.fields.expires_on} />
            ) : null}
            {Platform.OS !== 'web' ? (
                <>
                    <Button title="Take a photo of it" kind="secondary" onPress={photograph} />
                    <Small>Lay it flat in good light, with all four corners showing.</Small>
                    <View style={{ height: space.sm }} />
                </>
            ) : null}
            <Button title={file ? `Chosen: ${file.name}` : 'Choose a file (PDF or photo)'} kind="secondary" onPress={pick} />
            {err?.fields.file ? <Small muted={false}>{err.fields.file}</Small> : null}
            <View style={{ height: space.md }} />
            <Button title="Upload" onPress={upload} busy={busy} disabled={!file} />

            <Heading>My documents</Heading>
            {data?.credentials.length === 0 ? <Small>Nothing uploaded yet.</Small> : null}
            {data?.credentials.map(c => (
                <Card key={c.id}>
                    <Badge tone={TONE[c.status] || 'neutral'} text={c.status === 'more_info' ? 'More information needed' : c.status.replace('_', ' ')} />
                    <Body style={{ fontWeight: '600', marginTop: 6 }}>{c.label}</Body>
                    <Small>{c.number || ''}{c.expires_on ? ` · expires ${formatDate(c.expires_on)}` : ''}</Small>
                    {c.review_note ? <Small muted={false}>Verifier: {c.review_note}</Small> : null}
                    {c.status === 'pending' || c.status === 'more_info' ? <ScanResult scan={c.scan} forOwner /> : null}
                </Card>
            ))}
        </Screen>
    );
}
