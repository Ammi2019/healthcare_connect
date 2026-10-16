// Keeps the sign-in token between app launches.
// Phones: the operating system's secure storage (Keychain on iPhone, Keystore on Android).
// Web: the browser's localStorage, because secure storage does not exist there.
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const KEY = 'hc.session';

export async function saveToken(token: string): Promise<void> {
    if (Platform.OS === 'web') {
        try { window.localStorage.setItem(KEY, token); } catch { /* private mode: stay signed in for this tab only */ }
        return;
    }
    await SecureStore.setItemAsync(KEY, token);
}

export async function loadToken(): Promise<string | null> {
    if (Platform.OS === 'web') {
        try { return window.localStorage.getItem(KEY); } catch { return null; }
    }
    return SecureStore.getItemAsync(KEY);
}

export async function clearToken(): Promise<void> {
    if (Platform.OS === 'web') {
        try { window.localStorage.removeItem(KEY); } catch { /* nothing stored */ }
        return;
    }
    await SecureStore.deleteItemAsync(KEY);
}
