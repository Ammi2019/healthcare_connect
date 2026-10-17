import { useState } from 'react';
import { router } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { api, type Notification } from '@/lib/api';
import { formError } from '@/lib/useApi';
import { formatDateTime } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { Body, Button, Card, Field, Gap, Heading, Notice, Row, Screen, Small } from '@/ui/components';

export default function WorkAccount() {
    const { me, signOut, refresh } = useAuth();
    const [editing, setEditing] = useState(false);
    const [email, setEmail] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
    async function saveEmail() {
        setBusy(true); setMsg(null);
        try {
            const r = await api<{ message: string }>('/auth/email', { method: 'PUT', body: { email: email.trim() } });
            setMsg({ tone: 'success', text: r.message }); setEditing(false);
            await refresh();
        } catch (e) { const f = formError(e); setMsg({ tone: 'danger', text: f.fields.email || f.message }); } finally { setBusy(false); }
    }
    const { data } = useApi<{ notifications: Notification[] }>('/auth/notifications');
    return (
        <Screen>
            <Heading>Your account</Heading>
            <Card>
                <Row label="Phone" value={me?.user.phone || '—'} />
                <Row label="Email" value={me?.user.email || 'Not added yet'} />
            </Card>
            {!me?.user.email ? <Notice tone="warning" text="Health workers must have an email address. Add yours to be approved." /> : null}
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            {editing || !me?.user.email ? (
                <>
                    <Field label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
                    <Button title="Save email" onPress={saveEmail} busy={busy} disabled={!email.includes('@')} />
                    <Gap />
                </>
            ) : <Button title="Change email" kind="ghost" onPress={() => { setEmail(me.user.email || ''); setEditing(true); }} />}
            <Button title="Edit my public profile" kind="secondary" onPress={() => router.push('/work/profile')} />
            <Heading>Notifications</Heading>
            {data?.notifications.length === 0 ? <Small>No notifications.</Small> : null}
            {data?.notifications.slice(0, 20).map(n => (
                <Card key={n.id}>
                    <Body style={{ fontWeight: n.read_at ? '400' : '600' }}>{n.title}</Body>
                    {n.body ? <Small muted={false}>{n.body}</Small> : null}
                    <Small>{formatDateTime(n.created_at)}</Small>
                </Card>
            ))}
            <Gap size={24} />
            <Button title="Sign out" kind="danger" onPress={() => { void signOut(); }} />
        </Screen>
    );
}
