// Administrators: a patient's whole file (signed visits), with PDF download and sharing.
// Opening it is audited and the patient is notified (they see it in "Who opened my file").
import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Platform, Share as NativeShare, Text, View } from 'react-native';
import { api, type PatientFile, type Share } from '@/lib/api';
import { webAppUrl } from '@/lib/config';
import { saveFilePdf, SAVE_LABEL } from '@/lib/fileExport';
import { SUMMARY } from '@/lib/fileHtml';
import { formatDate, formatDateTime, placeText } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { VisitRecord } from '@/components/VisitRecord';
import { Badge, Body, Button, Card, Choice, Field, Heading, Loading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { space, useColors } from '@/ui/theme';

const BASIS: Record<string, string> = {
    patient_request: 'Patient\'s request', referral_continuity_of_care: 'Referral / continuing care', court_order: 'Court order',
    public_health_reporting: 'Public health reporting', regulator_investigation: 'Regulator investigation', administrative: 'Administrative',
};

export default function AdminPatientFile() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const { data, error } = useApi<{ file: PatientFile }>(`/admin/patients/${id}/file`);
    const shares = useApi<{ shares: Share[] }>(`/admin/patients/${id}/shares`);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<string | null>(null);

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const f = data.file, p = f.patient;
    return (
        <Screen>
            <Notice tone="warning" text="This opening is recorded in the audit log and the patient has been told." />
            <Title>{p.full_name}</Title>
            <Card>
                <Row label="Patient number" value={p.patient_number} />
                <Row label="Date of birth" value={p.date_of_birth ? `${formatDate(p.date_of_birth)} (${p.age_years} years)` : '—'} />
                <Row label="Sex" value={p.sex} />
                <Row label="Lives in" value={placeText(p)} />
                {p.phone ? <Row label="Phone" value={p.phone} /> : null}
            </Card>
            <Button title={SAVE_LABEL} kind="secondary" busy={busy} onPress={async () => {
                setBusy(true); try { await saveFilePdf(f); } catch (e) { setMsg(formError(e).message); } finally { setBusy(false); }
            }} />
            {msg ? <Notice tone="danger" text={msg} /> : null}

            <Heading>Health summary</Heading>
            <Card>{SUMMARY.map(([k, l]) => <Row key={k} label={l} value={f.standing_history?.[k] || 'Not recorded'} />)}</Card>

            <Heading>Visit records ({f.encounters.length})</Heading>
            {f.encounters.length === 0 ? <Small>No signed visit records.</Small> : null}
            {f.encounters.map(e => <Card key={e.id}><VisitRecord e={e} /></Card>)}

            <Heading>Share this file</Heading>
            <AdminShare patientId={id} onCreated={shares.reload} />
            {shares.data?.shares.map(s => (
                <Card key={s.id}>
                    <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
                        <Badge tone={s.active ? 'success' : 'neutral'} text={s.revoked_at ? 'Revoked' : s.active ? 'Active' : 'Expired or used up'} />
                        <Badge tone="neutral" text={s.created_by_role === 'admin' ? 'By an administrator' : 'By the patient'} />
                    </View>
                    <Body style={{ fontWeight: '600', marginTop: 6 }}>{s.recipient_name}{s.recipient_organisation ? ` · ${s.recipient_organisation}` : ''}</Body>
                    <Small>{BASIS[s.lawful_basis] || s.lawful_basis} · opened {s.view_count} of {s.max_views} · until {formatDateTime(s.expires_at)}</Small>
                    {s.active ? <><View style={{ height: space.sm }} /><Button title="Revoke link" kind="secondary" onPress={async () => {
                        try { await api(`/admin/shares/${s.id}/revoke`, { method: 'POST' }); await shares.reload(); } catch (e) { setMsg(formError(e).message); }
                    }} /></> : null}
                </Card>
            ))}
        </Screen>
    );
}

function AdminShare({ patientId, onCreated }: { patientId: string; onCreated: () => Promise<void> }) {
    const c = useColors();
    const [form, setForm] = useState({ recipient_name: '', recipient_organisation: '', recipient_contact: '', note: '' });
    const [basis, setBasis] = useState<string>('referral_continuity_of_care');
    const [days, setDays] = useState<'1' | '7' | '30'>('7');
    const [views, setViews] = useState<'1' | '3' | '10'>('3');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);
    const [link, setLink] = useState<string | null>(null);
    const set = (k: keyof typeof form) => (v: string) => setForm(x => ({ ...x, [k]: v }));
    async function create() {
        setBusy(true); setErr(null); setLink(null);
        try {
            const body: Record<string, unknown> = { lawful_basis: basis, expires_in_days: Number(days), max_views: Number(views) };
            for (const [k, v] of Object.entries(form)) if (v.trim()) body[k] = v.trim();
            const r = await api<{ token: string }>(`/admin/patients/${patientId}/shares`, { method: 'POST', body });
            setLink(`${webAppUrl()}/shared/${r.token}`);
            setForm({ recipient_name: '', recipient_organisation: '', recipient_contact: '', note: '' });
            await onCreated();
        } catch (e) { setErr(formError(e)); } finally { setBusy(false); }
    }
    return (
        <Card>
            {link ? (
                <View style={{ marginBottom: space.md }}>
                    <Badge tone="success" text="Link created: shown only once" />
                    <Text selectable style={{ color: c.primary, marginVertical: space.sm, fontSize: 14 }}>{link}</Text>
                    {Platform.OS !== 'web' ? <Button title="Send link…" onPress={() => NativeShare.share({ message: link })} /> : null}
                </View>
            ) : null}
            {err ? <Notice tone="danger" text={err.message} /> : null}
            <Field label="Recipient" value={form.recipient_name} onChangeText={set('recipient_name')} placeholder="Dr Phiri" error={err?.fields.recipient_name} />
            <Field label="Organisation (optional)" value={form.recipient_organisation} onChangeText={set('recipient_organisation')} />
            <Field label="Their email or phone" value={form.recipient_contact} onChangeText={set('recipient_contact')} autoCapitalize="none" error={err?.fields.recipient_contact} />
            <Choice label="Lawful basis" value={basis} onChange={setBasis} options={Object.entries(BASIS).map(([value, label]) => ({ value, label }))} />
            <Field label="Note (recorded)" value={form.note} onChangeText={set('note')} multiline />
            <Choice label="Link works for" value={days} onChange={setDays} options={[{ value: '1', label: '1 day' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} />
            <Choice label="Can be opened" value={views} onChange={setViews} options={[{ value: '1', label: 'Once' }, { value: '3', label: '3 times' }, { value: '10', label: '10 times' }]} />
            <Button title="Create share link" onPress={create} busy={busy} disabled={!form.recipient_name || !form.recipient_contact} />
            <Small>The patient is told who it was shared with.</Small>
        </Card>
    );
}
