// Share my file with someone outside the platform (another hospital, an insurer...).
// The link is shown once; afterwards only its details are listed.
import { useState } from 'react';
import { Platform, Share as NativeShare, Text, View } from 'react-native';
import { api, type Share } from '@/lib/api';
import { webAppUrl } from '@/lib/config';
import { formatDateTime } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Field, Heading, Notice, Screen, Small } from '@/ui/components';
import { space, useColors } from '@/ui/theme';

const BASIS: Record<string, string> = {
    patient_request: 'My own request', referral_continuity_of_care: 'Referral / continuing care', court_order: 'Court order',
    public_health_reporting: 'Public health reporting', regulator_investigation: 'Regulator investigation', administrative: 'Administrative',
};

export default function Shares() {
    const c = useColors();
    const { data, reload } = useApi<{ shares: Share[] }>('/my-file/shares');
    const [form, setForm] = useState({ recipient_name: '', recipient_organisation: '', recipient_contact: '', note: '' });
    const [basis, setBasis] = useState<'patient_request' | 'referral_continuity_of_care'>('patient_request');
    const [days, setDays] = useState<'1' | '7' | '30'>('7');
    const [views, setViews] = useState<'1' | '3' | '10'>('3');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);
    const [link, setLink] = useState<string | null>(null);
    const set = (k: keyof typeof form) => (v: string) => setForm(f => ({ ...f, [k]: v }));

    async function create() {
        setBusy(true); setErr(null); setLink(null);
        try {
            const body: Record<string, unknown> = { lawful_basis: basis, expires_in_days: Number(days), max_views: Number(views) };
            for (const [k, v] of Object.entries(form)) if (v.trim()) body[k] = v.trim();
            const r = await api<{ token: string }>('/my-file/shares', { method: 'POST', body });
            setLink(`${webAppUrl()}/shared/${r.token}`);
            setForm({ recipient_name: '', recipient_organisation: '', recipient_contact: '', note: '' });
            await reload();
        } catch (e) { setErr(formError(e)); } finally { setBusy(false); }
    }

    async function revoke(id: string) {
        try { await api(`/my-file/shares/${id}/revoke`, { method: 'POST' }); await reload(); } catch (e) { setErr(formError(e)); }
    }

    return (
        <Screen>
            {link ? (
                <Card>
                    <Badge tone="success" text="Link created" />
                    <Body style={{ marginTop: space.sm }}>Send this link to the recipient now. It is shown only once.</Body>
                    <Text selectable style={{ color: c.primary, marginVertical: space.sm, fontSize: 14 }}>{link}</Text>
                    {Platform.OS !== 'web' ? <Button title="Send link…" onPress={() => NativeShare.share({ message: link })} /> : null}
                </Card>
            ) : null}

            <Heading>New share link</Heading>
            {err ? <Notice tone="danger" text={err.message} /> : null}
            <Field label="Who is it for?" value={form.recipient_name} onChangeText={set('recipient_name')} placeholder="Dr Phiri" error={err?.fields.recipient_name} />
            <Field label="Organisation (optional)" value={form.recipient_organisation} onChangeText={set('recipient_organisation')} placeholder="Chipata Central Hospital" />
            <Field label="Their email or phone" value={form.recipient_contact} onChangeText={set('recipient_contact')} autoCapitalize="none" error={err?.fields.recipient_contact} />
            <Choice label="Why are you sharing?" value={basis} onChange={setBasis} options={[
                { value: 'patient_request', label: 'My own request' }, { value: 'referral_continuity_of_care', label: 'Referral to another facility' },
            ]} />
            <Choice label="Link works for" value={days} onChange={setDays} options={[{ value: '1', label: '1 day' }, { value: '7', label: '7 days' }, { value: '30', label: '30 days' }]} />
            <Choice label="Can be opened" value={views} onChange={setViews} options={[{ value: '1', label: 'Once' }, { value: '3', label: '3 times' }, { value: '10', label: '10 times' }]} />
            <Button title="Create link" onPress={create} busy={busy} disabled={!form.recipient_name || !form.recipient_contact} />

            <Heading>Links to my file</Heading>
            {data?.shares.length === 0 ? <Small>No links yet.</Small> : null}
            {data?.shares.map(s => (
                <Card key={s.id}>
                    <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
                        <Badge tone={s.active ? 'success' : 'neutral'} text={s.revoked_at ? 'Revoked' : s.active ? 'Active' : 'Expired or used up'} />
                        {s.created_by_role === 'admin' ? <Badge tone="warning" text="Made by an administrator" /> : null}
                    </View>
                    <Body style={{ fontWeight: '600', marginTop: 6 }}>{s.recipient_name}{s.recipient_organisation ? ` · ${s.recipient_organisation}` : ''}</Body>
                    <Small>{BASIS[s.lawful_basis] || s.lawful_basis} · opened {s.view_count} of {s.max_views} times · until {formatDateTime(s.expires_at)}</Small>
                    {s.active && s.created_by_role !== 'admin' ? (
                        <><View style={{ height: space.sm }} /><Button title="Revoke link" kind="secondary" onPress={() => revoke(s.id)} /></>
                    ) : null}
                </Card>
            ))}
        </Screen>
    );
}
