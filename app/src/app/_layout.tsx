// Root of the app. Decides which screens exist right now:
//   signed out          -> welcome, sign in, sign up
//   signed in, patient  -> the tabs and the patient screens
//   signed in, other    -> a "use the practitioner app" notice (practitioner screens come next)
//   always              -> shared/[token], the page a share-link recipient opens
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '@/lib/auth';
import { Loading } from '@/ui/components';
import { useColors } from '@/ui/theme';

function Navigator() {
    const { ready, user } = useAuth();
    const c = useColors();
    if (!ready) return <Loading />;
    const signedIn = !!user;
    const patient = user?.role === 'patient';
    return (
        <Stack screenOptions={{
            headerStyle: { backgroundColor: c.surface }, headerTintColor: c.primary,
            headerTitleStyle: { color: c.text }, contentStyle: { backgroundColor: c.background },
        }}>
            <Stack.Protected guard={!signedIn}>
                <Stack.Screen name="(auth)" options={{ headerShown: false }} />
            </Stack.Protected>
            <Stack.Protected guard={signedIn && patient}>
                <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
                <Stack.Screen name="practitioner/[id]" options={{ title: 'Practitioner' }} />
                <Stack.Screen name="booking/[id]" options={{ title: 'Booking' }} />
                <Stack.Screen name="visit/[id]" options={{ title: 'Visit record' }} />
                <Stack.Screen name="access-log" options={{ title: 'Who opened my file' }} />
                <Stack.Screen name="shares" options={{ title: 'Share my file' }} />
                <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
            </Stack.Protected>
            <Stack.Protected guard={signedIn && !patient}>
                <Stack.Screen name="not-patient" options={{ title: 'Healthcare Connect' }} />
            </Stack.Protected>
            <Stack.Screen name="shared/[token]" options={{ title: 'Shared patient file' }} />
        </Stack>
    );
}

export default function RootLayout() {
    const scheme = useColorScheme();
    return (
        <SafeAreaProvider>
            <ThemeProvider value={scheme === 'dark' ? DarkTheme : DefaultTheme}>
                <AuthProvider>
                    <StatusBar style="auto" />
                    <Navigator />
                </AuthProvider>
            </ThemeProvider>
        </SafeAreaProvider>
    );
}
