// Web version of protectedFile.ts: fetch with the sign-in token, then show it from memory.
import { API_URL } from './config';
import { ApiError, getApiToken } from './api';

const cache = new Map<string, string>();

export async function loadProtected(path: string, _name: string): Promise<string> {
    if (cache.has(path)) return cache.get(path)!;
    const res = await fetch(API_URL + path, { headers: { Authorization: `Bearer ${getApiToken() || ''}` } });
    if (!res.ok) throw new ApiError(res.status, res.status === 404 ? 'The file was not found.' : 'The file could not be opened.');
    const url = URL.createObjectURL(await res.blob());
    cache.set(path, url);
    return url;
}

export async function openProtected(path: string, name: string, _kind: 'pdf' | 'image') {
    const url = await loadProtected(path, name);
    window.open(url, '_blank', 'noopener');
}
