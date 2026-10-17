// Administrators: create verifier and administrator accounts, and see existing staff.
import { useState } from 'react';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Field, Heading, Notice, Screen, Small } from '@/ui/components';

type U = { id: string; role: string; status: string; phone: string | null; email: string | null; created_at: string; last_login_at: string | null };

export default function Staff() {
    const verifiers = useApi<{ users: U[] }>('/admin/users?role=verifier');
    const admins = useApi<{ users: U[] }>('/admin/users?role=admin');
    const [role, setRole] = useState<'verifier' | 'admin'>('verifier');
    const [form, setForm] = useState({ email: '', phone: '', password: '' });
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);
    const [ok, setOk] = useState<string | null>(null);
    const set = (k: keyof typeof form) => (v: string) => setForm(x => ({ ...x, [k]: v }));
    async function create() {
        setBusy(true); setErr(null); setOk(null);
        try {
            const body: Record<string, string> = { role };
            for (const [k, v] of Object.entries(form)) if (v.trim()) body[k] = v.trim();
            await api('/admin/staff', { method: 'POST', body });
            setOk(`${role === 'admin' ? 'Administrator' : 'Verifier'} account created. Give them the password privately; they can sign in straight away.`);
            setForm({ email: '', phone: '', password: '' });
            await Promise.all([verifiers.reload(), admins.reload()]);
        } catch (e) { setErr(formError(e)); } finally { setBusy(false); }
    }
    const staff = [...(admins.data?.users || []), ...(verifiers.data?.users || [])];
    return (
        <Screen>
            <Heading>New staff account</Heading>
            {ok ? <Notice tone="success" text={ok} /> : null}
            {err ? <Notice tone="danger" text={err.message} /> : null}
            <Choice label="Role" value={role} onChange={setRole} options={[
                { value: 'verifier', label: 'Verifier (reviews health workers)' }, { value: 'admin', label: 'Administrator (everything)' },
            ]} />
            <Field label="Email" value={form.email} onChangeText={set('email')} autoCapitalize="none" keyboardType="email-address" error={err?.fields.email} />
            <Field label="Phone (optional)" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" error={err?.fields.phone} />
            <Field label="Temporary password" value={form.password} onChangeText={set('password')} secureTextEntry hint="At least 10 characters, with letters and numbers." error={err?.fields.password} />
            <Button title="Create account" onPress={create} busy={busy} disabled={(!form.email && !form.phone) || form.password.length < 10} />
            {role === 'admin' ? <Small>Administrators can open and share any patient file. Create these accounts sparingly.</Small> : null}

            <Heading>Staff</Heading>
            {staff.map(u => (
                <Card key={u.id}>
                    <Badge tone={u.role === 'admin' ? 'warning' : 'info'} text={u.role === 'admin' ? 'Administrator' : 'Verifier'} />
                    <Body style={{ fontWeight: '600', marginTop: 6 }}>{u.email || u.phone}</Body>
                    <Small>{u.status} · created {formatDateTime(u.created_at)}{u.last_login_at ? ` · last sign-in ${formatDateTime(u.last_login_at)}` : ''}</Small>
                </Card>
            ))}
        </Screen>
    );
}
