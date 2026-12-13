// Register a new patient (a walk-in) in the patient registry. The system first checks for the same
// NRC, or a very similar name with the same date of birth, so the same person is not registered
// twice. After registering, start a visit to open their file.
import { useState } from 'react';
import { router } from 'expo-router';
import { api, ApiError, type RegistryPatient } from '@/lib/api';
import { formError } from '@/lib/useApi';
import { Button, Choice, Field, Gap, Heading, Notice, Screen, Small } from '@/ui/components';
import { DateField } from '@/ui/DateField';
import { emptyLocation, LocationPicker, locationBody, locationComplete, type Location } from '@/components/LocationPicker';
import { PatientCard } from '@/components/PatientCard';

type Sex = 'female' | 'male';
const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);   // today in Zambia

export default function RegisterPatient() {
    const [f, setF] = useState({ full_name: '', phone: '', nrc: '', address_text: '', next_of_kin_name: '', next_of_kin_phone: '' });
    const [dob, setDob] = useState('');
    const [sex, setSex] = useState<Sex | null>(null);
    const [place, setPlace] = useState<Location>(emptyLocation);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<{ message: string; fields: Record<string, string> } | null>(null);
    const [matches, setMatches] = useState<RegistryPatient[] | null>(null);
    const set = (k: keyof typeof f) => (v: string) => setF(x => ({ ...x, [k]: v }));

    async function submit(confirmNew = false) {
        setBusy(true); setError(null);
        try {
            const body: Record<string, unknown> = { ...f, date_of_birth: dob, sex: sex || '', ...locationBody(place), confirm_new: confirmNew };
            for (const k of Object.keys(f)) if (!(body[k] as string).trim()) delete body[k];
            const r = await api<{ patient: RegistryPatient; message: string }>('/registry/patients', { method: 'POST', body });
            router.replace(`/work/registry/${r.patient.id}` as never);
        } catch (e) {
            // 409 with possible_matches: show them, and let the user choose
            const found: RegistryPatient[] | undefined = e instanceof ApiError ? e.body?.possible_matches : undefined;
            if (found?.length) setMatches(found);
            else setError(formError(e));
        } finally { setBusy(false); }
    }

    if (matches) {
        return (
            <Screen>
                <Notice tone="warning" text="This patient may already be registered. If one of these is the patient, open them instead of registering again." />
                {matches.map(p => <PatientCard key={p.id} p={p} />)}
                <Gap />
                <Button title="None of these: register as a new patient" kind="secondary" busy={busy} onPress={() => { void submit(true); }} />
                <Gap />
                <Button title="Back to the form" kind="ghost" onPress={() => { setMatches(null); setError(null); }} />
            </Screen>
        );
    }

    return (
        <Screen>
            <Small>Ask the patient for their NRC or phone number first and search for them: they may already be registered.</Small>
            <Gap />
            {error ? <Notice tone="danger" text={error.message} /> : null}
            <Heading>Who they are</Heading>
            <Field label="Full name" value={f.full_name} onChangeText={set('full_name')} autoComplete="off" error={error?.fields.full_name} />
            <Choice<Sex> label="Sex" value={sex} onChange={setSex} options={[{ value: 'female', label: 'Female' }, { value: 'male', label: 'Male' }]} />
            {error?.fields.sex ? <Small muted={false}>{error.fields.sex}</Small> : null}
            <DateField label="Date of birth" value={dob} onChange={setDob} min="1900-01-01" max={today} error={error?.fields.date_of_birth} />
            <Field label="NRC (optional)" value={f.nrc} onChangeText={set('nrc')} placeholder="123456/78/9" autoCapitalize="none"
                hint="Kept encrypted. Lets anyone find the patient again exactly." error={error?.fields.nrc} />
            <Heading>Where they live</Heading>
            <LocationPicker value={place} onChange={setPlace} errors={error?.fields} />
            <Field label="Address (optional)" value={f.address_text} onChangeText={set('address_text')} error={error?.fields.address_text} />
            <Heading>Contact</Heading>
            <Field label="Phone (optional)" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="0971234567" error={error?.fields.phone} />
            <Field label="Next of kin (optional)" value={f.next_of_kin_name} onChangeText={set('next_of_kin_name')} error={error?.fields.next_of_kin_name} />
            <Field label="Next of kin phone (optional)" value={f.next_of_kin_phone} onChangeText={set('next_of_kin_phone')} keyboardType="phone-pad" error={error?.fields.next_of_kin_phone} />
            <Gap />
            <Button title="Register patient" busy={busy} onPress={() => { void submit(false); }}
                disabled={!f.full_name.trim() || !sex || !dob || !locationComplete(place)} />
        </Screen>
    );
}
