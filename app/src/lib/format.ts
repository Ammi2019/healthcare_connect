// Dates and times are always shown in Zambian time (UTC+2, no daylight saving),
// whatever the phone's own time zone is.
const ZAMBIA_OFFSET_MS = 2 * 60 * 60 * 1000;
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const local = (iso: string | Date) => new Date(new Date(iso).getTime() + ZAMBIA_OFFSET_MS);
const pad = (n: number) => String(n).padStart(2, '0');

/** "Mon 19 Oct" */
export function formatDay(iso: string | Date): string {
    const d = local(iso);
    return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
/** "08:30" */
export function formatTime(iso: string | Date): string {
    const d = local(iso);
    return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
/** "Mon 19 Oct, 08:30" */
export function formatDateTime(iso: string | Date): string {
    return `${formatDay(iso)}, ${formatTime(iso)}`;
}
/** Date and time of a clinical record, always with the year: "Sun 1 Nov 2026, 18:41" */
export function formatStamp(iso: string | Date): string {
    const d = local(iso);
    return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${formatTime(iso)}`;
}
/** A plain date "2026-10-19" (no time) as "19 Oct 2026" */
export function formatDate(ymd: string | null): string {
    if (!ymd) return '';
    const [y, m, d] = ymd.slice(0, 10).split('-').map(Number);
    return `${d} ${MONTHS[m - 1]} ${y}`;
}
/** The next `n` days in Zambia as "YYYY-MM-DD", starting today. */
export function nextDays(n: number): string[] {
    const today = local(new Date());
    return Array.from({ length: n }, (_, i) => {
        const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() + i));
        return d.toISOString().slice(0, 10);
    });
}
export function money(v: string | number | null | undefined): string {
    if (v === null || v === undefined || v === '') return 'Fee not set';
    return `K${Number(v).toFixed(2)}`;
}

export const VISIT_TYPE: Record<string, string> = { clinic: 'Clinic visit', home: 'Home visit', tele: 'Teleconsultation' };
export const BOOKING_STATUS: Record<string, string> = {
    requested: 'Waiting for confirmation', confirmed: 'Confirmed', in_progress: 'In progress',
    completed: 'Completed', cancelled: 'Cancelled', no_show: 'Missed'
};
export const CADRE: Record<string, string> = {
    nurse: 'Nurse', midwife: 'Midwife', clinical_officer: 'Clinical officer', medical_doctor: 'Doctor', physiotherapist: 'Physiotherapist',
    pharmacist: 'Pharmacist', pharmacy_technologist: 'Pharmacy technologist'
};
export const cadreName = (code: string) => CADRE[code] || code.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

/** Badge colour for a booking status. */
export const statusTone = (s: string): 'success' | 'warning' | 'info' | 'neutral' =>
    s === 'confirmed' || s === 'in_progress' ? 'success' : s === 'requested' ? 'warning' : s === 'completed' ? 'info' : 'neutral';

/** "Nchanga, Chingola, Copperbelt Province", leaving out any part not recorded. */
export function placeText(p: { town?: string | null; district?: string | null; province?: string | null }) {
    return [p.town, p.district, p.province].filter(Boolean).join(', ') || 'Not recorded';
}
