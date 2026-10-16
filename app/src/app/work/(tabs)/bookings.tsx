import { useState } from 'react';
import { type WorkerBooking } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { Choice, Empty, Notice, Screen } from '@/ui/components';
import { BookingCard } from '@/components/WorkerBookingCard';

export default function WorkBookings() {
    const [when, setWhen] = useState<'upcoming' | 'past'>('upcoming');
    const { data, error, loading, reload } = useApi<{ bookings: WorkerBooking[] }>(`/bookings?when=${when}`);
    return (
        <Screen refreshing={loading} onRefresh={reload}>
            <Choice value={when} onChange={setWhen} options={[{ value: 'upcoming', label: 'Upcoming' }, { value: 'past', label: 'Past' }]} />
            {error ? <Notice tone="danger" text={error} /> : null}
            {data && data.bookings.length === 0 ? <Empty title={when === 'upcoming' ? 'No upcoming visits' : 'No past visits'} /> : null}
            {data?.bookings.map(b => <BookingCard key={b.id} b={b} />)}
        </Screen>
    );
}
