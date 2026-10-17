// Documents that need the sign-in token to open (a health worker's licence, for a reviewer).
// Phones: downloaded into the app's cache, then shown (photos) or handed to the phone's viewer
// (PDFs) through the share sheet, which also offers "Save to Files".
// The web version is protectedFile.web.ts.
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { API_URL } from './config';
import { getApiToken } from './api';

/** Download a protected file and return a local address that <Image> can show. */
export async function loadProtected(path: string, name: string): Promise<string> {
    const dest = new File(Paths.cache, name);
    const file = await File.downloadFileAsync(API_URL + path, dest, {
        headers: { Authorization: `Bearer ${getApiToken() || ''}` }, idempotent: true,
    });
    return file.uri;
}

/** Open a protected file in the phone's own viewer. */
export async function openProtected(path: string, name: string, kind: 'pdf' | 'image') {
    const uri = await loadProtected(path, name);
    await Sharing.shareAsync(uri, kind === 'pdf'
        ? { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: name }
        : { mimeType: 'image/*', dialogTitle: name });
}
