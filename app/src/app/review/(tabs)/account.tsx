// Administrators: "More" (audit log, district NRC codes, staff accounts, sign out).
// Verifiers: their account and sign out.
import { router, type Href } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { Body, Button, Card, Gap, Heading, Row, Screen, Small } from '@/ui/components';

const Link = ({ title, text, href }: { title: string; text: string; href: Href }) => (
    <Card onPress={() => router.push(href)} accessibilityLabel={title}>
        <Body style={{ fontWeight: '600' }}>{title} ›</Body>
        <Small>{text}</Small>
    </Card>
);

export default function ReviewAccount() {
    const { user, signOut } = useAuth();
    const admin = user?.role === 'admin';
    return (
        <Screen>
            {admin ? (
                <>
                    <Heading>Administration</Heading>
                    <Link title="Audit log" text="Every sign-in-protected action: file views, exports, shares, reviews, status changes." href="/review/audit" />
                    <Link title="Districts and NRC codes" text="Enter the NRC district codes that end patient numbers (e.g. -64 Chingola)." href="/review/districts" />
                    <Link title="Staff accounts" text="Create verifier and administrator accounts." href="/review/staff" />
                </>
            ) : null}
            <Heading>Your account</Heading>
            <Card>
                <Row label="Role" value={admin ? 'Administrator' : 'Verifier'} />
                <Row label="Email" value={user?.email || '—'} />
                <Row label="Phone" value={user?.phone || '—'} />
            </Card>
            <Small>Everything you open, check or decide is written to the audit log.</Small>
            <Gap size={24} />
            <Button title="Sign out" kind="danger" onPress={() => { void signOut(); }} />
        </Screen>
    );
}
