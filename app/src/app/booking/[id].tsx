import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Linking, View } from 'react-native';
import { api, type Booking } from '@/lib/api';
import { BOOKING_STATUS, formatDateTime, formatTime, money, statusTone, VISIT_TYPE } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Field, Heading, Loading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { PractitionerPhoto } from '@/components/PractitionerPhoto';
import { space } from '@/ui/theme';

const NEXT: Record<Booking['status'], string> = {
    requested: 'The practitioner will confirm or decline your request. You will get a notification.',
    confirmed: 'Confirmed. You can now see the practitioner\'s phone number. If they need your file, they will ask you first.',
    in_progress: 'Your visit is in progress.',
    completed: 'Visit completed. The signed record will appear in My file.',
    cancelled: 'This booking was cancelled.',
    no_show: 'This visit was recorded as missed.',
};

export default function BookingScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const { data, error, reload } = useApi<{ booking: Booking }>(`/bookings/${id}`);
    const [cancelling, setCancelling] = useState(false);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [formErr, setFormErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);

    async function cancel() {
        setBusy(true); setFormErr(null);
        try {
            await api(`/bookings/${id}/cancel`, { method: 'POST', body: { reason: reason.trim() } });
            setCancelling(false);
            await reload();
        } catch (e) { setFormErr(formError(e)); } finally { setBusy(false); }
    }

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const b = data.booking;
    const canCancel = b.status === 'requested' || b.status === 'confirmed';

    return (
        <Screen onRefresh={reload}>
            <Badge tone={statusTone(b.status)} text={BOOKING_STATUS[b.status]} />
            <Title>{formatDateTime(b.starts_at)}–{formatTime(b.ends_at)}</Title>
            <Notice tone={b.status === 'cancelled' || b.status === 'no_show' ? 'neutral' : 'info'} text={NEXT[b.status]} />
            <Card>
                <Row label="Visit" value={VISIT_TYPE[b.type]} />
                <View style={{ flexDirection: 'row', gap: space.md, alignItems: 'center', marginBottom: space.sm }}>
                    <PractitionerPhoto id={b.practitioner.id} name={b.practitioner.name} hasPhoto={b.practitioner.has_photo} size={64} />
                    <View style={{ flex: 1 }}>
                        <Body style={{ fontWeight: '600' }}>{b.practitioner.name}</Body>
                        <Small>{b.practitioner.cadre}{b.type === 'home' ? ' · this is who will come to your home' : ''}</Small>
                    </View>
                </View>
                <Row label="For" value={`${b.patient.name} (${b.patient.number})`} />
                <Row label="Fee" value={money(b.fee)} />
                {b.reason ? <Row label="Reason" value={b.reason} /> : null}
                {b.visit?.landmarks ? <Row label="Landmarks" value={b.visit.landmarks} /> : null}
                {b.practitioner.practice_address ? <Row label="Clinic address" value={b.practitioner.practice_address} /> : null}
                {b.cancel_reason ? <Row label="Cancelled because" value={b.cancel_reason} /> : null}
            </Card>
            {b.practitioner.phone ? (
                <Button title={`Call ${b.practitioner.phone}`} kind="secondary" onPress={() => Linking.openURL(`tel:${b.practitioner.phone}`)} />
            ) : null}

            {canCancel ? (
                <>
                    <Heading>Can't make it?</Heading>
                    {!cancelling ? <Button title="Cancel this booking" kind="secondary" onPress={() => setCancelling(true)} /> : (
                        <Card>
                            <Field label="Reason" value={reason} onChangeText={setReason} placeholder="I am travelling" error={formErr?.fields.reason} />
                            {formErr && !formErr.fields.reason ? <Notice tone="danger" text={formErr.message} /> : null}
                            <View style={{ flexDirection: 'row', gap: space.sm }}>
                                <Button title="Cancel booking" kind="danger" onPress={cancel} busy={busy} style={{ flex: 1 }} />
                                <Button title="Keep it" kind="secondary" onPress={() => setCancelling(false)} style={{ flex: 1 }} />
                            </View>
                        </Card>
                    )}
                    <Small>The time becomes free for others straight away, and the practitioner is told.</Small>
                </>
            ) : null}
        </Screen>
    );
}
