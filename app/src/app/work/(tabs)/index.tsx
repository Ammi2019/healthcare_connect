// Health worker home: where they stand (approved? bookable?), the steps still to do,
// and the next visits.
import { router } from 'expo-router';
import { View } from 'react-native';
import { type PractitionerProfile, type Readiness, type WorkerBooking } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { BookingCard } from '@/components/WorkerBookingCard';
import { Badge, Body, Button, Card, Empty, Heading, Loading, Notice, Screen, Small, Title } from '@/ui/components';
import { space } from '@/ui/theme';

// Which screen fixes each step from the API's readiness list
function stepTarget(step: string): string | null {
    if (step.includes('practising_licence') || step.includes('national_id')) return '/work/documents';
    if (step === 'sign_pledge') return '/work/pledge';
    if (step === 'add_equipment') return '/work/equipment';
    if (step === 'add_photo' || step === 'photo_review') return '/work/profile';
    if (step === 'add_email') return '/work/account';
    return null;
}

export default function WorkHome() {
    const prof = useApi<{ profile: PractitionerProfile; readiness: Readiness }>('/practitioner/profile');
    const upcoming = useApi<{ bookings: WorkerBooking[] }>('/bookings?when=upcoming');
    const reload = () => { void prof.reload(); void upcoming.reload(); };

    if (prof.error) return <Screen><Notice tone="danger" text={prof.error} /></Screen>;
    if (!prof.data) return <Loading />;
    const { profile: p, readiness: r } = prof.data;
    const requests = (upcoming.data?.bookings || []).filter(b => b.status === 'requested');
    const next = (upcoming.data?.bookings || []).filter(b => b.status === 'confirmed' || b.status === 'in_progress').slice(0, 3);

    return (
        <Screen refreshing={prof.loading} onRefresh={reload}>
            <Title>Hello, {p.full_name.split(' ')[0]}</Title>
            <Small>{p.cadre_name} · {p.regulator} {p.registration_number}</Small>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginVertical: space.md }}>
                <Badge tone={r.approved ? 'success' : 'warning'} text={r.approved ? 'Approved' : 'Not yet approved'} />
                <Badge tone={r.bookable ? 'success' : 'neutral'} text={r.bookable ? 'Patients can book you' : 'Not bookable yet'} />
            </View>

            {r.next_steps.length ? (
                <>
                    <Heading>To do before patients can book you</Heading>
                    {r.next_steps.map(s => {
                        const to = stepTarget(s.step);
                        return (
                            <Card key={s.step} onPress={to ? () => router.push(to as never) : undefined}>
                                <Badge tone={s.waiting ? 'info' : 'warning'} text={s.waiting ? 'Waiting for a verifier' : 'Your turn'} />
                                <Body style={{ marginTop: 6 }}>{s.text}</Body>
                                {to ? <Small muted={false}>Tap to do this now ›</Small> : null}
                            </Card>
                        );
                    })}
                </>
            ) : <Notice tone="success" text="All checks are complete. Patients near you can find and book you." />}

            {requests.length ? (
                <>
                    <Heading>New requests ({requests.length})</Heading>
                    {requests.map(b => <BookingCard key={b.id} b={b} />)}
                </>
            ) : null}

            <Heading>Next visits</Heading>
            {next.length ? next.map(b => <BookingCard key={b.id} b={b} />) : <Empty title="No confirmed visits yet" />}

            <Heading>Set up</Heading>
            <View style={{ gap: space.sm }}>
                <Button title="My documents" kind="secondary" onPress={() => router.push('/work/documents')} />
                <Button title="Confidentiality pledge" kind="secondary" onPress={() => router.push('/work/pledge')} />
                <Button title="My equipment" kind="secondary" onPress={() => router.push('/work/equipment')} />
                <Button title="When I work" kind="secondary" onPress={() => router.push('/work/availability')} />
                <Button title="My public profile and location" kind="secondary" onPress={() => router.push('/work/profile')} />
            </View>
        </Screen>
    );
}
