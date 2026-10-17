// The health worker's area (/work): tabs plus the screens opened from them.
import { Stack } from 'expo-router';
import { useColors } from '@/ui/theme';

export default function WorkLayout() {
    const c = useColors();
    return (
        <Stack screenOptions={{
            headerStyle: { backgroundColor: c.surface }, headerTintColor: c.primary,
            headerTitleStyle: { color: c.text }, contentStyle: { backgroundColor: c.background },
        }}>
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
            <Stack.Screen name="booking/[id]" options={{ title: 'Booking' }} />
            <Stack.Screen name="patient/[id]" options={{ title: 'Patient file' }} />
            <Stack.Screen name="assessment/[id]" options={{ title: 'Patient record card' }} />
            <Stack.Screen name="documents" options={{ title: 'My documents' }} />
            <Stack.Screen name="pledge" options={{ title: 'Confidentiality pledge' }} />
            <Stack.Screen name="equipment" options={{ title: 'My equipment' }} />
            <Stack.Screen name="availability" options={{ title: 'When I work' }} />
            <Stack.Screen name="profile" options={{ title: 'My public profile' }} />
        </Stack>
    );
}
