// Requests near me: patients who asked for "any health worker near me". Shows how far each one is;
// the patient's name and exact pin are shared only with the staff member who takes the request.
// Opening this screen sends your position, so you are told about new requests around you for the
// next 12 hours (as well as around your practice base).
import { useCallback, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { Switch, Text, View } from 'react-native';
import { api, type NearbyRequest, STAFF_GROUP } from '@/lib/api';
import { currentPosition, LocationError } from '@/lib/location';
import { formError } from '@/lib/useApi';
import { formatDateTime, VISIT_TYPE } from '@/lib/format';
import { Badge, Button, Card, Empty, Loading, Notice, Screen, Small } from '@/ui/components';
import { font, space, useColors } from '@/ui/theme';

type Reply = { located: boolean; radius_km: number; requests: NearbyRequest[] };

export default function Nearby() {
    const c = useColors();
    const [data, setData] = useState<Reply | null>(null);
    const [useGps, setUseGps] = useState(true);
    const [busy, setBusy] = useState(false);
    const [taking, setTaking] = useState<string | null>(null);
    const [msg, setMsg] = useState<{ tone: 'danger' | 'warning' | 'success'; text: string } | null>(null);

    const load = useCallback(async () => {
        setBusy(true); setMsg(null);
        let q = '';
        if (useGps) {
            try { const p = await currentPosition(); q = `?latitude=${p.latitude}&longitude=${p.longitude}`; }
            catch (e) { setMsg({ tone: 'warning', text: (e instanceof LocationError ? e.message : 'Your location could not be found.') + ' Showing requests near your practice base instead.' }); }
        }
        try { setData(await api<Reply>(`/bookings/nearby${q}`)); }
        catch (e) { setMsg({ tone: 'danger', text: formError(e).message }); }
        finally { setBusy(false); }
    }, [useGps]);

    // Loads on opening the tab, and again each time you come back to it
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    async function take(r: NearbyRequest) {
        setTaking(r.id); setMsg(null);
        try {
            const res = await api<{ booking: { id: string }; message: string }>(`/bookings/${r.id}/take`, { method: 'POST' });
            router.push(`/work/booking/${res.booking.id}` as never);
        } catch (e) { setMsg({ tone: 'danger', text: formError(e).message }); await load(); }
        finally { setTaking(null); }
    }

    return (
        <Screen refreshing={busy} onRefresh={() => { void load(); }}>
            <Card>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: c.text, fontSize: font.body, fontWeight: '600' }}>Use where I am now</Text>
                        <Small>Off: only requests near your practice base. Change the distance in Me › My details.</Small>
                    </View>
                    <Switch value={useGps} onValueChange={setUseGps} accessibilityLabel="Use where I am now" />
                </View>
            </Card>
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            {!data && busy ? <Loading /> : null}
            {data && !data.located ? <Notice tone="warning" text="Set your practice location in Me › My details, or allow location, to see requests near you." /> : null}
            {data?.located ? <Small>Within {data.radius_km} km of you</Small> : null}
            {data?.located && data.requests.length === 0 ? <Empty title="No open requests near you" text="When a patient near you asks for a visit, you get a notification." /> : null}
            {data?.requests.map(r => (
                <Card key={r.id}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space.xs }}>
                        <Badge tone="info" text={`${r.distance_km} km away`} />
                        <Small>{VISIT_TYPE[r.type] || r.type}{r.staff_group ? ` · ${STAFF_GROUP[r.staff_group]}` : ''}</Small>
                    </View>
                    <Text style={{ color: c.text, fontSize: font.body, fontWeight: '600' }}>{r.reason || 'Visit requested'}</Text>
                    <Small>{r.patient.sex === 'female' ? 'Woman' : r.patient.sex === 'male' ? 'Man' : 'Patient'}{r.patient.age !== null ? `, ${r.patient.age} years` : ''} · wants {formatDateTime(r.starts_at)}</Small>
                    {r.landmarks ? <Small>Near: {r.landmarks}</Small> : null}
                    <View style={{ height: space.sm }} />
                    <Button title="Take this request" busy={taking === r.id} disabled={!!taking} onPress={() => { void take(r); }} />
                </Card>
            ))}
        </Screen>
    );
}
