// Read and sign the confidentiality pledge for the worker's council (NMCZ or HPCZ).
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Body, Button, Card, Field, Loading, Notice, Screen, Small, Title } from '@/ui/components';
import { radius, space, useColors } from '@/ui/theme';

type Pledge = { id: number; regulator: string; version: number; title: string; body: string; source_reference: string };
type PledgeResponse = { pledge: Pledge | null; signed: boolean; signature: { typed_name: string; signed_at: string } | null; sign_as?: string; message?: string };

export default function PledgeScreen() {
    const c = useColors();
    const { data, error, reload } = useApi<PledgeResponse>('/practitioner/pledge');
    const [name, setName] = useState('');
    const [agree, setAgree] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);

    async function sign() {
        if (!data?.pledge) return;
        setBusy(true); setErr(null);
        try {
            await api('/practitioner/pledge/sign', { method: 'POST', body: { pledge_version_id: data.pledge.id, typed_name: name.trim(), agree } });
            await reload();
        } catch (e) { setErr(formError(e)); } finally { setBusy(false); }
    }

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    if (!data.pledge) return <Screen><Notice tone="warning" text={data.message || 'Your council\'s pledge is not available yet.'} /></Screen>;
    const p = data.pledge;

    return (
        <Screen>
            <Title>{p.title}</Title>
            <Small>{p.regulator}, version {p.version} · {p.source_reference}</Small>
            <Card><Body>{p.body}</Body></Card>
            {data.signed && data.signature ? (
                <Notice tone="success" text={`Signed by ${data.signature.typed_name} on ${formatDateTime(data.signature.signed_at)}.`} />
            ) : (
                <>
                    {err ? <Notice tone="danger" text={err.message} /> : null}
                    <Field label="Type your full name to sign" value={name} onChangeText={setName}
                        placeholder={data.sign_as} hint={`Exactly as registered: ${data.sign_as}`} error={err?.fields.typed_name} />
                    <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: agree }} onPress={() => setAgree(a => !a)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md, minHeight: 44 }}>
                        <View style={{ width: 24, height: 24, borderRadius: radius.sm, borderWidth: 2, borderColor: c.primary, backgroundColor: agree ? c.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                            {agree ? <Text style={{ color: c.primaryText, fontWeight: '800' }}>✓</Text> : null}
                        </View>
                        <Text style={{ color: c.text, flex: 1, fontSize: 15 }}>I have read this pledge and I agree to keep it.</Text>
                    </Pressable>
                    {err?.fields.agree ? <Small muted={false}>{err.fields.agree}</Small> : null}
                    <Button title="Sign the pledge" onPress={sign} busy={busy} disabled={!name.trim() || !agree} />
                </>
            )}
        </Screen>
    );
}
