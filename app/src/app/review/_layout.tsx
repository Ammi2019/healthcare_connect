// The staff workspace (/review). Verifiers: the queue of health workers waiting for checks and
// the review screen. Administrators also get the dashboard, patients (open and share any file),
// users (suspend / reactivate), the audit log, district NRC codes and staff accounts.
import { Stack } from 'expo-router';
import { useColors } from '@/ui/theme';

export default function ReviewLayout() {
    const c = useColors();
    return (
        <Stack screenOptions={{
            headerStyle: { backgroundColor: c.surface }, headerTintColor: c.primary,
            headerTitleStyle: { color: c.text }, contentStyle: { backgroundColor: c.background },
        }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="practitioner/[id]" options={{ title: 'Review health worker' }} />
            <Stack.Screen name="patient/[id]" options={{ title: 'Patient file' }} />
            <Stack.Screen name="audit" options={{ title: 'Audit log' }} />
            <Stack.Screen name="districts" options={{ title: 'Districts and NRC codes' }} />
            <Stack.Screen name="staff" options={{ title: 'Staff accounts' }} />
        </Stack>
    );
}
