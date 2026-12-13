// One small client for the Healthcare Connect API.
// Every call sends the sign-in token, and every error comes back as an ApiError with the
// API's message and, for forms, a message per field.
import { API_URL } from './config';

export class ApiError extends Error {
    status: number;
    details: Record<string, string>;
    /** The whole JSON reply, for errors that carry more than a message (e.g. possible_matches). */
    body: any;
    constructor(status: number, message: string, details?: Record<string, string>, body?: unknown) {
        super(message);
        this.status = status;
        this.details = details || {};
        this.body = body ?? null;
    }
}

let token: string | null = null;
let onSignedOut: (() => void) | null = null;

export function setApiToken(t: string | null) { token = t; }
/** The current sign-in token (for downloads that cannot go through api()). */
export function getApiToken() { return token; }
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
        throw new ApiError(res.status, (data && data.error) || 'Something went wrong. Please try again.', data && data.details, data);
    }
    return data as T;
}

/** A file chosen with expo-document-picker. */
export type PickedFile = { uri: string; name: string; mimeType?: string | null; file?: File | null };

/**
 * Send a form with one file (multipart/form-data), e.g. a licence or an equipment photo.
 * The file goes in the field "file", as the API expects.
 */
export async function apiUpload<T = any>(path: string, fields: Record<string, string | undefined>, picked: PickedFile | null, method = 'POST'): Promise<T> {
    const form = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== '') form.append(k, v);
    if (picked) {
        if (picked.file) form.append('file', picked.file, picked.name);   // web: a real File
        else form.append('file', { uri: picked.uri, name: picked.name, type: picked.mimeType || 'application/octet-stream' } as unknown as Blob);  // phones
    }
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    let res: Response;
    try {
        res = await fetch(API_URL + path, { method, headers, body: form });
    } catch {
        throw new ApiError(0, `Cannot reach the server at ${API_URL}.`);
    }
    const text = await res.text();
    let data: any = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (!res.ok) {
        if (res.status === 401 && token && onSignedOut) onSignedOut();
        throw new ApiError(res.status, (data && data.error) || 'Upload failed. Please try again.', data && data.details);
    }
    return data as T;
}

// ---------- Shapes returned by the API (only the fields the app uses) ----------
export type User = { id: string; role: 'patient' | 'practitioner' | 'verifier' | 'admin' | 'facility_admin'; status: string; phone: string | null; email: string | null };

export type NearbyPractitioner = {
    practitioner_id: string; full_name: string; cadre_code: string; distance_km: string;
    offers_home_visits: boolean; consultation_fee: string | null; has_photo?: boolean;
};

export type PublicPractitioner = {
    id: string; full_name: string; cadre: string; regulator: string; registration_number: string;
    specialties: string[]; languages: string[]; bio: string | null;
    offers_clinic_visits: boolean; offers_home_visits: boolean; offers_teleconsult: boolean;
    consultation_fee: string | null; service_radius_km: string | null; verified_at: string; badges: string[]; has_photo?: boolean;
};

export type Slot = { starts_at: string; ends_at: string; local_time: string };

export type Booking = {
    id: string; type: 'clinic' | 'home' | 'tele';
    status: 'requested' | 'confirmed' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';
    starts_at: string; ends_at: string; reason: string | null; fee: string | null; created_at: string;
    checkin_at: string | null; checkout_at: string | null; cancel_reason: string | null;
    patient: { id: string; number: string; name: string };
    practitioner: { id: string; name: string; cadre: string; phone?: string; practice_address?: string | null; has_photo?: boolean };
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
    presenting_complaint: string | null; history_of_complaint: string | null; systems_review?: string | null;
    histories: Record<string, any>; examination: Record<string, { status: string; findings: string | null }>;
    module_data: Record<string, any>; assessment_notes: string | null; plan: string | null;
    investigations: { test: string; status: string; result: string | null }[];
    medications: { drug: string; dose: string | null; route: string | null; frequency: string | null; duration: string | null }[];
    referral: { to_facility: string; reason: string; urgency: string } | null; follow_up_on: string | null; signed_at: string | null;
    open?: boolean; open_until?: string; edited_at?: string | null; versions?: number;
    vitals: Record<string, any>[];
    triage: { category: 'emergency' | 'priority' | 'non_urgent'; emergency_signs: string[]; priority_signs: string[] } | null;
    diagnoses: { id: number; icd11_code: string | null; icd11_title: string | null; icd10_code: string | null; icd10_title: string | null; certainty: string; is_primary: boolean; notes: string | null; stg_section: string | null }[];
    amendments: { id: number; field: string; new_value: string; reason: string; created_at: string }[];
    // workspace visits (migration 015): the form and the record in words
    form_id?: string | null; service_group?: string | null; form_summary?: FormSummary;
    // OPD Patient Record Card
    module_code?: string; created_at?: string; age_at_visit?: number | null; practitioner_id?: string; status?: 'draft' | 'signed';
    patient_details?: Record<string, string>; examination_notes?: string | null; outcome?: Record<string, string>;
    prescriptions?: Prescription[];
};

