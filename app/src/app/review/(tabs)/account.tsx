import { useAuth } from '@/lib/auth';
import { Button, Card, Gap, Heading, Row, Screen, Small } from '@/ui/components';

export default function ReviewAccount() {
    const { user, signOut } = useAuth();
    return (
        <Screen>
            <Heading>Your account</Heading>
            <Card>
                <Row label="Role" value={user?.role === 'admin' ? 'Administrator' : 'Verifier'} />
                <Row label="Email" value={user?.email || '—'} />
                <Row label="Phone" value={user?.phone || '—'} />
            </Card>
            <Small>Everything you open, check or decide is written to the audit log.</Small>
            <Gap size={24} />
            <Button title="Sign out" kind="danger" onPress={() => { void signOut(); }} />
        </Screen>
    );
}
