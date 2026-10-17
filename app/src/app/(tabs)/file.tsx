// My file: the patient holds their record here.
//   * requests from practitioners who want to open the file (approve / decline)
//   * who currently has access (withdraw)
//   * visit records
//   * links to the access log and to sharing
import { useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { api, type AccessRequest, type Consent, type PatientFile } from '@/lib/api';
import { saveFilePdf, SAVE_LABEL } from '@/lib/fileExport';
import { formatDate, formatDateTime } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Empty, Heading, Loading, Notice, Row, Screen, Small } from '@/ui/components';
import { space } from '@/ui/theme';

const TRIAGE: Record<string, { text: string; tone: 'danger' | 'warning' | 'success' }> = {
    emergency: { text: 'Emergency', tone: 'danger' }, priority: { text: 'Priority', tone: 'warning' }, non_urgent: { text: 'Non-urgent', tone: 'success' },
};

function RequestCard({ r, onDone }: { r: AccessRequest; onDone: (msg: string) => void }) {
    const [scope, setScope] = useState<'single_visit' | 'ongoing'>(r.scope_requested);
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    async function act(kind: 'approve' | 'decline') {
        setBusy(kind); setError(null);
        try {
            const res = await api<{ message: string }>(`/my-file/requests/${r.id}/${kind}`, { method: 'POST', body: kind === 'approve' ? { scope } : {} });
            onDone(res.message);
        } catch (e) { setError(formError(e).message); } finally { setBusy(null); }
    }
    return (
        <Card>
            <Badge tone="warning" text="Waiting for your answer" />
            <Body style={{ fontWeight: '600', marginTop: 6 }}>{r.practitioner_name} ({r.cadre_name}) asks to open your file</Body>
            <Small>For your visit on {formatDateTime(r.booking_starts_at)}</Small>
            <Body style={{ marginTop: space.sm }}>“{r.reason}”</Body>
            <View style={{ height: space.md }} />
            <Choice label="If you agree, for how long?" value={scope} onChange={setScope} options={[
                { value: 'single_visit', label: 'This visit only' }, { value: 'ongoing', label: 'Until I withdraw it' },
            ]} />
            {error ? <Notice tone="danger" text={error} /> : null}
            <View style={{ flexDirection: 'row', gap: space.sm }}>
                <Button title="Allow" onPress={() => act('approve')} busy={busy === 'approve'} disabled={!!busy} style={{ flex: 1 }} />
                <Button title="Decline" kind="secondary" onPress={() => act('decline')} busy={busy === 'decline'} disabled={!!busy} style={{ flex: 1 }} />
            </View>
        </Card>
    );
}

