import { useState } from 'react';
import { router } from 'expo-router';
import { type Booking } from '@/lib/api';
import { BOOKING_STATUS, formatDateTime, statusTone, VISIT_TYPE } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Empty, Notice, Screen, Small } from '@/ui/components';

export default function Bookings() {
    const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
    const { data, error, loading, reload } = useApi<{ bookings: Booking[] }>(`/bookings?when=${when}`);
    return (
        <Screen refreshing={loading} onRefresh={reload}>
            <Choice value={when} onChange={setWhen} options={[{ value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }]} />
            {error ? <Notice tone="danger" text={error} /> : null}
            {data && data.bookings.length === 0 ? (
                <>
                    <Empty title={when === 'upcoming' ? 'No upcoming visits' : 'No past visits'} text="Find a practitioner and choose a time that suits you." />
                    <Button title="Find care" onPress={() => router.navigate('/')} />
                </>
            ) : null}
            {data?.bookings.map(b => (
                <Card key={b.id} onPress={() => router.push(`/booking/${b.id}`)}
                    accessibilityLabel={`${VISIT_TYPE[b.type]} with ${b.practitioner.name}, ${formatDateTime(b.starts_at)}, ${BOOKING_STATUS[b.status]}`}>
                    <Badge tone={statusTone(b.status)} text={BOOKING_STATUS[b.status]} />
                    <Body style={{ fontWeight: '600', marginTop: 6 }}>{formatDateTime(b.starts_at)}</Body>
                    <Small>{VISIT_TYPE[b.type]} with {b.practitioner.name} ({b.practitioner.cadre})</Small>
                    {b.patient.name ? <Small>For {b.patient.name}</Small> : null}
                </Card>
            ))}
        </Screen>
    );
}
