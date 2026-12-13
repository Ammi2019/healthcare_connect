// Staff home: who you are and where you stand at a glance, today's numbers, quick actions,
// what is still to do, the next visits and the patients you saw last.
import { router } from 'expo-router';
import { Text, View } from 'react-native';
import { type StaffHome, STAFF_GROUP, type WorkerBooking } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { formatDateTime } from '@/lib/format';
import { BookingCard } from '@/components/WorkerBookingCard';
import { PractitionerPhoto } from '@/components/PractitionerPhoto';
import { councilLine, stepTarget, useMyPhoto } from '@/lib/staff';
import { Empty, Heading, Loading, Notice, Screen } from '@/ui/components';
import { ActionTile, Hero, HeroPill, ListRow, PatientAvatar, Section, StatTile, TileRow } from '@/ui/staff';
import { space, useColors } from '@/ui/theme';

const greeting = () => {
    const h = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Africa/Lusaka' }).format(new Date()));
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
};

export default function WorkHome() {
    const home = useApi<StaffHome>('/practitioner/home');
    const c = useColors();
    const upcoming = useApi<{ bookings: WorkerBooking[] }>('/bookings?when=upcoming');
    const photo = useMyPhoto(home.data?.profile.has_photo || home.data?.profile.photo_pending);
    const reload = () => { void home.reload(); void upcoming.reload(); };

    if (home.error) return <Screen><Notice tone="danger" text={home.error} /></Screen>;
    if (!home.data) return <Loading />;
    const { profile: p, readiness: r, counts: n, recent_patients: recent } = home.data;
    const next = (upcoming.data?.bookings || []).filter(b => b.status === 'confirmed' || b.status === 'in_progress').slice(0, 3);
    const todo = r.next_steps.filter(s => !s.waiting);
    const waiting = r.next_steps.filter(s => s.waiting);

    return (
        <Screen refreshing={home.loading} onRefresh={reload}>
            <Hero>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
                    <PractitionerPhoto name={p.full_name} uri={photo} size={64} />
                    <View style={{ flex: 1 }}>
                        <Text style={[{ color: c.textMuted }, { fontSize: 14 }]}>{greeting()},</Text>
                        <Text accessibilityRole="header" style={[{ color: c.text }, { fontSize: 22, fontWeight: '700' }]} numberOfLines={1}>{p.full_name}</Text>
                        <Text style={[{ color: c.textMuted }, { fontSize: 13 }]} numberOfLines={1}>{p.cadre_name}{councilLine(p.regulator, p.registration_number)}</Text>
                    </View>
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.md }}>
                    <HeroPill icon={r.approved ? 'shield-checkmark' : 'time'} tone={r.approved ? 'success' : 'warning'} text={r.approved ? 'Approved' : 'Not yet approved'} />
                    <HeroPill icon="briefcase" tone="muted" text={STAFF_GROUP[p.staff_group] || 'Clinical'} />
                    {p.staff_group === 'clinical' ? <HeroPill icon={r.bookable ? 'calendar' : 'calendar-outline'} tone={r.bookable ? 'primary' : 'muted'} text={r.bookable ? 'Patients can book you' : 'Not bookable yet'} /> : null}
                </View>
            </Hero>

            {todo.length ? <Notice tone="warning" text={`${todo.length} thing${todo.length === 1 ? '' : 's'} to do before you can see patients. See "To do" below.`} /> : null}

            <TileRow>
                <StatTile icon="today" value={n.today} label="Visits today" onPress={() => router.push('/work/bookings')} />
                <StatTile icon="mail-unread" value={n.waiting_confirmation} label="Waiting for you to confirm" tone={n.waiting_confirmation ? 'warning' : 'primary'} onPress={() => router.push('/work/bookings')} />
                <StatTile icon="people" value={n.my_patients} label="My patients" onPress={() => router.push('/work/patients')} />
                <StatTile icon="document-text" value={n.drafts} label="Records to finish" tone={n.drafts ? 'warning' : 'success'} />
            </TileRow>

            <Heading>Quick actions</Heading>
            <TileRow>
                <ActionTile icon="search" title="Find a patient" onPress={() => router.push('/work/patients')} />
                <ActionTile icon="person-add" title="Register a patient" onPress={() => router.push('/work/register')} />
                <ActionTile icon="navigate" title="Requests near me" onPress={() => router.push('/work/nearby')} />
                {p.can_dispense
                    ? <ActionTile icon="medkit" title="Dispense a prescription" onPress={() => router.push('/work/pharmacy')} />
                    : <ActionTile icon="calendar" title="My bookings" onPress={() => router.push('/work/bookings')} />}
            </TileRow>

            {r.next_steps.length ? (
                <Section title="To do">
                    {[...todo, ...waiting].map((s, i, all) => {
                        const to = stepTarget(s.step);
                        return <ListRow key={s.step} icon={s.waiting ? 'hourglass' : 'alert-circle'} tone={s.waiting ? 'muted' : 'warning'}
                            title={s.waiting ? 'Waiting for a verifier' : 'Your turn'} subtitle={s.text}
                            onPress={to ? () => router.push(to as never) : undefined} last={i === all.length - 1} />;
                    })}
                </Section>
            ) : null}

            <Heading>Next visits</Heading>
            {next.length ? next.map(b => <BookingCard key={b.id} b={b} />) : <Empty title="No confirmed visits yet" text="Confirmed bookings and requests you take appear here." />}

            {recent.length ? (
                <Section title="Patients you saw last">
                    {recent.map((pt, i) => (
                        <ListRow key={pt.id} icon="person" title={pt.full_name}
                            subtitle={`${pt.patient_number} · ${pt.age_years ?? '?'} yrs · seen ${formatDateTime(pt.last_seen_at)}`}
                            right={<PatientAvatar name={pt.full_name} sex={pt.sex} size={30} />}
                            onPress={() => router.push(`/work/registry/${pt.id}` as never)} last={i === recent.length - 1} />
                    ))}
                </Section>
            ) : null}
        </Screen>
    );
}
