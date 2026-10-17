// Administrators: every account, filtered by role and status; suspend, reactivate or deactivate
// (a reason is required and recorded); jump to a health worker's review or a patient's file.
import { useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Field, Notice, Screen, Small } from '@/ui/components';
import { space } from '@/ui/theme';

type U = { id: string; role: string; status: string; phone: string | null; email: string | null; created_at: string; last_login_at: string | null;
           name: string | null; patient_id: string | null; patient_number: string | null; verification_status: string | null };
const ROLE: Record<string, string> = { patient: 'Patient', practitioner: 'Health worker', verifier: 'Verifier', admin: 'Administrator', facility_admin: 'Facility admin' };
const TONE: Record<string, 'success' | 'warning' | 'danger' | 'neutral'> = { active: 'success', pending: 'warning', suspended: 'danger', deactivated: 'neutral' };

export default function AdminUsers() {
    const [role, setRole] = useState<string>('all');
    const [status, setStatus] = useState<string>('all');
    const [q, setQ] = useState('');
    const [query, setQuery] = useState('');
    const params = new URLSearchParams();
    if (role !== 'all') params.set('role', role);
    if (status !== 'all') params.set('status', status);
    if (query) params.set('q', query);
    const { data, error, loading, reload } = useApi<{ users: U[] }>(`/admin/users?${params}`);
    return (
        <Screen refreshing={loading} onRefresh={reload}>
            <Field label="Search" value={q} onChangeText={setQ} placeholder="Name, phone or email" onSubmitEditing={() => setQuery(q.trim())} returnKeyType="search" />
            <Button title="Search" kind="secondary" onPress={() => setQuery(q.trim())} />
            <View style={{ height: space.md }} />
            <Choice label="Role" value={role} onChange={setRole} options={[{ value: 'all', label: 'All' }, ...Object.entries(ROLE).filter(([k]) => k !== 'facility_admin').map(([value, label]) => ({ value, label }))]} />
            <Choice label="Status" value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'active', label: 'Active' }, { value: 'suspended', label: 'Suspended' }, { value: 'deactivated', label: 'Deactivated' }]} />
            {error ? <Notice tone="danger" text={error} /> : null}
            <Small>{data ? `${data.users.length} account(s)${data.users.length === 200 ? ' (first 200)' : ''}` : 'Loading …'}</Small>
            {data?.users.map(u => <UserCard key={u.id} u={u} onChanged={reload} />)}
        </Screen>
    );
}

function UserCard({ u, onChanged }: { u: U; onChanged: () => Promise<void> }) {
    const { user } = useAuth();
    const [action, setAction] = useState<'active' | 'suspended' | 'deactivated' | null>(null);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
    async function save() {
        setBusy(true); setMsg(null);
        try {
            const r = await api<{ message: string }>(`/admin/users/${u.id}/status`, { method: 'PATCH', body: { status: action, reason: reason.trim() } });
            setMsg({ tone: 'success', text: r.message }); setAction(null); setReason('');
            await onChanged();
        } catch (e) { setMsg({ tone: 'danger', text: formError(e).message }); } finally { setBusy(false); }
    }
    const me = user?.id === u.id;
    return (
        <Card>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                <Badge tone="neutral" text={ROLE[u.role] || u.role} />
                <Badge tone={TONE[u.status] || 'neutral'} text={u.status} />
                {u.verification_status && u.verification_status !== 'approved' ? <Badge tone="warning" text={`Profile ${u.verification_status.replace('_', ' ')}`} /> : null}
            </View>
            <Body style={{ fontWeight: '600', marginTop: space.sm }}>{u.name || u.email || u.phone}{me ? ' (you)' : ''}</Body>
            <Small>{[u.patient_number, u.phone, u.email].filter(Boolean).join(' · ')}</Small>
            <Small>Joined {formatDateTime(u.created_at)}{u.last_login_at ? ` · last sign-in ${formatDateTime(u.last_login_at)}` : ' · never signed in'}</Small>
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm }}>
                {u.role === 'practitioner' ? <Button title="Review" kind="secondary" onPress={() => router.push(`/review/practitioner/${u.id}`)} /> : null}
                {u.patient_id ? <Button title="Open file" kind="secondary" onPress={() => router.push(`/review/patient/${u.patient_id}`)} /> : null}
                {!me && u.status !== 'suspended' ? <Button title="Suspend" kind="ghost" onPress={() => setAction('suspended')} /> : null}
                {!me && u.status !== 'active' ? <Button title="Reactivate" kind="ghost" onPress={() => setAction('active')} /> : null}
                {!me && u.status !== 'deactivated' ? <Button title="Deactivate" kind="ghost" onPress={() => setAction('deactivated')} /> : null}
            </View>
            {action ? (
                <View style={{ marginTop: space.sm }}>
                    <Field label={`Reason to ${action === 'active' ? 'reactivate' : action === 'suspended' ? 'suspend' : 'deactivate'} (recorded)`} value={reason} onChangeText={setReason} multiline />
                    <View style={{ flexDirection: 'row', gap: space.sm }}>
                        <Button title="Confirm" kind={action === 'active' ? 'primary' : 'danger'} onPress={save} busy={busy} disabled={reason.trim().length < 3} style={{ flex: 1 }} />
                        <Button title="Cancel" kind="secondary" onPress={() => setAction(null)} style={{ flex: 1 }} />
                    </View>
                </View>
            ) : null}
        </Card>
    );
}
