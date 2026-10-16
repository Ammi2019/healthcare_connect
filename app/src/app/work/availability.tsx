// When I work: weekly hours that become bookable time slots for patients.
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { api, type WeeklySlot } from '@/lib/api';
import { formError, useApi } from '@/lib/useApi';
import { Button, Card, Choice, Field, Heading, Notice, Screen, Small } from '@/ui/components';
import { radius, space, useColors } from '@/ui/theme';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
type Day = { on: boolean; start: string; end: string };

export default function Availability() {
    const c = useColors();
    const { data } = useApi<{ slots: WeeklySlot[] }>('/practitioner/availability');
    const [days, setDays] = useState<Day[]>(DAYS.map(() => ({ on: false, start: '08:00', end: '12:00' })));
    const [minutes, setMinutes] = useState<'15' | '30' | '45' | '60'>('30');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

    // Start from the saved hours (one period per day in this simple editor)
    useEffect(() => {
        if (!data) return;
        setDays(DAYS.map((_, i) => {
            const s = data.slots.find(x => x.weekday === i);
            return s ? { on: true, start: s.start_time, end: s.end_time } : { on: false, start: '08:00', end: '12:00' };
        }));
        if (data.slots[0]) setMinutes(String(data.slots[0].slot_minutes) as typeof minutes);
    }, [data]);

    const update = (i: number, patch: Partial<Day>) => setDays(d => d.map((x, j) => (j === i ? { ...x, ...patch } : x)));

    async function save() {
        setBusy(true); setMsg(null);
        try {
            const slots = days.flatMap((d, i) => (d.on ? [{ weekday: i, start_time: d.start, end_time: d.end, slot_minutes: Number(minutes) }] : []));
            await api('/practitioner/availability', { method: 'PUT', body: { slots } });
            setMsg({ tone: 'success', text: 'Saved. Patients now see these times.' });
        } catch (e) { setMsg({ tone: 'danger', text: formError(e).message }); } finally { setBusy(false); }
    }

    return (
        <Screen>
            <Notice text="Times are in Zambian time, using the 24-hour clock (for example 08:00 to 12:00)." />
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            <Choice label="Length of each visit" value={minutes} onChange={setMinutes} options={[
                { value: '15', label: '15 min' }, { value: '30', label: '30 min' }, { value: '45', label: '45 min' }, { value: '60', label: '1 hour' },
            ]} />
            <Heading>Days</Heading>
            {days.map((d, i) => (
                <Card key={i}>
                    <Pressable accessibilityRole="switch" accessibilityState={{ checked: d.on }} onPress={() => update(i, { on: !d.on })}
                        style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 40 }}>
                        <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>{DAYS[i]}</Text>
                        <View style={{ paddingHorizontal: space.md, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: d.on ? c.primary : c.surfaceMuted }}>
                            <Text style={{ color: d.on ? c.primaryText : c.textMuted, fontWeight: '600' }}>{d.on ? 'Working' : 'Off'}</Text>
                        </View>
                    </Pressable>
                    {d.on ? (
                        <View style={{ flexDirection: 'row', gap: space.md, marginTop: space.sm }}>
                            <View style={{ flex: 1 }}><Field label="From" value={d.start} onChangeText={v => update(i, { start: v })} placeholder="08:00" /></View>
                            <View style={{ flex: 1 }}><Field label="To" value={d.end} onChangeText={v => update(i, { end: v })} placeholder="12:00" /></View>
                        </View>
                    ) : null}
                </Card>
            ))}
            <Button title="Save my hours" onPress={save} busy={busy} />
            <Small>Patients can only book times that are free and in the future.</Small>
        </Screen>
    );
}
