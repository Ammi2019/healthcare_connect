// Who is signed in. Wrap the app in <AuthProvider>; read it anywhere with useAuth().
// On launch the saved token is checked with GET /auth/me, so an expired or suspended
// account starts signed out.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, setApiToken, setSignedOutHandler, type User } from './api';
import { clearToken, loadToken, saveToken } from './storage';

type Me = { user: User; practitioner?: { cadre_code: string; cadre_name: string; can_prescribe: boolean; can_dispense: boolean; approved: boolean } | null; patient?: { id: string; patient_number: string; full_name: string; date_of_birth: string | null; sex: string; province: string | null; district: string | null; town: string | null } | null; unread_notifications: number };

type AuthValue = {
    ready: boolean;                 // false while the saved session is being checked
    user: User | null;
    me: Me | null;
    signIn: (identifier: string, password: string) => Promise<void>;
    signUpPatient: (form: Record<string, string>) => Promise<void>;
    signUpPractitioner: (form: Record<string, string>) => Promise<void>;
    signOut: () => Promise<void>;
    refresh: () => Promise<void>;
};

const AuthContext = createContext<AuthValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
    const [ready, setReady] = useState(false);
    const [me, setMe] = useState<Me | null>(null);

    const signOut = useCallback(async () => {
        setApiToken(null);
        setMe(null);
        await clearToken();
    }, []);

    const refresh = useCallback(async () => {
        setMe(await api<Me>('/auth/me'));
    }, []);

    const start = useCallback(async (token: string) => {
        setApiToken(token);
        await saveToken(token);
        await refresh();
    }, [refresh]);

    useEffect(() => {
        setSignedOutHandler(() => { void signOut(); });
        (async () => {
            const saved = await loadToken();
            if (saved) {
                setApiToken(saved);
                try { await refresh(); } catch { await signOut(); }
            }
            setReady(true);
        })();
    }, [refresh, signOut]);

    const signIn = useCallback(async (identifier: string, password: string) => {
        const r = await api<{ token: string }>('/auth/login', { method: 'POST', body: { identifier, password }, auth: false });
        await start(r.token);
    }, [start]);

    const signUpPatient = useCallback(async (form: Record<string, string>) => {
        const body: Record<string, string> = {};
        for (const [k, v] of Object.entries(form)) if (v.trim()) body[k] = v.trim();
        const r = await api<{ token: string }>('/auth/register/patient', { method: 'POST', body, auth: false });
        await start(r.token);
    }, [start]);

    const signUpPractitioner = useCallback(async (form: Record<string, string>) => {
        const body: Record<string, string> = {};
        for (const [k, v] of Object.entries(form)) if (v.trim()) body[k] = v.trim();
        const r = await api<{ token: string }>('/auth/register/practitioner', { method: 'POST', body, auth: false });
        await start(r.token);
    }, [start]);

    return (
        <AuthContext.Provider value={{ ready, user: me ? me.user : null, me, signIn, signUpPatient, signUpPractitioner, signOut, refresh }}>
            {children}
        </AuthContext.Provider>
    );
}

export function useAuth(): AuthValue {
    const v = useContext(AuthContext);
    if (!v) throw new Error('useAuth must be used inside <AuthProvider>');
    return v;
}
