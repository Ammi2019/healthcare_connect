// A practitioner's public profile, their free times, and booking.
import { PractitionerPhoto } from '@/components/PractitionerPhoto';
import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import * as Location from 'expo-location';
import { View } from 'react-native';
import { api, ApiError, type PublicPractitioner, type Slot } from '@/lib/api';
import { formatDay, money, nextDays, VISIT_TYPE } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Empty, Field, Heading, Loading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { space } from '@/ui/theme';

type VisitType = 'clinic' | 'home' | 'tele';
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export default function PractitionerScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const { data, error } = useApi<{ practitioner: PublicPractitioner; availability: { weekday: number; start_time: string; end_time: string }[]; rating: { average: string | null; count: number } }>(`/practitioners/${id}`);
    const days = nextDays(14);
    const [day, setDay] = useState(days[0]);
    const [slots, setSlots] = useState<Slot[] | null>(null);
    const [slot, setSlot] = useState<string | null>(null);
    const [type, setType] = useState<VisitType | null>(null);
    const [reason, setReason] = useState('');
    const [landmarks, setLandmarks] = useState('');
    const [pin, setPin] = useState<{ latitude: number; longitude: number } | null>(null);
    const [pinError, setPinError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [formErr, setFormErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);

    const p = data?.practitioner;
    const types: VisitType[] = p ? (['clinic', 'home', 'tele'] as VisitType[]).filter(t =>
        t === 'clinic' ? p.offers_clinic_visits : t === 'home' ? p.offers_home_visits : p.offers_teleconsult) : [];

    useEffect(() => { if (types.length && !type) setType(types[0]); }, [types.length]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        setSlots(null); setSlot(null);
        api<{ slots: Slot[] }>(`/practitioners/${id}/slots?date=${day}`, { auth: false })
            .then(r => setSlots(r.slots))
            .catch(() => setSlots([]));
    }, [id, day]);

    async function pinMyLocation() {
        setPinError(null);
        try {
            const { status } = await Location.requestForegroundPermissionsAsync();
            if (status !== 'granted') { setPinError('Location permission is needed to pin your home.'); return; }
            const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
            setPin({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        } catch { setPinError('Could not get your location. Try again outside or near a window.'); }
    }

    async function book() {
        if (!slot || !type) return;
        setBusy(true); setFormErr(null);
        try {
            const body: Record<string, unknown> = { practitioner_id: id, type, starts_at: slot, reason: reason.trim() || undefined };
            if (type === 'home' && pin) Object.assign(body, { visit_latitude: pin.latitude, visit_longitude: pin.longitude, visit_landmarks: landmarks.trim() || undefined });
            const r = await api<{ booking: { id: string } }>('/bookings', { method: 'POST', body });
            router.replace(`/booking/${r.booking.id}`);
        } catch (e) {
            setFormErr(formError(e));
            if (e instanceof ApiError && e.status === 409) {   // the slot may have just gone: refresh the times
                api<{ slots: Slot[] }>(`/practitioners/${id}/slots?date=${day}`, { auth: false }).then(r => setSlots(r.slots)).catch(() => {});
            }
        } finally { setBusy(false); }
    }

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!p) return <Loading />;

    return (
        <Screen>
            <View style={{ alignItems: 'center', marginBottom: space.sm }}>
                <PractitionerPhoto id={p.id} name={p.full_name} hasPhoto={p.has_photo} size={112} />
            </View>
            <Title>{p.full_name}</Title>
            <Small>{p.cadre} · registered with {p.regulator} ({p.registration_number})</Small>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginVertical: space.md }}>
                {p.badges.map(b => <Badge key={b} tone="success" text={b} />)}
            </View>
            {p.bio ? <Body>{p.bio}</Body> : null}
            <Card>
                <Row label="Fee" value={money(p.consultation_fee)} />
                <Row label="Visits" value={types.map(t => VISIT_TYPE[t]).join(', ') || '—'} />
                {p.offers_home_visits && p.service_radius_km ? <Row label="Home visits within" value={`${Number(p.service_radius_km)} km`} /> : null}
                <Row label="Languages" value={p.languages.join(', ')} />
                {data.rating.count ? <Row label="Rating" value={`${data.rating.average} / 5 (${data.rating.count})`} /> : null}
                {data.availability.length ? <Row label="Usually available" value={data.availability.map(a => `${WEEKDAYS[a.weekday].slice(0, 3)} ${a.start_time}–${a.end_time}`).join('\n')} /> : null}
            </Card>

            <Heading>Choose a day</Heading>
            <Choice value={day} onChange={setDay} options={days.map(d => ({ value: d, label: formatDay(d + 'T10:00:00Z') }))} />

            <Heading>Choose a time</Heading>
            {slots === null ? <Small>Loading times…</Small>
                : slots.length === 0 ? <Empty title="No free times on this day" text="Try another day." />
                    : <Choice value={slot} onChange={setSlot} options={slots.map(s => ({ value: s.starts_at, label: s.local_time }))} />}

            {slot ? (
                <>
                    <Heading>Your visit</Heading>
                    <Choice label="Type of visit" value={type} onChange={setType} options={types.map(t => ({ value: t, label: VISIT_TYPE[t] }))} />
                    {type === 'home' ? (
                        <Card>
                            <Body style={{ fontWeight: '600' }}>Where should they come?</Body>
                            <Small>Stand at the home and pin it. The exact pin is only shown to the practitioner after they confirm.</Small>
                            <View style={{ height: space.sm }} />
                            <Button title={pin ? 'Pinned ✓ (tap to pin again)' : 'Pin my current location'} kind="secondary" onPress={pinMyLocation} />
                            {pinError ? <Small muted={false}>{pinError}</Small> : null}
                            <View style={{ height: space.md }} />
                            <Field label="Landmarks (optional)" value={landmarks} onChangeText={setLandmarks} placeholder="Blue gate opposite the market"
                                error={formErr?.fields.visit_landmarks} />
                        </Card>
                    ) : null}
                    <Field label="Reason for the visit (optional)" value={reason} onChangeText={setReason} multiline
                        hint="Only the practitioner sees this." error={formErr?.fields.reason} />
                    {formErr ? <Notice tone="danger" text={formErr.fields.visit_latitude || formErr.message} /> : null}
                    <Button title="Request this visit" onPress={book} busy={busy} disabled={type === 'home' && !pin} />
                    <View style={{ height: space.sm }} />
                    <Small>The practitioner confirms the request. Booking does not open your file: if they need it, they will ask you first.</Small>
                </>
            ) : null}
        </Screen>
    );
}
