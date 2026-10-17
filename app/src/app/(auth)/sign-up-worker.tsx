// Health-worker registration: any cadre on the platform (doctors, clinical officers, nurses,
// midwives, physiotherapists ...). After this, the worker uploads documents, signs the
// confidentiality pledge and adds equipment; a verifier then approves them.
import { useState } from 'react';
import { router } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { formError, useApi } from '@/lib/useApi';
import { Button, Choice, Field, Gap, Notice, Screen, Small } from '@/ui/components';

type Cadre = { code: string; name: string; regulator: string };

export default function SignUpWorker() {
    const { signUpPractitioner } = useAuth();
    const { data } = useApi<{ cadres: Cadre[] }>('/reference/cadres');
    const [form, setForm] = useState({ full_name: '', phone: '', email: '', registration_number: '', password: '' });
    const [cadre, setCadre] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ message: string; fields: Record<string, string> } | null>(null);
    const set = (k: keyof typeof form) => (v: string) => setForm(f => ({ ...f, [k]: v }));
    const chosen = data?.cadres.find(c => c.code === cadre);

    async function submit() {
        setBusy(true);
        setError(null);
        try {
            await signUpPractitioner({ ...form, cadre_code: cadre || '' });
        } catch (e) {
            setError(formError(e));
        } finally {
            setBusy(false);
        }
    }

    return (
        <Screen>
            <Notice text="Register with the details on your council registration. A verifier checks your licence, national ID, confidentiality pledge and equipment before patients can book you." />
            {error ? <Notice tone="danger" text={error.message} /> : null}
            <Field label="Full name (as on your council registration)" value={form.full_name} onChangeText={set('full_name')} autoComplete="name" error={error?.fields.full_name} />
            <Choice label="Your cadre" value={cadre} onChange={setCadre}
                options={(data?.cadres || []).map(c => ({ value: c.code, label: c.name }))} />
            {error?.fields.cadre_code ? <Small muted={false}>{error.fields.cadre_code}</Small> : null}
            <Field label={chosen ? `${chosen.regulator} registration number` : 'Council registration number'} value={form.registration_number}
                onChangeText={set('registration_number')} autoCapitalize="characters" placeholder="NMCZ/RN/12345" error={error?.fields.registration_number} />
            <Field label="Email" value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none"
                autoComplete="email" hint="Required for health workers. You can sign in with it." error={error?.fields.email} />
            <Field label="Phone number" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" autoComplete="tel"
                placeholder="0971234567" hint="Patients can call you on it once a visit is confirmed." error={error?.fields.phone} />
            <Field label="Password" value={form.password} onChangeText={set('password')} secureTextEntry autoComplete="new-password"
                hint="At least 10 characters, with letters and numbers." error={error?.fields.password} />
            <Gap />
            <Button title="Register as a health worker" onPress={submit} busy={busy}
                disabled={!form.full_name || !cadre || !form.registration_number || !form.email.trim() || !form.password} />
            <Gap />
            <Button title="I already have an account" kind="ghost" onPress={() => router.replace('/sign-in')} />
        </Screen>
    );
}
