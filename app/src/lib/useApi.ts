// Load data for a screen: gives { data, error, loading, reload }.
// Reloads when the screen comes back into view, so lists stay fresh after an action.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { api, ApiError } from './api';

export function useApi<T>(path: string | null) {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(!!path);
    const first = useRef(true);

    const reload = useCallback(async () => {
        if (!path) return;
        setLoading(true);
        try {
            setData(await api<T>(path));
            setError(null);
        } catch (e) {
            setError(e instanceof ApiError ? e.message : 'Something went wrong.');
        } finally {
            setLoading(false);
        }
    }, [path]);

    useEffect(() => { void reload(); }, [reload]);
    useFocusEffect(useCallback(() => {
        if (first.current) { first.current = false; return; }
        void reload();
    }, [reload]));

    return { data, error, loading, reload };
}

/** Turn an error into { message, fields } for a form. */
export function formError(e: unknown): { message: string; fields: Record<string, string> } {
    if (e instanceof ApiError) return { message: e.message, fields: e.details };
    return { message: 'Something went wrong. Please try again.', fields: {} };
}