export type PatientFile = {
    patient: { id: string; patient_number: string; full_name: string; date_of_birth: string | null; sex: string; age_years: number | null; phone: string | null; province: string | null; district: string | null; town: string | null;
               address_text?: string | null; home_landmarks?: string | null; next_of_kin_name?: string | null; next_of_kin_phone?: string | null };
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

// ---------- Health-worker side ----------
export type ReadinessStep = { step: string; text: string; waiting?: boolean; items?: string[] };
export type Readiness = {
    full_name: string; cadre_code: string; regulator: string | null; verification_status: string;
    licence_current: boolean; pledge_signed: boolean; equipment_ready: boolean; approved: boolean; bookable: boolean;
    next_steps: ReadinessStep[];
};
export type PractitionerProfile = {
    user_id: string; full_name: string; cadre_code: string; cadre_name: string; regulator: string | null; registration_number: string | null;
    bio: string | null; languages: string[]; specialties: string[]; practice_address: string | null;
    latitude: number | null; longitude: number | null; service_radius_km: string | null;
    offers_clinic_visits: boolean; offers_home_visits: boolean; offers_teleconsult: boolean;
    consultation_fee: string | null; verification_status: string; has_photo?: boolean; photo_pending?: boolean;
    notify_nearby?: boolean; staff_group?: 'clinical' | 'pharmacy' | 'laboratory' | 'records';
};
export type WorkerBooking = Omit<Booking, 'patient' | 'visit'> & {
    patient: { id: string; number: string; name: string; sex: string; age: number | null; phone?: string };
    visit?: { distance_km: string | null; latitude?: number; longitude?: number; landmarks?: string | null };
    file_access?: boolean;
    // the assessments made for this visit (there can be several), each with its date, time and provider
    encounters?: BookingAssessment[];
};
export type ScanCheck = { field: string; label: string; expected?: string | null; found: string | null; ok: boolean };
export type ScanSummary = { outcome: 'match' | 'mismatch' | 'unreadable' | 'error'; checked_at: string; hint: string | null; checks: ScanCheck[] };
export type Credential = { id: string; type: string; label: string; number: string | null; expires_on: string | null; status: string; review_note: string | null; created_at: string; scan: ScanSummary | null };
export type EquipmentItem = {
    item_id: number; code: string; name: string; needs_serial_or_calibration: boolean; level: 'essential' | 'recommended';
    record_id: number | null; status: string | null; serial_number: string | null; calibration_date: string | null; expires_on: string | null; review_note: string | null; has_evidence: boolean;
};
export type WeeklySlot = { weekday: number; start_time: string; end_time: string; slot_minutes: number };

// ---------- Services menu, formulary, prescriptions and dispensing ----------
export type ReferenceDoc = { code: string; title: string; publisher?: string; year?: number | null };
export type Service = {
    code: string; name: string; description: string | null; clinically_reviewed: boolean;
    fits: boolean; reason: string | null; standards: ReferenceDoc[];
};
export type ServiceGroup = { code: string; name: string; services: Service[] };

export type Formulation = { id: number; code: string; dosage_form: string; strength: string; route: string; unit: string; countable: boolean };
export type FormularyMedicine = { id: number; code: string; name: string; category: string; controlled: boolean; on_eml: boolean; formulations: Formulation[] };
export type Frequency = 'OD' | 'BD' | 'TDS' | 'QID' | 'NOCTE' | 'WEEKLY' | 'STAT' | 'PRN';
export const FREQUENCY_LABEL: Record<Frequency, string> = {
    OD: 'Once a day', BD: 'Twice a day', TDS: 'Three times a day', QID: 'Four times a day',
    NOCTE: 'At night', WEEKLY: 'Once a week', STAT: 'Once, now', PRN: 'When required',
};

export type PrescriptionItem = {
    id: number; formulation_id: number; dose: string; frequency: Frequency; frequency_label: string; duration_days: number | null;
    quantity: number; instructions: string | null; medicine: string; category: string; controlled: boolean;
    dosage_form: string; strength: string; route: string; unit: string; countable: boolean;
    dispensed_quantity: number; remaining_quantity: number;
};
export type DispensingItem = {
    prescription_item_id: number; outcome: 'dispensed' | 'partial' | 'out_of_stock' | 'substituted'; quantity: number;
    batch_number: string | null; expiry_date: string | null; substitute: string | null; controlled_register_ref: string | null;
};
export type Dispensing = {
    id: string; dispensing_number: string; dispensed_at: string; checks: Record<string, boolean>; counselling: string[]; notes: string | null;
    pharmacist_name: string; pharmacist_cadre: string; pharmacist_registration: string | null; items: DispensingItem[];
};
export type Prescription = {
    id: string; rx_number: string | null; encounter_id: string; patient_id: string; prescriber_id: string;
    status: 'draft' | 'signed' | 'partially_dispensed' | 'dispensed' | 'cancelled';
    notes: string | null; created_at: string; signed_at: string | null; cancelled_at: string | null; cancel_reason: string | null;
    encounter_at: string; service: string;
    prescriber_name: string; prescriber_cadre: string; prescriber_regulator: string; prescriber_registration: string | null;
    patient_name: string; patient_number: string; patient_sex: string; patient_date_of_birth: string | null; patient_age: number | null;
    diagnoses: { text: string | null; icd10_code: string | null; icd11_code: string | null }[];
    items: PrescriptionItem[]; dispensings: Dispensing[];
    patient_allergies?: string | null;
};
export const RX_STATUS: Record<Prescription['status'], string> = {
    draft: 'Draft (not signed)', signed: 'Signed, waiting at the pharmacy', partially_dispensed: 'Partly dispensed',
    dispensed: 'Dispensed', cancelled: 'Cancelled',
};
export const rxTone = (s: Prescription['status']): 'success' | 'warning' | 'info' | 'neutral' | 'danger' =>
    s === 'dispensed' ? 'success' : s === 'signed' || s === 'partially_dispensed' ? 'info' : s === 'draft' ? 'warning' : 'neutral';

// ---------- Staff: patient registry, my patients, nearby requests (migration 013) ----------
export type StaffGroup = 'clinical' | 'pharmacy' | 'laboratory' | 'records';
export const STAFF_GROUP: Record<StaffGroup, string> = {
    clinical: 'Clinical', pharmacy: 'Pharmacy', laboratory: 'Laboratory', records: 'Records / front desk',
};
/** A patient as the registry shows them: identity only, plus your relationship to them. */
export type RegistryPatient = {
    id: string; patient_number: string; full_name: string; sex: string; date_of_birth: string | null; age_years: number | null;
    district: string | null; town: string | null; phone: string | null; has_nrc: boolean;
    my_patient: boolean; can_open: boolean; first_seen_at?: string; last_seen_at?: string; visits?: number;
    // only when you can open the file
    nrc?: string | null; address?: string | null; landmarks?: string | null; next_of_kin_name?: string | null; next_of_kin_phone?: string | null;
};
export type StaffHome = {
    profile: PractitionerProfile & { staff_group: StaffGroup; can_prescribe: boolean; can_dispense: boolean; notify_nearby: boolean };
    readiness: Readiness;
    counts: { today: number; waiting_confirmation: number; my_patients: number; seen_30_days: number; drafts: number; unread: number };
    recent_patients: { id: string; full_name: string; patient_number: string; sex: string; age_years: number | null; last_seen_at: string }[];
};
export type NearbyRequest = {
    id: string; type: 'home' | 'clinic'; starts_at: string; reason: string | null; staff_group: StaffGroup | null;
    distance_km: number; landmarks: string | null; created_at: string; patient: { sex: string; age: number | null };
};

// ---------- Clinician workspace (the Clinician Services Mockup; migration 015) ----------
export type WsField = { label: string; type: 'date' | 'time' | 'txt' | 'num' | 'sel' | 'chk' | 'area' | 'ros' | 'exam' | 'dx' | 'lab' | 'lablink' | 'img' | 'imm'; extra: string };
export type WsSection = { title: string; note: string; fields: WsField[] };
export type WsForm = { id: string; name: string; group: string; own: boolean; standards: string[]; sections: WsSection[] };
export type WsLabTest = { n: string; comps?: [string, string, string][]; text?: boolean; hint?: string };
export type WsCatalogue = {
    groups: { name: string; forms: WsForm[] }[];
    lab: { name: string; tests: WsLabTest[] }[];
    immunisation: { age: string; due: number; vax: { id: string; n: string; due: number; max?: number; lateNote?: string; malaria?: boolean; girls?: boolean; ifMissed?: string; grace?: number }[] }[];
};
export type WsDiagnosis = { sys: 'ICD-10' | 'ICD-11'; code: string; title: string; certainty: '' | 'Suspected' | 'Confirmed'; basis?: string };
export type WsValues = Record<string, string | number | boolean | WsDiagnosis[]>;
export type FormSummary = { section: string; items: { label: string; value: string }[] }[];

export type BookingAssessment = {
    id: string; title: string; encounter_at: string; signed: boolean; signed_at: string | null; edited_at: string | null;
    open: boolean; practitioner_name: string; cadre_name: string; mine: boolean;
};
