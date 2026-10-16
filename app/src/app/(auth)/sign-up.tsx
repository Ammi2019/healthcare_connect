// Patient sign-up. Practitioners will register in the practitioner screens (next stage).
// Sex (male or female) and date of birth are required: practitioners need them to choose
// the right assessment (for example Antenatal, Under Five, or WHO ETAT triage for children).
// Where the patient lives (province -> district -> town) is chosen from dropdowns; the district
// gives the patient number its ending, e.g. HC000001-64 for Chingola.
import { useState } from 'react';
import { router } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { formError } from '@/lib/useApi';
import { Button, Choice, Field, Gap, Notice, Screen, Small } from '@/ui/components';
import { DateField } from '@/ui/DateField';
import { emptyLocation, LocationPicker, locationBody, locationComplete, type Location } from '@/components/LocationPicker';

type Sex = 'female' | 'male';

// Today in Zambia, as the latest possible date of birth
const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);

export default function SignUp() {
    const { signUpPatient } = useAuth();
    const [form, setForm] = useState({ full_name: '', phone: '', email: '', password: '' });
    const [dob, setDob] = useState('');
    const [sex, setSex] = useState<Sex | null>(null);
    const [place, setPlace] = useState<Location>(emptyLocation);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ message: string; fields: Record<string, string> } | null>(null);
    const set = (k: keyof typeof form) => (v: string) => setForm(f => ({ ...f, [k]: v }));

    async function submit() {
        setBusy(true);
        setError(null);
        try {
            await signUpPatient({ ...form, date_of_birth: dob, sex: sex || '', ...locationBody(place) });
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
            <Choice<Sex> label="Sex" value={sex} onChange={setSex} options={[{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]} />
            {error?.fields.sex ? <Small muted={false}>{error.fields.sex}</Small> : null}
            <DateField label="Date of birth" value={dob} onChange={setDob} min="1900-01-01" max={today}
                hint="Tap to choose from the calendar." error={error?.fields.date_of_birth} />
            <LocationPicker value={place} onChange={setPlace} errors={error?.fields} />
            <Field label="Phone number" value={form.phone} onChangeText={set('phone')} keyboardType="phone-pad" autoComplete="tel"
                placeholder="0971234567" hint="A phone number or an email is needed to sign in." error={error?.fields.phone} />
            <Field label="Email (optional)" value={form.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none"
                autoComplete="email" error={error?.fields.email} />
            <Field label="Password" value={form.password} onChangeText={set('password')} secureTextEntry autoComplete="new-password"
                hint="At least 10 characters, with letters and numbers." error={error?.fields.password} />
            <Small>By creating an account you agree that your health information is kept in your patient file, which you control.</Small>
            <Gap />
            <Button title="Create account" onPress={submit} busy={busy} disabled={!form.full_name || !form.password || !sex || !dob || !locationComplete(place)} />
            <Gap />
            <Button title="I already have an account" kind="ghost" onPress={() => router.replace('/sign-in')} />
        </Screen>
    );
}
