// Administrators: enter each district's NRC code (from the Department of National Registration's
// list). Patient numbers in that district ending "-00" take the code at once. A code cannot be
// changed once set, so check it before saving.
import { useState } from 'react';
import { View } from 'react-native';
import { api } from '@/lib/api';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Field, Notice, Screen, Small } from '@/ui/components';
import { space } from '@/ui/theme';

type D = { id: number; province: string; name: string; nrc_code: string | null; patients: number };

export default function Districts() {
    const { data, error, loading, reload } = useApi<{ districts: D[] }>('/admin/districts');
    const [show, setShow] = useState<'missing' | 'all'>('missing');
    const [q, setQ] = useState('');
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
    const list = (data?.districts || []).filter(d => (show === 'all' || !d.nrc_code) && (!q.trim() || `${d.name} ${d.province}`.toLowerCase().includes(q.trim().toLowerCase())));
    return (
        <Screen refreshing={loading} onRefresh={reload}>
            <Notice tone="warning" text="Enter codes only from the official NRC list. A code cannot be changed once saved, because patient numbers carry it." />
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            {error ? <Notice tone="danger" text={error} /> : null}
            <Choice label="Show" value={show} onChange={setShow} options={[{ value: 'missing', label: 'Without a code' }, { value: 'all', label: 'All districts' }]} />
            <Field label="Find a district" value={q} onChangeText={setQ} placeholder="Chingola" />
            <Small>{list.length} district(s)</Small>
            {list.map(d => <DistrictRow key={d.id} d={d} onSaved={async t => { setMsg({ tone: 'success', text: t }); await reload(); }} onError={t => setMsg({ tone: 'danger', text: t })} />)}
        </Screen>
    );
}

function DistrictRow({ d, onSaved, onError }: { d: D; onSaved: (t: string) => Promise<void>; onError: (t: string) => void }) {
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    async function save() {
        setBusy(true);
        try { const r = await api<{ message: string }>(`/admin/districts/${d.id}`, { method: 'PUT', body: { nrc_code: code.trim() } }); setCode(''); await onSaved(r.message); }
        catch (e) { onError(formError(e).message); } finally { setBusy(false); }
    }
    return (
        <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                <View style={{ flex: 1 }}>
                    <Body style={{ fontWeight: '600' }}>{d.name}</Body>
                    <Small>{d.province} · {d.patients} patient(s)</Small>
                </View>
                {d.nrc_code ? <Badge tone="success" text={`Code ${d.nrc_code}`} /> : <Badge tone="warning" text="No code" />}
            </View>
            {!d.nrc_code ? (
                <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'flex-end', marginTop: space.sm }}>
                    <View style={{ flex: 1 }}><Field label="NRC code (2 digits)" value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={2} placeholder="64" /></View>
                    <View style={{ marginBottom: space.md }}><Button title="Save" onPress={save} busy={busy} disabled={!/^[1-9][0-9]$/.test(code.trim())} /></View>
                </View>
            ) : null}
        </Card>
    );
}
