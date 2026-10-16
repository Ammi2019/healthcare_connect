import { useEffect } from 'react';
import { router } from 'expo-router';
import { api, type Notification } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDateTime } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { Badge, Body, Card, Empty, Notice, Screen, Small } from '@/ui/components';

// Turn the API's link into an app screen, where there is one for patients
function target(link: string | null): string | null {
    if (!link) return null;
    if (link.startsWith('/bookings/')) return link.replace('/bookings/', '/booking/');
    if (link.startsWith('/my-file/access-log')) return '/access-log';
    if (link.startsWith('/my-file/shares')) return '/shares';
    if (link.startsWith('/my-file')) return '/file';
    return null;
}

export default function Notifications() {
    const { refresh } = useAuth();
    const { data, error, loading, reload } = useApi<{ notifications: Notification[] }>('/auth/notifications');

    // Opening the list marks everything as read
    useEffect(() => {
        if (!data) return;
        const unread = data.notifications.filter(n => !n.read_at);
        if (!unread.length) return;
        Promise.all(unread.map(n => api(`/auth/notifications/${n.id}/read`, { method: 'POST' }))).then(() => refresh()).catch(() => {});
    }, [data, refresh]);

    return (
        <Screen refreshing={loading} onRefresh={reload}>
            {error ? <Notice tone="danger" text={error} /> : null}
            {data && data.notifications.length === 0 ? <Empty title="No notifications" /> : null}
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
