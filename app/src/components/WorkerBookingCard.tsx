// One booking as a health worker sees it in a list.
import { router } from 'expo-router';
import { type WorkerBooking } from '@/lib/api';
import { BOOKING_STATUS, formatDateTime, statusTone, VISIT_TYPE } from '@/lib/format';
import { Badge, Body, Card, Small } from '@/ui/components';

export function BookingCard({ b }: { b: WorkerBooking }) {
    return (
        <Card onPress={() => router.push(`/work/booking/${b.id}`)}
            accessibilityLabel={`${VISIT_TYPE[b.type]} with ${b.patient.name}, ${formatDateTime(b.starts_at)}, ${BOOKING_STATUS[b.status]}`}>
            <Badge tone={statusTone(b.status)} text={b.status === 'requested' ? 'New request' : BOOKING_STATUS[b.status]} />
            <Body style={{ fontWeight: '600', marginTop: 6 }}>{formatDateTime(b.starts_at)}</Body>
            <Small>{VISIT_TYPE[b.type]} · {b.patient.name} ({b.patient.number}){b.patient.age !== null ? `, ${b.patient.age} y` : ''}{b.visit?.distance_km ? ` · ${b.visit.distance_km} km away` : ''}</Small>
            {b.reason ? <Small muted={false}>“{b.reason}”</Small> : null}
        </Card>
    );
}
