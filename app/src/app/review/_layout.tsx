// The review area (/review) for verifiers and administrators: the queue of health workers
// waiting for checks, and the screen where their documents are opened, scanned, checked with
// the council and approved or returned.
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
        </Stack>
    );
}