export default function MyFile() {
    const file = useApi<{ file: PatientFile }>('/my-file');
    const reqs = useApi<{ requests: AccessRequest[] }>('/my-file/requests');
    const consents = useApi<{ consents: Consent[] }>('/consents');
    const [message, setMessage] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);
    const reloadAll = () => { void file.reload(); void reqs.reload(); void consents.reload(); };
    const done = (msg: string) => { setMessage(msg); reloadAll(); };

    async function withdraw(id: string) {
        try {
            const r = await api<{ message: string }>(`/consents/${id}/withdraw`, { method: 'POST' });
            done(r.message);
        } catch (e) { setMessage(formError(e).message); }
    }

    const pending = reqs.data?.requests.filter(r => r.status === 'pending') || [];
    const active = consents.data?.consents.filter(c => !c.withdrawn_at && c.patient_id === file.data?.file.patient.id) || [];
    const encounters = file.data?.file.encounters || [];
    const sh = file.data?.file.standing_history;

    async function downloadPdf() {
        setSaving(true);
        try {
            const r = await api<{ file: PatientFile }>('/my-file/export');   // recorded in the access log
            await saveFilePdf(r.file);
        } catch (e) { setMessage(formError(e).message); } finally { setSaving(false); }
    }

    if (!file.data && !file.error) return <Loading />;   // don't show "no one has access" before we know

    return (
        <Screen refreshing={file.loading} onRefresh={reloadAll}>
            {message ? <Notice tone="success" text={message} /> : null}
            {file.error ? <Notice tone="danger" text={file.error} /> : null}

            <Card>
                <Badge tone="info" text="Yours to keep" />
                <Body style={{ fontWeight: '600', marginTop: 6 }}>My health file{file.data ? ` · ${file.data.file.patient.patient_number}` : ''}</Body>
                <Small>Your details, health summary and every signed visit record.</Small>
                <View style={{ height: space.sm }} />
                <Button title="Open my file" onPress={() => router.push('/health-file')} />
                <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
                    <Button title={SAVE_LABEL} kind="secondary" busy={saving} onPress={downloadPdf} style={{ flex: 1 }} />
                    <Button title="Share" kind="secondary" onPress={() => router.push('/shares')} style={{ flex: 1 }} />
                </View>
            </Card>

            {pending.length ? <Heading>Requests to open your file</Heading> : null}
            {pending.map(r => <RequestCard key={r.id} r={r} onDone={done} />)}

            <Heading>Who can open your file</Heading>
            {consents.data && active.length === 0 ? <Small>No practitioner can open your file right now. They must ask, and you decide.</Small> : null}
            {active.map(c => (
                <Card key={c.id}>
                    <Body style={{ fontWeight: '600' }}>{c.practitioner_name} ({c.cadre_name})</Body>
                    <Small>{c.scope === 'ongoing' ? 'Until you withdraw it' : `For the visit on ${c.booking_starts_at ? formatDateTime(c.booking_starts_at) : ''}`} · since {formatDateTime(c.granted_at)}</Small>
                    <View style={{ height: space.sm }} />
                    <Button title="Withdraw access" kind="secondary" onPress={() => withdraw(c.id)} />
                </Card>
            ))}

            <View style={{ marginTop: space.sm }}>
                <Button title="Who opened my file" kind="secondary" onPress={() => router.push('/access-log')} />
            </View>

            {sh && Object.entries(sh).some(([k, v]) => v && !['id', 'updated_at'].includes(k)) ? (
                <>
                    <Heading>Health summary</Heading>
                    <Card>
                        {sh.allergies ? <Row label="Allergies" value={sh.allergies} /> : null}
                        {sh.chronic_conditions ? <Row label="Long-term conditions" value={sh.chronic_conditions} /> : null}
                        {sh.current_medicines ? <Row label="Current medicines" value={sh.current_medicines} /> : null}
                        {sh.immunisations ? <Row label="Immunisations" value={sh.immunisations} /> : null}
                    </Card>
                </>
            ) : null}

            <Heading>Visit records</Heading>
            {encounters.length === 0 && !file.loading ? <Empty title="No visit records yet" text="After a visit, the practitioner's signed record appears here." /> : null}
            {encounters.map(e => {
                const primary = e.diagnoses.find(d => d.is_primary) || e.diagnoses[0];
                return (
                    <Card key={e.id} onPress={() => router.push(`/visit/${e.id}`)} accessibilityLabel={`Visit on ${formatDateTime(e.encounter_at)} with ${e.practitioner_name}`}>
                        <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
                            <Badge tone="info" text={e.module_name} />
                            {e.triage ? <Badge tone={TRIAGE[e.triage.category].tone} text={`Triage: ${TRIAGE[e.triage.category].text}`} /> : null}
                        </View>
                        <Body style={{ fontWeight: '600', marginTop: 6 }}>{formatDateTime(e.encounter_at)}</Body>
                        <Small>{e.practitioner_name} ({e.cadre_name})</Small>
                        {primary ? <Small muted={false}>{primary.icd11_title || primary.icd10_title || primary.notes}</Small> : null}
                        {e.follow_up_on ? <Small>Follow-up: {formatDate(e.follow_up_on)}</Small> : null}
                    </Card>
                );
            })}
        </Screen>
    );
}
