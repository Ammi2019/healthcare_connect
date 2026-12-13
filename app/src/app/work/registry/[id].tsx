// One patient from the registry: who they are, and what you can do.
//   Start a visit  — choose the service; this makes them your patient and opens their file
//   Open the file  — once you are caring for them (a booked session, or you have seen them)
// Identity details only until you can open the file.
import { router, useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { type RegistryPatient } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { formatDate, formatDateTime, VISIT_TYPE, BOOKING_STATUS } from '@/lib/format';
import { Badge, Button, Gap, Loading, Notice, Screen, Small } from '@/ui/components';
import { Hero, ListRow, PatientAvatar, Section } from '@/ui/staff';
import { space, useColors } from '@/ui/theme';

type Open = { id: string; type: string; status: string; starts_at: string };

export default function RegistryPatientScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const c = useColors();
    const { data, error, reload, loading } = useApi<{ patient: RegistryPatient; open_bookings: Open[] }>(`/registry/patients/${id}`);
    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const p = data.patient;
    const sex = p.sex === 'female' ? 'Female' : p.sex === 'male' ? 'Male' : p.sex;
    const startable = data.open_bookings.filter(b => b.status === 'confirmed' || b.status === 'in_progress');

    return (
        <Screen refreshing={loading} onRefresh={reload}>
            <Hero crumb="Home › Patients › Patient">
                <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center' }}>
                    <PatientAvatar name={p.full_name} sex={p.sex} size={60} />
                    <View style={{ flex: 1 }}>
                        <Text accessibilityRole="header" style={[{ color: c.text }, { fontSize: 21, fontWeight: '700' }]}>{p.full_name}</Text>
                        <Text style={[{ color: c.textMuted }, { fontSize: 14 }]}>{p.patient_number}</Text>
                        <Text style={[{ color: c.textMuted }, { fontSize: 14 }]}>{sex} · {p.age_years ?? '?'} years{p.date_of_birth ? ` (born ${formatDate(p.date_of_birth)})` : ''}</Text>
                    </View>
                </View>
            </Hero>

            <View style={{ flexDirection: 'row', gap: space.xs, flexWrap: 'wrap', marginBottom: space.md }}>
                {p.my_patient ? <Badge tone="success" text={`My patient · ${p.visits} visit${p.visits === 1 ? '' : 's'}`} /> : <Badge text="You have not seen this patient yet" />}
                {p.can_open ? <Badge tone="info" text="You can open the file" /> : null}
            </View>

            <Section title="Identity">
                <ListRow icon="location" tone="muted" title={[p.town, p.district].filter(Boolean).join(', ') || 'Place not recorded'} subtitle="Town and district" />
                <ListRow icon="call" tone="muted" title={p.phone || 'No phone'} subtitle={p.can_open ? 'Phone' : 'Phone (partly hidden until you see the patient)'} />
                <ListRow icon="card" tone="muted" title={p.nrc || (p.has_nrc ? 'NRC on record' : 'No NRC recorded')} subtitle="NRC" last={!p.can_open} />
                {p.can_open ? <ListRow icon="people" tone="muted" title={p.next_of_kin_name || 'Not recorded'} subtitle={`Next of kin${p.next_of_kin_phone ? ' · ' + p.next_of_kin_phone : ''}`} last /> : null}
            </Section>

            {data.open_bookings.length ? (
                <Section title="Your bookings with this patient">
                    {data.open_bookings.map((b, i) => (
                        <ListRow key={b.id} icon="calendar" title={`${VISIT_TYPE[b.type] || b.type} · ${formatDateTime(b.starts_at)}`}
                            subtitle={BOOKING_STATUS[b.status] || b.status} onPress={() => router.push(`/work/booking/${b.id}` as never)}
                            last={i === data.open_bookings.length - 1} />
                    ))}
                </Section>
            ) : null}

            <Button title={startable.length ? 'Start the booked visit' : 'Start a visit'}
                onPress={() => router.push((startable.length ? `/work/services/${startable[0]!.id}` : `/work/services/new?patient=${p.id}`) as never)} />
            <Small>{p.my_patient ? 'Opens the assessment form for a new visit.' : 'Starting a visit makes this patient yours and opens their file. It is recorded and the patient can see it.'}</Small>
            <Gap />
            {p.can_open ? <Button title="Open the patient file" kind="secondary" onPress={() => router.push(`/work/patient/${p.id}` as never)} /> : null}
        </Screen>
    );
}
