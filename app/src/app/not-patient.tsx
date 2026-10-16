// Practitioners, verifiers and administrators: their screens come in the next stage.
import { useAuth } from '@/lib/auth';
import { Body, Button, Gap, Screen, Title } from '@/ui/components';

export default function NotPatient() {
    const { user, signOut } = useAuth();
    return (
        <Screen>
            <Title>Coming soon</Title>
            <Body>You are signed in as a {user?.role}. The {user?.role} screens are being built next. For now this app covers patients.</Body>
            <Gap size={24} />
            <Button title="Sign out" kind="secondary" onPress={() => { void signOut(); }} />
        </Screen>
    );
}
