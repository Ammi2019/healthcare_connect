// A patient's file, opened by staff caring for the patient (a booked session, or a visit they started). Three tabs:
//   Details         contact and next-of-kin details (editable); name, date of birth and sex are
//                   the patient's to change
//   Health summary  allergies, long-term conditions, medicines and histories that carry across
//                   visits (editable; shows who last changed it)
//   Visits          every visit with its date, the health worker and their designation; your own
//                   draft can be continued, your own signed record can be corrected
// The API checks the authorisation on every opening and save, and each one is in the patient's
// access log.
import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { api, type Encounter, type PatientFile } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatDate, formatDateTime, placeText } from '@/lib/format';
import { SUMMARY } from '@/lib/fileHtml';
import { formError, useApi } from '@/lib/useApi';
import { VisitList } from '@/components/VisitList';
import { Button, Card, Field, Loading, Notice, Row, Screen, Small, TabBar, Title } from '@/ui/components';

type Tab = 'details' | 'summary' | 'visits';
const DETAIL_FIELDS: [string, string, object?][] = [
    ['phone', 'Phone', { keyboardType: 'phone-pad' }], ['address_text', 'Address'], ['home_landmarks', 'How to find the home'],
    ['next_of_kin_name', 'Next of kin'], ['next_of_kin_phone', 'Next of kin phone', { keyboardType: 'phone-pad' }],
];

export default function WorkPatientFile() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const { data, error, reload } = useApi<{ file: PatientFile }>(`/patients/${id}/file`);
    const [tab, setTab] = useState<Tab>('visits');
    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const f = data.file, p = f.patient;
    return (
        <Screen onRefresh={reload}>
            <Title>{p.full_name}</Title>
            <Small>{p.patient_number} · {p.sex === 'female' ? 'Female' : p.sex === 'male' ? 'Male' : p.sex}{p.age_years !== null ? ` · ${p.age_years} years` : ''}</Small>
            <Small>You can open this file because you are caring for this patient. Openings and changes are recorded in their access log.</Small>
            <TabBar<Tab> value={tab} onChange={setTab} tabs={[
                { value: 'details', label: 'Details' }, { value: 'summary', label: 'Health summary' }, { value: 'visits', label: `Visits (${f.encounters.length})` },
            ]} />
            {tab === 'details' ? <DetailsTab f={f} onSaved={reload} /> : null}
            {tab === 'summary' ? <SummaryTab f={f} onSaved={reload} /> : null}
            {tab === 'visits' ? <VisitsTab f={f} onSaved={reload} /> : null}
        </Screen>
    );
}

// ---------- Details ----------
function DetailsTab({ f, onSaved }: { f: PatientFile; onSaved: () => Promise<void> }) {
    const p = f.patient;
    const initial = () => Object.fromEntries(DETAIL_FIELDS.map(([k]) => [k, String((p as Record<string, unknown>)[k] ?? '')]));
    const [v, setV] = useState<Record<string, string>>(initial);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
    const [errs, setErrs] = useState<Record<string, string>>({});
    useEffect(() => { setV(initial()); }, [f]);   // eslint-disable-line react-hooks/exhaustive-deps
    const changed = DETAIL_FIELDS.filter(([k]) => (v[k] || '') !== String((p as Record<string, unknown>)[k] ?? ''));
    async function save() {
        setBusy(true); setMsg(null); setErrs({});
        try {
            await api(`/patients/${p.id}/details`, { method: 'PUT', body: Object.fromEntries(changed.map(([k]) => [k, v[k].trim()])) });
            setMsg({ tone: 'success', text: 'Details saved.' });
            await onSaved();
        } catch (e) { const fe = formError(e); setErrs(fe.fields); setMsg({ tone: 'danger', text: fe.message }); } finally { setBusy(false); }
    }
    return (
        <>
            <Card>
                <Row label="Patient number" value={p.patient_number} />
                <Row label="Name" value={p.full_name} />
                <Row label="Date of birth" value={p.date_of_birth ? `${formatDate(p.date_of_birth)} (${p.age_years} years)` : '—'} />
                <Row label="Sex" value={p.sex === 'female' ? 'Female' : p.sex === 'male' ? 'Male' : p.sex} />
                <Row label="Lives in" value={placeText(p)} />
                <Small>Name, date of birth and sex can only be changed by the patient.</Small>
            </Card>
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            {DETAIL_FIELDS.map(([k, label, extra]) => (
                <Field key={k} label={label} value={v[k]} onChangeText={t => setV(x => ({ ...x, [k]: t }))} error={errs[k]}
                    multiline={k === 'address_text' || k === 'home_landmarks'} {...(extra || {})} />
            ))}
            <Button title="Save details" onPress={save} busy={busy} disabled={!changed.length} />
        </>
    );
}

