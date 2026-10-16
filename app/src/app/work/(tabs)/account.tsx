import { router } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { type Notification } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { Body, Button, Card, Gap, Heading, Row, Screen, Small } from '@/ui/components';

export default function WorkAccount() {
    const { me, signOut } = useAuth();
    const { data } = useApi<{ notifications: Notification[] }>('/auth/notifications');
    return (
        <Screen>
            <Heading>Your account</Heading>
            <Card>
                <Row label="Phone" value={me?.user.phone || '—'} />
                <Row label="Email" value={me?.user.email || '—'} />
            </Card>
            <Button title="Edit my public profile" kind="secondary" onPress={() => router.push('/work/profile')} />
            <Heading>Notifications</Heading>
            {data?.notifications.length === 0 ? <Small>No notifications.</Small> : null}
            {data?.notifications.slice(0, 20).map(n => (
                <Card key={n.id}>
                    <Body style={{ fontWeight: n.read_at ? '400' : '600' }}>{n.title}</Body>
                    {n.body ? <Small muted={false}>{n.body}</Small> : null}
                    <Small>{formatDateTime(n.created_at)}</Small>
                </Card>
            ))}
            <Gap size={24} />
            <Button title="Sign out" kind="danger" onPress={() => { void signOut(); }} />
        </Screen>
    );
}
