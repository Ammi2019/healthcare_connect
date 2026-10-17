// Administrators: the append-only audit log, newest first, filtered by kind of action.
import { useState } from 'react';
import { formatDateTime } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { Body, Card, Choice, Notice, Screen, Small } from '@/ui/components';

type Entry = { id: number; action: string; object_type: string | null; object_id: string | null; details: Record<string, unknown> | null;
               ip: string | null; created_at: string; actor_role: string | null; actor_name: string | null };
const KINDS = [
    { value: '', label: 'Everything' }, { value: 'file.', label: 'Patient files' }, { value: 'share.', label: 'Shares' },
    { value: 'credential.', label: 'Documents' }, { value: 'practitioner.', label: 'Profiles' }, { value: 'admin.', label: 'Admin actions' },
    { value: 'login', label: 'Sign-ins' }, { value: 'consent.', label: 'Consent' }, { value: 'encounter.', label: 'Assessments' }, { value: 'booking.', label: 'Bookings' },
];
const ACTION: Record<string, string> = {
    'file.view': 'Opened a patient file', 'file.export': 'Downloaded a patient file', 'share.create': 'Created a share link', 'share.revoke': 'Revoked a share link',
    'credential.upload': 'Uploaded a document', 'credential.review': 'Decided on a document', 'credential.scan': 'Scanned a document',
    'credential.council_check': 'Council check', 'credential.file_view': 'Opened a document', 'practitioner.review': 'Decided on a profile',
    'admin.set_status': 'Changed account status', 'admin.create_staff': 'Created a staff account', 'admin.district_code': 'Entered a district code',
    'admin.patient_search': 'Searched patients', login: 'Signed in', 'login.failed': 'Failed sign-in', 'share.view': 'Share link opened',
    'file.update': 'Updated a health summary', 'consent.request': 'Asked to open a file', 'consent.grant': 'Allowed access to a file',
    'consent.decline': 'Declined access to a file', 'consent.withdraw': 'Withdrew access to a file', 'equipment.review': 'Decided on equipment',
    'equipment.submit': 'Submitted equipment', 'pledge.sign': 'Signed the pledge', 'account.register': 'Created an account',
    'account.password_change': 'Changed password', 'verification.view_practitioner': 'Opened a health worker\'s review',
    'booking.create': 'Booked a visit', 'booking.confirm': 'Confirmed a visit', 'booking.cancel': 'Cancelled a visit',
    'booking.checkin': 'Checked in', 'booking.checkout': 'Checked out', 'booking.no_show': 'Recorded a missed visit', 'encounter.start': 'Started a record card', 'encounter.sign': 'Signed a record card', 'encounter.amend': 'Corrected a record',
};

export default function AuditLog() {
    const [kind, setKind] = useState('');
    const { data, error, loading, reload } = useApi<{ entries: Entry[] }>(`/admin/audit${kind ? `?action=${encodeURIComponent(kind)}` : ''}`);
    return (
        <Screen refreshing={loading} onRefresh={reload}>
            <Small>The audit log cannot be edited or deleted by anyone, including administrators. Latest 300 entries.</Small>
            <Choice label="Show" value={kind} onChange={setKind} options={KINDS} />
            {error ? <Notice tone="danger" text={error} /> : null}
            {data?.entries.length === 0 ? <Small>Nothing recorded.</Small> : null}
            {data?.entries.map(e => {
                const details = e.details ? Object.entries(e.details).filter(([, v]) => v !== null && v !== undefined && typeof v !== 'object').map(([k, v]) => `${k}: ${v}`).join(' · ') : '';
                return (
                    <Card key={e.id}>
                        <Body style={{ fontWeight: '600' }}>{ACTION[e.action] || e.action}</Body>
                        <Small>{formatDateTime(e.created_at)} · {e.actor_name || 'System'}{e.actor_role ? ` (${e.actor_role})` : ''}</Small>
                        {details ? <Small muted={false}>{details}</Small> : null}
                        {e.object_type ? <Small>{e.object_type} {e.object_id}</Small> : null}
                    </Card>
                );
            })}
        </Screen>
    );
}
