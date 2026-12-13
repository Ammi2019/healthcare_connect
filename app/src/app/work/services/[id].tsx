// The Services menu of the clinician workspace (the Clinician Services Mockup), opened from a booking
// (/work/services/<booking id>) or for a walk-in (/work/services/new?patient=<patient id>). Each service
// opens its own form; the standards it follows are listed under it. Choosing one starts the visit.
// Location is captured automatically when the device allows; it never stops the visit.
import { useMemo, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api, type RegistryPatient, type WorkerBooking, type WsCatalogue } from '@/lib/api';
import { tryPosition } from '@/lib/location';
import { formError, useApi } from '@/lib/useApi';
import { Loading, Notice, Screen, Small, Title } from '@/ui/components';
import { SearchBox } from '@/ui/staff';
import { font, radius, space, useColors } from '@/ui/theme';

export default function Services() {
    const { id, patient } = useLocalSearchParams<{ id: string; patient?: string }>();
    const walkIn = id === 'new' && !!patient;
    const c = useColors();
    const booking = useApi<{ booking: WorkerBooking }>(walkIn ? null : `/bookings/${id}`);
    const reg = useApi<{ patient: RegistryPatient }>(walkIn ? `/registry/patients/${patient}` : null);
    const cat = useApi<WsCatalogue>('/reference/workspace');
    const p = walkIn
        ? (reg.data ? { name: reg.data.patient.full_name, number: reg.data.patient.patient_number, sex: reg.data.patient.sex, age: reg.data.patient.age_years } : undefined)
        : booking.data?.booking.patient;
    const [q, setQ] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<string | null>(null);

    const groups = useMemo(() => {
        const s = q.trim().toLowerCase();
        const all = cat.data?.groups || [];
        if (!s) return all;
        return all.map(g => ({
            ...g,
            forms: g.name.toLowerCase().includes(s) ? g.forms
                : g.forms.filter(f => (f.name + ' ' + f.standards.join(' ')).toLowerCase().includes(s)),
        })).filter(g => g.forms.length);
    }, [cat.data, q]);

    async function start(formId: string) {
        setBusy(formId); setMsg(null);
        try {
            const here = await tryPosition(6000);   // never blocks: null when it cannot be had
            const body = { form_id: formId, ...(walkIn ? { patient_id: patient } : { booking_id: id }), ...(here || {}) };
            const r = await api<{ encounter_id: string }>('/encounters', { method: 'POST', body });
            router.replace(`/work/assessment/${r.encounter_id}`);
        } catch (e) { setMsg(formError(e).message); } finally { setBusy(null); }
    }

    const err = booking.error || reg.error || cat.error;
    if (err) return <Screen><Notice tone="danger" text={err} /></Screen>;
    if (!cat.data || !p) return <Loading />;

    return (
        <Screen>
            <Title>Services</Title>
            <Small>{p.name} · {p.number}{p.age !== null ? ` · ${p.age} years` : ''} · {p.sex}</Small>
            <Small>Choose the service for this visit. Each one opens its own standard form.</Small>
            <View style={{ height: space.md }} />
            {msg ? <Notice tone="danger" text={msg} /> : null}
            <SearchBox value={q} onChange={setQ} placeholder="Find a service or standard" />

            {groups.map(g => (
                <View key={g.name} style={{ marginBottom: space.lg }}>
                    <View accessibilityRole="header" style={{ backgroundColor: c.primary, paddingVertical: space.md, paddingHorizontal: space.lg, borderRadius: radius.sm }}>
                        <Text style={{ color: c.primaryText, fontWeight: '700', fontSize: font.label, letterSpacing: 0.5 }}>{g.name.toUpperCase()}</Text>
                    </View>
                    <View style={{ marginLeft: space.lg, borderLeftWidth: 2, borderLeftColor: c.primary, paddingTop: space.sm, gap: space.sm }}>
                        {g.forms.map(f => (
                            <View key={f.id} style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
                                <View style={{ width: space.lg, height: 2, backgroundColor: c.primary, marginTop: 24 }} />
                                <Pressable accessibilityRole="button" accessibilityState={{ busy: busy === f.id, disabled: !!busy }}
                                    accessibilityHint="Starts this form for the visit" disabled={!!busy} onPress={() => { void start(f.id); }}
                                    style={({ pressed }) => ({ flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, borderWidth: 1.5, borderColor: c.primary,
                                        borderRadius: radius.sm, backgroundColor: pressed ? c.primarySoft : c.surface, padding: space.md })}>
                                    <View style={{ flex: 1 }}>
                                        <Text style={{ color: c.primary, fontWeight: '600', fontSize: font.body }}>{busy === f.id ? 'Opening …' : f.name}</Text>
                                        {f.standards.length ? <Text numberOfLines={2} style={{ color: c.textMuted, fontSize: font.small, lineHeight: 18 }}>Standard: {f.standards.join(' · ')}</Text> : null}
                                    </View>
                                    <Ionicons name="chevron-forward" size={18} color={c.primary} />
                                </Pressable>
                            </View>
                        ))}
                    </View>
                </View>
            ))}
            {!groups.length ? <Notice text="No service matches that search." /> : null}
        </Screen>
    );
}
