// One small client for the Healthcare Connect API.
// Every call sends the sign-in token, and every error comes back as an ApiError with the
// API's message and, for forms, a message per field.
import { API_URL } from './config';

export class ApiError extends Error {
    status: number;
    details: Record<string, string>;
    constructor(status: number, message: string, details?: Record<string, string>) {
        super(message);
        this.status = status;
        this.details = details || {};
    }
}

let token: string | null = null;
let onSignedOut: (() => void) | null = null;

export function setApiToken(t: string | null) { token = t; }
/** Called when the API says the session is no longer valid (expired or suspended). */
export function setSignedOutHandler(fn: () => void) { onSignedOut = fn; }

type Options = { method?: string; body?: unknown; auth?: boolean };

export async function api<T = any>(path: string, { method = 'GET', body, auth = true }: Options = {}): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (auth && token) headers.Authorization = `Bearer ${token}`;
    let res: Response;
    try {
        res = await fetch(API_URL + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    } catch {
        // While developing, say which address failed: usually the API is not running, the address in
        // app/.env is wrong for this device, or the API's CORS_ORIGINS does not include the web app.
        throw new ApiError(0, __DEV__
            ? `Cannot reach the server at ${API_URL}. Is the API running (npm run dev)? On the web, CORS_ORIGINS in the project's .env must include ${typeof window !== 'undefined' && window.location ? window.location.origin : 'this app\'s address'}.`
            : 'Cannot reach the server. Check your internet connection and try again.');
    }
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
        if (res.status === 401 && auth && token && onSignedOut) onSignedOut();
        throw new ApiError(res.status, (data && data.error) || 'Something went wrong. Please try again.', data && data.details);
    }
    return data as T;
}

// ---------- Shapes returned by the API (only the fields the app uses) ----------
export type User = { id: string; role: 'patient' | 'practitioner' | 'verifier' | 'admin' | 'facility_admin'; status: string; phone: string | null; email: string | null };

export type NearbyPractitioner = {
    practitioner_id: string; full_name: string; cadre_code: string; distance_km: string;
    offers_home_visits: boolean; consultation_fee: string | null;
};

export type PublicPractitioner = {
    id: string; full_name: string; cadre: string; regulator: string; registration_number: string;
    specialties: string[]; languages: string[]; bio: string | null;
    offers_clinic_visits: boolean; offers_home_visits: boolean; offers_teleconsult: boolean;
    consultation_fee: string | null; service_radius_km: string | null; verified_at: string; badges: string[];
};

export type Slot = { starts_at: string; ends_at: string; local_time: string };

export type Booking = {
    id: string; type: 'clinic' | 'home' | 'tele';
    status: 'requested' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';
    starts_at: string; ends_at: string; reason: string | null; fee: string | null; created_at: string;
    checkin_at: string | null; checkout_at: string | null; cancel_reason: string | null;
    patient: { id: string; name: string };
    practitioner: { id: string; name: string; cadre: string; phone?: string; practice_address?: string | null };
    visit?: { latitude: number | null; longitude: number | null; landmarks: string | null };
};

export type AccessRequest = {
    id: string; status: 'pending' | 'approved' | 'declined' | 'cancelled'; scope_requested: 'single_visit' | 'ongoing';
    reason: string; created_at: string; booking_starts_at: string; practitioner_name: string; cadre_name: string;
};

export type Consent = {
    id: string; scope: 'single_visit' | 'ongoing'; granted_at: string; withdrawn_at: string | null;
    practitioner_name: string; cadre_name: string; booking_starts_at: string | null; file_open_now: boolean; patient_id: string;
};

export type Encounter = {
    id: string; encounter_at: string; module_name: string; practitioner_name: string; cadre_name: string;
    presenting_complaint: string | null; history_of_complaint: string | null;
    histories: Record<string, any>; examination: Record<string, { status: string; findings: string | null }>;
    module_data: Record<string, any>; assessment_notes: string | null; plan: string | null;
    investigations: { test: string; status: string; result: string | null }[];
    medications: { drug: string; dose: string | null; route: string | null; frequency: string | null; duration: string | null }[];
    referral: { to_facility: string; reason: string; urgency: string } | null; follow_up_on: string | null; signed_at: string | null;
    vitals: Record<string, any>[];
    triage: { category: 'emergency' | 'priority' | 'non_urgent'; emergency_signs: string[]; priority_signs: string[] } | null;
    diagnoses: { id: number; icd11_code: string | null; icd11_title: string | null; icd10_code: string | null; icd10_title: string | null; certainty: string; is_primary: boolean; notes: string | null; stg_section: string | null }[];
    amendments: { id: number; field: string; new_value: string; reason: string; created_at: string }[];
};

export type PatientFile = {
    patient: { id: string; full_name: string; date_of_birth: string | null; sex: string; age_years: number | null; phone: string | null };
    standing_history: Record<string, string | null> | null;
    encounters: Encounter[];
};

export type Share = {
    id: string; lawful_basis: string; recipient_name: string; recipient_organisation: string | null; recipient_contact: string;
    created_at: string; expires_at: string; max_views: number; view_count: number; revoked_at: string | null;
    created_by_role: string; active: boolean;
};

export type AccessLogEntry = { created_at: string; action: string; by_role: string | null; by_name: string; details: any };

export type Notification = { id: number; title: string; body: string | null; link: string | null; read_at: string | null; created_at: string };
