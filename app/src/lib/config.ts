// Where the app finds the API. Set EXPO_PUBLIC_API_URL in app/.env (see app/README.md).
//   Web or iPhone simulator on the same computer:  http://localhost:4000/api
//   Android emulator:                               http://10.0.2.2:4000/api
//   A real phone on the same Wi-Fi:                 http://<your computer's IP>:4000/api
import { Platform } from 'react-native';

const fallback = Platform.OS === 'android' ? 'http://10.0.2.2:4000/api' : 'http://localhost:4000/api';

export const API_URL = (process.env.EXPO_PUBLIC_API_URL || fallback).replace(/\/+$/, '');

/** Address of the web app, used to build share links that a recipient can open in a browser. */
export function webAppUrl(): string {
    if (process.env.EXPO_PUBLIC_WEB_URL) return process.env.EXPO_PUBLIC_WEB_URL.replace(/\/+$/, '');
    if (Platform.OS === 'web' && typeof window !== 'undefined') return window.location.origin;
    return 'http://localhost:8081';
}
