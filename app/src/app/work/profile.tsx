// The health worker's public profile: about me, fee, services, and base location
// (patients only ever see it rounded to about 1 km).
import { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import { View } from 'react-native';
import { api, type PractitionerProfile } from '@/lib/api';
import { formError, useApi } from '@/lib/useApi';
import { Button, Choice, Field, Heading, Loading, Notice, Screen, Small } from '@/ui/components';
import { space } from '@/ui/theme';

type YesNo = 'yes' | 'no';
const yn = (b: boolean): YesNo => (b ? 'yes' : 'no');

export default function Profile() {
    const { data, reload } = useApi<{ profile: PractitionerProfile }>('/practitioner/profile');
    const [f, setF] = useState({ bio: '', practice_address: '', consultation_fee: '', service_radius_km: '', languages: '' });
    const [clinic, setClinic] = useState<YesNo>('yes');
    const [home, setHome] = useState<YesNo>('no');
    const [tele, setTele] = useState<YesNo>('no');
    const [point, setPoint] = useState<{ latitude: number; longitude: number } | null>(null);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
    const [fields, setFields] = useState<Record<string, string>>({});
    const set = (k: keyof typeof f) => (v: string) => setF(x => ({ ...x, [k]: v }));

    useEffect(() => {
        const p = data?.profile;
        if (!p) return;
        setF({ bio: p.bio || '', practice_address: p.practice_address || '', consultation_fee: p.consultation_fee ? String(Number(p.consultation_fee)) : '',
            service_radius_km: p.service_radius_km ? String(Number(p.service_radius_km)) : '', languages: p.languages.join(', ') });
        setClinic(yn(p.offers_clinic_visits)); setHome(yn(p.offers_home_visits)); setTele(yn(p.offers_teleconsult));
        if (p.latitude !== null && p.longitude !== null) setPoint({ latitude: p.latitude, longitude: p.longitude });
    }, [data]);

    async function locate() {
        const { status } = await Location.requestForegroundPermissionsAsync();
        if (status !== 'granted') { setMsg({ tone: 'danger', text: 'Location permission is needed to set your base.' }); return; }
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        setPoint({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
    }

    async function save() {
        setBusy(true); setMsg(null); setFields({});
        try {
            const body: Record<string, unknown> = {
                bio: f.bio.trim() || undefined, practice_address: f.practice_address.trim() || undefined,
                consultation_fee: f.consultation_fee || undefined, service_radius_km: f.service_radius_km || undefined,
                languages: f.languages.split(',').map(s => s.trim()).filter(Boolean),
                offers_clinic_visits: clinic === 'yes', offers_home_visits: home === 'yes', offers_teleconsult: tele === 'yes',
            };
            if (point) Object.assign(body, point);
            await api('/practitioner/profile', { method: 'PUT', body });
            setMsg({ tone: 'success', text: 'Saved.' });
            await reload();
        } catch (e) { const fe = formError(e); setMsg({ tone: 'danger', text: fe.message }); setFields(fe.fields); } finally { setBusy(false); }
    }

    if (!data) return <Loading />;
    return (
        <Screen>
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            <Field label="About me" value={f.bio} onChangeText={set('bio')} multiline placeholder="Experience, special interests…" error={fields.bio} />
            <Field label="Languages" value={f.languages} onChangeText={set('languages')} hint="Separate with commas: English, Nyanja, Bemba" />
            <Field label="Consultation fee (Kwacha)" value={f.consultation_fee} onChangeText={set('consultation_fee')} keyboardType="decimal-pad" error={fields.consultation_fee} />
            <Heading>Visits I offer</Heading>
            <Choice label="At my clinic" value={clinic} onChange={setClinic} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
            <Choice label="At the patient's home" value={home} onChange={setHome} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
            <Choice label="By phone or video" value={tele} onChange={setTele} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
            {home === 'yes' ? <Field label="How far I travel for home visits (km)" value={f.service_radius_km} onChangeText={set('service_radius_km')} keyboardType="decimal-pad" error={fields.service_radius_km} /> : null}
            <Heading>Where I work from</Heading>
            <Field label="Clinic address (shown after a booking is confirmed)" value={f.practice_address} onChangeText={set('practice_address')} />
            <Button title={point ? 'Base location set ✓ (tap to update)' : 'Use my current location as my base'} kind="secondary" onPress={locate} />
            <Small>Patients searching nearby only see your location rounded to about 1 km.</Small>
            {fields.latitude ? <Small muted={false}>{fields.latitude}</Small> : null}
            <View style={{ height: space.lg }} />
            <Button title="Save profile" onPress={save} busy={busy} />
        </Screen>
    );
}
