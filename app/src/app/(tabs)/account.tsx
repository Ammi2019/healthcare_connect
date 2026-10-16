import { router } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { formatDate, placeText } from '@/lib/format';
import { Button, Card, Gap, Heading, Row, Screen, Small } from '@/ui/components';

export default function Account() {
    const { me, signOut } = useAuth();
    const p = me?.patient;
    const unread = me?.unread_notifications || 0;
    return (
        <Screen>
            <Heading>Your details</Heading>
            <Card>
                <Row label="Patient number" value={p?.patient_number || '—'} />
                <Row label="Name" value={p?.full_name || '—'} />
                <Row label="Phone" value={me?.user.phone || '—'} />
                <Row label="Email" value={me?.user.email || '—'} />
                <Row label="Date of birth" value={p?.date_of_birth ? formatDate(p.date_of_birth) : '—'} />
                <Row label="Lives in" value={p ? placeText(p) : '—'} />
            </Card>
            <Button title={unread ? `Notifications (${unread} new)` : 'Notifications'} kind="secondary" onPress={() => router.push('/notifications')} />
            <Gap size={24} />
            <Button title="Sign out" kind="danger" onPress={() => { void signOut(); }} />
            <Gap />
            <Small>Healthcare Connect · your file is yours: practitioners must ask before they open it.</Small>
        </Screen>
    );
}
