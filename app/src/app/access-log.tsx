import { type AccessLogEntry } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { Body, Card, Empty, Notice, Screen, Small } from '@/ui/components';

const ACTIONS: Record<string, string> = {
    'file.view': 'opened your file', 'file.update': 'updated your health summary', 'file.export': 'downloaded your file',
    'encounter.start': 'started a visit record', 'encounter.sign': 'signed a visit record', 'encounter.amend': 'corrected a visit record',
    'consent.request': 'asked to open your file', 'consent.grant': 'gave access to your file', 'consent.decline': 'declined a request',
    'consent.withdraw': 'withdrew access', 'share.create': 'created a share link', 'share.view': 'opened a shared copy', 'share.revoke': 'revoked a share link',
};

export default function AccessLog() {
    const { data, error, loading, reload } = useApi<{ entries: AccessLogEntry[] }>('/my-file/access-log');
    return (
        <Screen refreshing={loading} onRefresh={reload}>
            <Notice text="Every time anyone opens, changes, downloads or shares your file, it is recorded here. These records cannot be changed or deleted." />
            {error ? <Notice tone="danger" text={error} /> : null}
            {data && data.entries.length === 0 ? <Empty title="Nothing yet" /> : null}
            {data?.entries.map((e, i) => (
                <Card key={i}>
                    <Body><Body style={{ fontWeight: '600' }}>{e.by_name}</Body> {ACTIONS[e.action] || e.action}</Body>
                    <Small>{formatDateTime(e.created_at)}{e.details?.recipient ? ` · shared with ${e.details.recipient}` : ''}</Small>
                </Card>
            ))}
        </Screen>
    );
}
