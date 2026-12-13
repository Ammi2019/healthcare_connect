// Staff registration, for every group on the platform: clinical (doctors, clinical officers, nurses,
// midwives, physiotherapists), pharmacy, laboratory, and records / front desk. Council-registered staff
// give their registration number; records staff have none. After this, the staff member uploads
// documents and signs the confidentiality pledge; a verifier then approves them.
import { useState } from 'react';
import { router } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { formError, useApi } from '@/lib/useApi';
import { Button, Choice, Field, Gap, Notice, Screen, Small } from '@/ui/components';

type Cadre = { code: string; name: string; regulator: string | null; staff_group: 'clinical' | 'pharmacy' | 'laboratory' | 'records' };
const GROUPS: { value: Cadre['staff_group']; label: string }[] = [
    { value: 'clinical', label: 'Clinical' }, { value: 'pharmacy', label: 'Pharmacy' },
    { value: 'laboratory', label: 'Laboratory' }, { value: 'records', label: 'Records / front desk' },
];

export default function SignUpWorker() {
    const { signUpPractitioner } = useAuth();
    const { data } = useApi<{ cadres: Cadre[] }>('/reference/cadres');
    const [form, setForm] = useState({ full_name: '', phone: '', email: '', registration_number: '', password: '' });
    const [group, setGroup] = useState<Cadre['staff_group']>('clinical');
    const [cadre, setCadre] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ message: string; fields: Record<string, string> } | null>(null);
    const set = (k: keyof typeof form) => (v: string) => setForm(f => ({ ...f, [k]: v }));
    const chosen = data?.cadres.find(c => c.code === cadre);
    const needsNumber = !chosen || !!chosen.regulator;

    async function submit() {
        setBusy(true);
        setError(null);
        try {
            await signUpPractitioner({ ...form, registration_number: needsNumber ? form.registration_number : '', cadre_code: cadre || '' });
        } catch (e) {
            setError(formError(e));
        } finally {
            setBusy(false);
        }
    }

    return (
        <Screen>
            <Notice text="Register with the details on your council registration (if you have one). A verifier checks your documents and your signed confidentiality pledge before you can see patients." />
            {error ? <Notice tone="danger" text={error.message} /> : null}
            <Field label="Full name (as on your council registration)" value={form.full_name} onChangeText={set('full_name')} autoComplete="name" error={error?.fields.full_name} />
            <Choice label="I work in" value={group} onChange={g => {
                setGroup(g);
                // A group with a single role (records) picks it straight away
                const roles = (data?.cadres || []).filter(c => (c.staff_group || 'clinical') === g);
                setCadre(roles.length === 1 ? roles[0]!.code : null);
            }} options={GROUPS} />
            <Choice label="My role" value={cadre} onChange={setCadre}
                options={(data?.cadres || []).filter(c => (c.staff_group || 'clinical') === group).map(c => ({ value: c.code, label: c.name }))} />
            {error?.fields.cadre_code ? <Small muted={false}>{error.fields.cadre_code}</Small> : null}
            {needsNumber ? (
                <Field label={chosen ? `${chosen.regulator} registration number` : 'Council registration number'} value={form.registration_number}
                    onChangeText={set('registration_number')} autoCapitalize="characters" placeholder="NMCZ/RN/12345" error={error?.fields.registration_number} />
            ) : <Small>Records staff are not registered with a council, so no registration number is needed.</Small>}
            <Field label="Email" value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none"
                autoComplete="email" hint="Required for staff. You can sign in with it." error={error?.fields.email} />
            <Field label="Phone number" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" autoComplete="tel"
                placeholder="0971234567" hint="Patients can call you on it once a visit is confirmed." error={error?.fields.phone} />
            <Field label="Password" value={form.password} onChangeText={set('password')} secureTextEntry autoComplete="new-password"
                hint="At least 10 characters, with letters and numbers." error={error?.fields.password} />
            <Gap />
            <Button title="Create my staff account" onPress={submit} busy={busy}
                disabled={!form.full_name || !cadre || (needsNumber && !form.registration_number) || !form.email.trim() || !form.password} />
            <Gap />
            <Button title="I already have an account" kind="ghost" onPress={() => router.replace('/sign-in')} />
        </Screen>
    );
}
