// The device's current position, with a clear message when it cannot be had.
// Browsers report location failures as GeolocationPositionError objects, which print as "{}"
// in the console; this turns them into a sentence the health worker can act on.
//   code 1  permission refused (by the browser, or by the computer's own location settings)
//   code 2  position unavailable (no GPS fix; on a Mac, Wi-Fi off or Location Services off)
//   code 3  took too long
import { Platform } from 'react-native';
import * as Location from 'expo-location';

export type Point = { latitude: number; longitude: number };

export class LocationError extends Error {}

function explain(err: unknown): string {
    const code = (err as { code?: number | string } | null)?.code;
    const web = Platform.OS === 'web';
    if (code === 1 || code === 'E_LOCATION_UNAUTHORIZED') {
        return web
            ? 'Location is blocked. Click the icon at the left of the address bar and allow Location, then reload. On a Mac also check System Settings → Privacy & Security → Location Services is on for your browser.'
            : 'Location permission was refused. Allow location for this app in the phone\'s Settings and try again.';
    }
    if (code === 3 || code === 'E_LOCATION_TIMEOUT') return 'Finding your location took too long. Move near a window or turn on Wi-Fi, then try again.';
    return web
        ? 'Your computer could not work out its location. Turn on Wi-Fi (a Mac uses it to find its position) and check that Location Services is on for your browser in System Settings → Privacy & Security, then try again.'
        : 'Your phone could not find its location. Turn on location (GPS), move near a window or outside, and try again.';
}

/** Ask for permission, then get the position: precise first, then a quicker approximate fix. */
export async function currentPosition(): Promise<Point> {
    let status: string;
    try { ({ status } = await Location.requestForegroundPermissionsAsync()); }
    catch (err) { throw new LocationError(explain(err)); }
    if (status !== 'granted') throw new LocationError(explain({ code: 1 }));
    let last: unknown = null;
    for (const accuracy of [Location.Accuracy.High, Location.Accuracy.Balanced]) {
        try {
            const pos = await Promise.race([
                Location.getCurrentPositionAsync({ accuracy }),
                new Promise<never>((_, reject) => setTimeout(() => reject({ code: 3 }), 15000)),
            ]);
            return { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
        } catch (err) {
            last = err;
            if ((err as { code?: number })?.code === 1) break;   // refused: trying again will not help
        }
    }
    throw new LocationError(explain(last));
}

/**
 * Location, captured automatically and NEVER in the way: resolves to the position, or to null when it
 * cannot be had within `ms` (no permission, no GPS fix, too slow). Never throws. Owner's rule: location
 * must not stop a visit; the server only records whether it was captured.
 */
export async function tryPosition(ms = 8000): Promise<Point | null> {
    return Promise.race([
        currentPosition().catch(() => null),
        new Promise<null>(resolve => setTimeout(() => resolve(null), ms)),
    ]);
}
