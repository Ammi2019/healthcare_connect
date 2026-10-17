// Find care: verified practitioners near the patient.
// Uses the phone's location if allowed; otherwise the patient picks their town.
import { PractitionerPhoto } from '@/components/PractitionerPhoto';
import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import * as Location from 'expo-location';
import { View } from 'react-native';
import { api, ApiError, type NearbyPractitioner } from '@/lib/api';
import { cadreName, money } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Empty, Heading, Notice, Screen, Small } from '@/ui/components';
import { space } from '@/ui/theme';

// Town centres, for people who prefer not to share their location
const TOWNS = {
    chipata: { label: 'Chipata', lat: -13.6333, lng: 32.6500 },
    lusaka: { label: 'Lusaka', lat: -15.4167, lng: 28.2833 },
    ndola: { label: 'Ndola', lat: -12.9587, lng: 28.6366 },
    kitwe: { label: 'Kitwe', lat: -12.8024, lng: 28.2132 },
    kabwe: { label: 'Kabwe', lat: -14.4469, lng: 28.4464 },
    livingstone: { label: 'Livingstone', lat: -17.8419, lng: 25.8543 },
} as const;
type Town = keyof typeof TOWNS;
type Place = { lat: number; lng: number; label: string };

export default function Find() {
    // Every cadre registered on the platform (doctors, clinical officers, nurses, midwives, physiotherapists ...)
    const { data: cadres } = useApi<{ cadres: { code: string; name: string }[] }>('/reference/cadres');
    const [place, setPlace] = useState<Place | null>(null);
    const [radius, setRadius] = useState<'5' | '10' | '25' | '50'>('10');
    const [cadre, setCadre] = useState<string>('any');
    const [homeOnly, setHomeOnly] = useState<'any' | 'home'>('any');
    const [results, setResults] = useState<NearbyPractitioner[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [locating, setLocating] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function useMyLocation() {
        setLocating(true);
        setError(null);
        try {
            const { status } = await Location.requestForegroundPermissionsAsync();
            if (status !== 'granted') { setError('Location permission was not given. Choose your town instead.'); return; }
            const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
            setPlace({ lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'your location' });
        } catch {
            setError('Could not get your location. Choose your town instead.');
        } finally {
            setLocating(false);
        }
    }

    useEffect(() => {
        if (!place) return;
        (async () => {
            setBusy(true);
            setError(null);
            const q = new URLSearchParams({ lat: String(place.lat), lng: String(place.lng), radius_km: radius });
            if (cadre !== 'any') q.set('cadre', cadre);
            if (homeOnly === 'home') q.set('home_visit', 'true');
            try {
                const r = await api<{ practitioners: NearbyPractitioner[] }>(`/practitioners/nearby?${q}`, { auth: false });
                setResults(r.practitioners);
            } catch (e) {
                setError(e instanceof ApiError ? e.message : 'Search failed.');
            } finally {
                setBusy(false);
            }
        })();
    }, [place, radius, cadre, homeOnly]);

    return (
        <Screen>
            <Heading>Where are you?</Heading>
            <Button title={locating ? 'Finding you…' : 'Use my location'} onPress={useMyLocation} busy={locating} />
            <View style={{ height: space.md }} />
            <Choice<Town>
                label="Or choose your town"
                value={(Object.keys(TOWNS) as Town[]).find(t => place?.label === TOWNS[t].label) || null}
                onChange={t => setPlace({ ...TOWNS[t] })}
                options={(Object.keys(TOWNS) as Town[]).map(t => ({ value: t, label: TOWNS[t].label }))} />

            {place ? (
                <>
                    <Choice label="Distance" value={radius} onChange={setRadius} options={[
                        { value: '5', label: '5 km' }, { value: '10', label: '10 km' }, { value: '25', label: '25 km' }, { value: '50', label: '50 km' },
                    ]} />
                    <Choice label="Type of health worker" value={cadre} onChange={setCadre} options={[
                        { value: 'any', label: 'Any' },
                        ...(cadres?.cadres || []).map(c => ({ value: c.code, label: c.name })),
                    ]} />
                    <Choice label="Visit" value={homeOnly} onChange={setHomeOnly} options={[
                        { value: 'any', label: 'Any' }, { value: 'home', label: 'Comes to my home' },
                    ]} />
                </>
            ) : null}

            {error ? <Notice tone="warning" text={error} /> : null}

            {place && results ? (
                <>
                    <Heading>{busy ? 'Searching…' : `${results.length} near ${place.label}`}</Heading>
                    {results.length === 0 && !busy ? (
                        <Empty title="No one available nearby yet" text="Try a larger distance or another type of practitioner." />
                    ) : results.map(p => (
                        <Card key={p.practitioner_id} onPress={() => router.push(`/practitioner/${p.practitioner_id}`)}
                            accessibilityLabel={`${p.full_name}, ${cadreName(p.cadre_code)}, ${p.distance_km} kilometres away`}>
                            <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
                                <PractitionerPhoto id={p.practitioner_id} name={p.full_name} hasPhoto={p.has_photo} />
                                <View style={{ flex: 1 }}>
                                    <Body style={{ fontWeight: '600' }}>{p.full_name}</Body>
                                    <Small>{cadreName(p.cadre_code)} · about {p.distance_km} km away · {money(p.consultation_fee)}</Small>
                                </View>
                            </View>
                            <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm, flexWrap: 'wrap' }}>
                                <Badge tone="success" text="Verified" />
                                {p.offers_home_visits ? <Badge tone="info" text="Home visits" /> : null}
                            </View>
                        </Card>
                    ))}
                </>
            ) : !place ? (
                <Small>Only practitioners whose licence, confidentiality pledge and equipment have been checked are shown. Locations are approximate until you book.</Small>
            ) : null}
        </Screen>
    );
}
