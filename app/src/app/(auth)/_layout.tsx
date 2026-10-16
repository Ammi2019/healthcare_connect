import { Stack } from 'expo-router';
import { useColors } from '@/ui/theme';

export default function AuthLayout() {
    const c = useColors();
    return (
        <Stack screenOptions={{
            headerStyle: { backgroundColor: c.surface }, headerTintColor: c.primary,
            headerTitleStyle: { color: c.text }, contentStyle: { backgroundColor: c.background },
        }}>
            <Stack.Screen name="index" options={{ headerShown: false }} />
            <Stack.Screen name="sign-in" options={{ title: 'Sign in' }} />
            <Stack.Screen name="sign-up" options={{ title: 'Create a patient account' }} />
            <Stack.Screen name="sign-up-worker" options={{ title: 'Join as a health worker' }} />
        </Stack>
    );
}
