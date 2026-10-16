// Verifiers and administrators: their screens come in a later stage.
import { useAuth } from '@/lib/auth';
import { Body, Button, Gap, Screen, Title } from '@/ui/components';

export default function NotPatient() {
    const { user, signOut } = useAuth();
    return (
        <Screen>
            <Title>Coming soon</Title>
            <Body>You are signed in as a {user?.role}. The {user?.role} screens are coming in a later stage. For now this app covers patients and health workers.</Body>
            <Gap size={24} />
            <Button title="Sign out" kind="secondary" onPress={() => { void signOut(); }} />
        </Screen>
    );
}
