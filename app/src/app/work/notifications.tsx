// Staff notifications: new bookings, requests near you, prescriptions, review decisions.
// Opening the list marks everything as read; tapping one opens the screen it is about.
import { useEffect } from 'react';
import { router } from 'expo-router';
import { api, type Notification } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { Badge, Body, Card, Empty, Notice, Screen, Small } from '@/ui/components';

// The API's link -> the staff screen for it
function target(link: string | null): string | null {
    if (!link) return null;
    if (link.startsWith('/practitioner/bookings/')) return link.replace('/practitioner/bookings/', '/work/booking/');
    if (link.startsWith('/work/nearby')) return '/work/nearby';
    if (link.startsWith('/work/')) return link;
    return null;
}

export default function StaffNotifications() {
    const { refresh } = useAuth();
    const { data, error, loading, reload } = useApi<{ notifications: Notification[] }>('/auth/notifications');
    useEffect(() => {
        if (!data) return;
        const unread = data.notifications.filter(n => !n.read_at);
        if (!unread.length) return;
        Promise.all(unread.map(n => api(`/auth/notifications/${n.id}/read`, { method: 'POST' }))).then(() => refresh()).catch(() => {});
    }, [data, refresh]);
    return (
        <Screen refreshing={loading} onRefresh={reload}>
            {error ? <Notice tone="danger" text={error} /> : null}
            {data && data.notifications.length === 0 ? <Empty title="No notifications" text="Bookings, requests near you and review decisions appear here." /> : null}
            {data?.notifications.map(n => {
                const to = target(n.link);
                return (
                    <Card key={n.id} onPress={to ? () => router.push(to as never) : undefined}>
                        {!n.read_at ? <Badge tone="info" text="New" /> : null}
                        <Body style={{ fontWeight: '600', marginTop: 4 }}>{n.title}</Body>
                        {n.body ? <Body muted>{n.body}</Body> : null}
                        <Small>{formatDateTime(n.created_at)}</Small>
                    </Card>
                );
            })}
        </Screen>
    );
}
