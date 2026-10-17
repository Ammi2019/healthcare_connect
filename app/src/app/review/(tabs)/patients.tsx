// Administrators: find any patient by patient number, name or phone. Every search is audited.
import { useState } from 'react';
import { router } from 'expo-router';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { formError } from '@/lib/useApi';
import { Body, Button, Card, Field, Notice, Screen, Small } from '@/ui/components';

type Found = { id: string; patient_number: string; full_name: string; date_of_birth: string | null; sex: string; phone: string | null };

export default function AdminPatients() {
    const [q, setQ] = useState('');
    const [found, setFound] = useState<Found[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    async function search() {
        setBusy(true); setErr(null);
        try { setFound((await api<{ patients: Found[] }>(`/admin/patients?q=${encodeURIComponent(q.trim())}`)).patients); }
        catch (e) { setErr(formError(e).message); } finally { setBusy(false); }
    }
    return (
        <Screen>
            <Notice tone="warning" text="Opening a patient's file is recorded in the audit log and the patient is told." />
            <Field label="Patient number, name or phone" value={q} onChangeText={setQ} placeholder="HC000001-64, Grace, 0961…" autoCapitalize="none"
                onSubmitEditing={search} returnKeyType="search" />
            <Button title="Search" onPress={search} busy={busy} disabled={q.trim().length < 2} />
            {err ? <Notice tone="danger" text={err} /> : null}
            {found && found.length === 0 ? <Small>No patient found.</Small> : null}
            {found?.map(p => (
                <Card key={p.id} onPress={() => router.push(`/review/patient/${p.id}`)} accessibilityLabel={`Open ${p.full_name}`}>
                    <Body style={{ fontWeight: '600' }}>{p.full_name}</Body>
                    <Small>{p.patient_number} · {p.sex}{p.date_of_birth ? ` · born ${formatDate(p.date_of_birth)}` : ''}{p.phone ? ` · ${p.phone}` : ''}</Small>
                </Card>
            ))}
        </Screen>
    );
}
