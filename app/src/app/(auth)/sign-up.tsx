// Patient sign-up. Practitioners will register in the practitioner screens (next stage).
import { useState } from 'react';
import { router } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { formError } from '@/lib/useApi';
import { Button, Choice, Field, Gap, Notice, Screen, Small } from '@/ui/components';

type Sex = 'female' | 'male' | 'other' | 'unknown';

export default function SignUp() {
    const { signUpPatient } = useAuth();
    const [form, setForm] = useState({ full_name: '', phone: '', email: '', date_of_birth: '', password: '' });
    const [sex, setSex] = useState<Sex>('unknown');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ message: string; fields: Record<string, string> } | null>(null);
    const set = (k: keyof typeof form) => (v: string) => setForm(f => ({ ...f, [k]: v }));

    async function submit() {
        setBusy(true);
        setError(null);
        try {
            await signUpPatient({ ...form, sex });
        } catch (e) {
            setError(formError(e));
        } finally {
            setBusy(false);
        }
    }

    return (
        <Screen>
            {error ? <Notice tone="danger" text={error.message} /> : null}
            <Field label="Full name" value={form.full_name} onChangeText={set('full_name')} autoComplete="name" error={error?.fields.full_name} />
            <Field label="Phone number" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" autoComplete="tel"
                placeholder="0971234567" hint="A phone number or an email is needed to sign in." error={error?.fields.phone} />
            <Field label="Email (optional)" value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none"
                autoComplete="email" error={error?.fields.email} />
            <Field label="Date of birth (optional)" value={form.date_of_birth} onChangeText={set('date_of_birth')} placeholder="1990-05-31"
                hint="Year-month-day. Helps practitioners choose the right assessment." error={error?.fields.date_of_birth} />
            <Choice label="Sex" value={sex} onChange={setSex} options={[
                { value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }, { value: 'other', label: 'Other' }, { value: 'unknown', label: 'Prefer not to say' },
            ]} />
            <Field label="Password" value={form.password} onChangeText={set('password')} secureTextEntry autoComplete="new-password"
                hint="At least 10 characters, with letters and numbers." error={error?.fields.password} />
            <Small>By creating an account you agree that your health information is kept in your patient file, which you control.</Small>
            <Gap />
            <Button title="Create account" onPress={submit} busy={busy} disabled={!form.full_name || !form.password} />
            <Gap />
            <Button title="I already have an account" kind="ghost" onPress={() => router.replace('/sign-in')} />
        </Screen>
    );
}