// ---------- Health summary ----------
function SummaryTab({ f, onSaved }: { f: PatientFile; onSaved: () => Promise<void> }) {
    const sh = (f.standing_history || {}) as Record<string, string | null>;
    const initial = () => Object.fromEntries(SUMMARY.map(([k]) => [k, sh[k] || '']));
    const [v, setV] = useState<Record<string, string>>(initial);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
    useEffect(() => { setV(initial()); }, [f]);   // eslint-disable-line react-hooks/exhaustive-deps
    const changed = SUMMARY.filter(([k]) => (v[k] || '') !== (sh[k] || ''));
    async function save() {
        setBusy(true); setMsg(null);
        try {
            await api(`/patients/${f.patient.id}/file`, { method: 'PUT', body: Object.fromEntries(changed.map(([k]) => [k, v[k].trim()])) });
            setMsg({ tone: 'success', text: 'Health summary saved.' });
            await onSaved();
        } catch (e) { setMsg({ tone: 'danger', text: formError(e).message }); } finally { setBusy(false); }
    }
    return (
        <>
            {sh.updated_by_name ? (
                <Small>Last changed {formatDateTime(sh.updated_at!)} by {sh.updated_by_name}{sh.updated_by_designation ? ` (${sh.updated_by_designation})` : ''}.</Small>
            ) : <Small>Not recorded yet. It carries across visits, so every health worker sees it.</Small>}
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            {SUMMARY.map(([k, label]) => (
                <Field key={k} label={label} value={v[k]} multiline onChangeText={t => setV(x => ({ ...x, [k]: t }))}
                    placeholder={k === 'allergies' ? 'e.g. Penicillin (rash). Write "None known" if none.' : 'Not recorded'} />
            ))}
            <Button title="Save health summary" onPress={save} busy={busy} disabled={!changed.length} />
        </>
    );
}

// ---------- Visits ----------
function VisitsTab({ f, onSaved }: { f: PatientFile; onSaved: () => Promise<void> }) {
    const { user } = useAuth();
    return (
        <VisitList encounters={f.encounters} emptyText="No visits recorded yet."
            actions={e => (e.practitioner_id === user?.id ? <OwnVisitActions e={e} onSaved={onSaved} /> : null)} />
    );
}

/** The author of a visit can continue their draft, or add a correction to their signed record. */
function OwnVisitActions({ e, onSaved }: { e: Encounter; onSaved: () => Promise<void> }) {
    const [open, setOpen] = useState(false);
    const [field, setField] = useState('');
    const [value, setValue] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
    if (!e.signed_at) return <Button title="Continue this record card" onPress={() => router.push(`/work/assessment/${e.id}`)} />;
    // Owner's rule: a record stays open for editing for one day after the visit; opening it goes to editing
    if (e.open && e.form_id) {
        return (
            <>
                <Button title="Edit this record" onPress={() => router.push(`/work/assessment/${e.id}`)} />
                <Small>Open for editing until {e.open_until ? formatDateTime(e.open_until) : 'one day after the visit'}. Every saved change is kept in the record's history{e.versions ? ` (${e.versions} version${e.versions === 1 ? '' : 's'} so far)` : ''}.</Small>
            </>
        );
    }
    async function save() {
        setBusy(true); setMsg(null);
        try {
            await api(`/encounters/${e.id}/amendments`, { method: 'POST', body: { field: field.trim(), new_value: value.trim(), reason: reason.trim() } });
            setMsg({ tone: 'success', text: 'Correction added. The original stays visible with it.' });
            setOpen(false); setField(''); setValue(''); setReason('');
            await onSaved();
        } catch (err) { setMsg({ tone: 'danger', text: formError(err).message }); } finally { setBusy(false); }
    }
    return (
        <>
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            {open ? (
                <>
                    <Field label="What are you correcting?" value={field} onChangeText={setField} placeholder="e.g. Management" />
                    <Field label="Correct entry" value={value} onChangeText={setValue} multiline />
                    <Field label="Reason" value={reason} onChangeText={setReason} placeholder="e.g. Wrong dose written" />
                    <Button title="Add correction" onPress={save} busy={busy} disabled={!field.trim() || !value.trim() || reason.trim().length < 5} />
                </>
            ) : <Button title="Add a correction" kind="secondary" onPress={() => setOpen(true)} />}
            <Small>This record closed one day after the visit. A correction is added with its date and reason.</Small>
        </>
    );
}
