// Reviewing one health worker: their profile, each document (open it, see what the scanner read,
// check it with the council, decide), their equipment, and finally the profile itself.
//
// A practising licence is approved on one of two bases, which is recorded:
//   * "Confirmed with the council" - needs a council check saying the registration is valid
//     (automatic through the council's register when connected, or recorded here after
//     checking the council's portal, phoning, emailing or writing to them), or
//   * "I examined the document"    - the reviewer looked at the document itself.
import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Image, Linking, Pressable, View } from 'react-native';
import { api, type ScanSummary } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { loadProtected, openProtected } from '@/lib/protectedFile';
import { formError, useApi } from '@/lib/useApi';
import { ScanResult } from '@/components/ScanResult';
import { PractitionerPhoto } from '@/components/PractitionerPhoto';
import { Badge, Body, Button, Card, Choice, Field, Heading, Loading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { DateField } from '@/ui/DateField';
import { space, useColors } from '@/ui/theme';

type Check = {
    id: number; kind: 'scan' | 'council'; outcome: string; method: string; reference: string | null; created_at: string;
    checked_by_email: string | null;
    details: { checks?: ScanSummary['checks']; hint?: string; excerpt?: string; qr?: { text: string; host: string | null; council_site: boolean } | null;
               message?: string; portal?: string | null; note?: string | null; register_name?: string | null; valid_until?: string | null };
};
type Doc = {
    id: string; type: string; label: string; number: string | null; issuer: string | null; issued_on: string | null; expires_on: string | null;
    status: string; review_note: string | null; approval_basis: string | null; created_at: string; file_type: 'pdf' | 'image'; checks: Check[];
};
type Equipment = { id: number; item: string; level: string | null; status: string; serial_number: string | null; calibration_date: string | null; expires_on: string | null; has_evidence: boolean; review_note: string | null };
type Detail = {
    profile: { user_id: string; full_name: string; cadre_name: string; regulator: string; registration_number: string; phone: string | null; email: string | null;
               practice_address: string | null; verification_status: string; joined_at: string; has_photo: boolean; photo_pending: boolean };
    readiness: { licence_current: boolean; pledge_signed: boolean; equipment_ready: boolean; approved: boolean; bookable: boolean; verification_status: string };
    council: { name: string; portal: string; website: string } | null;
    credentials: Doc[];
    equipment: Equipment[];
    pledges: { regulator: string; version: number; title: string; typed_name: string; signed_at: string }[];
};

const TONE: Record<string, 'success' | 'warning' | 'danger' | 'info' | 'neutral'> = {
    approved: 'success', pending: 'info', more_info: 'warning', rejected: 'danger', expired: 'danger',
};
const STATUS: Record<string, string> = { approved: 'Approved', pending: 'Waiting', more_info: 'More information asked', rejected: 'Rejected', expired: 'Expired' };
const COUNCIL_OUTCOME: Record<string, string> = {
    valid: 'Valid', not_found: 'Not on the register', expired: 'Expired', suspended: 'Suspended', not_connected: 'Not connected', error: 'Could not check',
};
const METHOD: Record<string, string> = {
    registry: 'automatic register check', portal: 'council portal', phone: 'phone call', email: 'email', letter: 'letter', in_person: 'in person',
};
const asSummary = (c: Check): ScanSummary => ({ outcome: c.outcome as ScanSummary['outcome'], checked_at: c.created_at, hint: c.details.hint || null, checks: c.details.checks || [] });

export default function ReviewPractitioner() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const { data, error, reload } = useApi<Detail>(`/verification/practitioners/${id}`);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const p = data.profile, r = data.readiness;
    const done = async (text: string, tone: 'success' | 'danger' = 'success') => { setMsg({ tone, text }); await reload(); };

    return (
        <Screen onRefresh={reload}>
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            <Title>{p.full_name}</Title>
            <PhotoReview p={p} onDone={done} />
            <Card>
                <Row label="Cadre" value={p.cadre_name} />
                <Row label="Council" value={data.council?.name || p.regulator} />
                <Row label="Registration number" value={p.registration_number} />
                <Row label="Phone" value={p.phone || '—'} />
                <Row label="Email" value={p.email || 'Not added (needed before approval)'} />
                {p.practice_address ? <Row label="Practice address" value={p.practice_address} /> : null}
                <Row label="Joined" value={formatDateTime(p.joined_at)} />
            </Card>

            <Heading>Documents ({data.credentials.length})</Heading>
            {data.credentials.length === 0 ? <Small>No documents uploaded yet.</Small> : null}
            {data.credentials.map(c => <DocumentReview key={c.id} c={c} council={data.council} regulator={p.regulator} onDone={done} />)}

            <Heading>Equipment</Heading>
            {data.equipment.length === 0 ? <Small>No equipment added yet.</Small> : null}
            {data.equipment.map(e => <EquipmentReview key={e.id} e={e} onDone={done} />)}

            <Heading>Profile</Heading>
            <Card>
                <Row label="Practising licence" value={r.licence_current ? 'Approved and in date' : 'Not yet'} />
                <Row label="Confidentiality pledge" value={r.pledge_signed ? `Signed ${data.pledges[0] ? formatDate(data.pledges[0].signed_at) : ''}` : 'Not signed'} />
                <Row label="Essential equipment" value={r.equipment_ready ? 'All approved' : 'Not yet'} />
                <Row label="Profile" value={STATUS[p.verification_status] || p.verification_status} />
                <Row label="Can be booked" value={r.bookable ? 'Yes' : 'No'} />
            </Card>
            <ProfileDecision id={p.user_id} status={p.verification_status} onDone={done} />
        </Screen>
    );
}

// ---------- One document ----------
function DocumentReview({ c, council, regulator, onDone }: {
    c: Doc; council: Detail['council']; regulator: string; onDone: (text: string, tone?: 'success' | 'danger') => Promise<void>;
}) {
    const colors = useColors();
    const filePath = `/verification/files/credential/${c.id}`;
    const fileName = `${c.label.replace(/[^A-Za-z]+/g, '-')}-${c.id.slice(0, 8)}.${c.file_type === 'pdf' ? 'pdf' : 'jpg'}`;
    const [preview, setPreview] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [panel, setPanel] = useState<'council' | 'decide' | null>(null);
    const [showText, setShowText] = useState(false);
    const scan = c.checks.find(ch => ch.kind === 'scan');
    const councilChecks = c.checks.filter(ch => ch.kind === 'council');
    const councilValid = councilChecks.some(ch => ch.outcome === 'valid');
    const open = c.status === 'pending' || c.status === 'more_info';

    useEffect(() => {
        if (c.file_type !== 'image') return;
        loadProtected(filePath, fileName).then(setPreview).catch(() => setPreview(null));
    }, [filePath, fileName, c.file_type]);

    async function run(name: string, fn: () => Promise<string>) {
        setBusy(name);
        try { await onDone(await fn()); } catch (e) { await onDone(formError(e).message, 'danger'); } finally { setBusy(null); }
    }

    return (
        <Card>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                <Badge tone={TONE[c.status] || 'neutral'} text={STATUS[c.status] || c.status} />
                {c.approval_basis ? <Badge tone="success" text={c.approval_basis === 'council' ? 'Confirmed with council' : 'Document examined'} /> : null}
            </View>
            <Body style={{ fontWeight: '600', marginTop: space.sm }}>{c.label}</Body>
            {c.number ? <Row label="Number" value={c.number} /> : null}
            {c.issuer ? <Row label="Issued by" value={c.issuer} /> : null}
            {c.expires_on ? <Row label="Expires" value={formatDate(c.expires_on)} /> : null}
            <Row label="Uploaded" value={formatDateTime(c.created_at)} />
            {c.review_note ? <Small muted={false}>Note to the worker: {c.review_note}</Small> : null}

            {preview ? (
                <Pressable onPress={() => openProtected(filePath, fileName, 'image')} accessibilityLabel={`Open the ${c.label} photo`}>
                    <Image source={{ uri: preview }} resizeMode="contain"
                        style={{ width: '100%', height: 220, marginTop: space.sm, borderRadius: 8, backgroundColor: colors.surfaceMuted }} />
                </Pressable>
            ) : null}
            <View style={{ height: space.sm }} />
            <Button title={c.file_type === 'pdf' ? 'Open the PDF' : 'Open full size'} kind="secondary"
                onPress={() => openProtected(filePath, fileName, c.file_type).catch(e => onDone(formError(e).message, 'danger'))} />

            {/* What the scanner read */}
            <ScanResult scan={scan ? asSummary(scan) : null} />
            {scan?.details.qr ? (
                <View style={{ marginTop: space.xs }}>
                    <Small muted={false}>QR code: {scan.details.qr.text}</Small>
                    {scan.details.qr.council_site
                        ? <Button title="Open the QR link (council website)" kind="ghost" onPress={() => Linking.openURL(scan.details.qr!.text)} />
                        : <Small>This QR code does not point to a council website. Treat it with care.</Small>}
                </View>
            ) : null}
            {scan?.details.excerpt ? (
                <>
                    <Button title={showText ? 'Hide the text that was read' : 'Show the text that was read'} kind="ghost" onPress={() => setShowText(s => !s)} />
                    {showText ? <Small>{scan.details.excerpt}</Small> : null}
                </>
            ) : null}
            <Button title="Scan again" kind="ghost" busy={busy === 'scan'}
                onPress={() => run('scan', async () => { await api(`/verification/credentials/${c.id}/scan`, { method: 'POST' }); return `${c.label} scanned again.`; })} />

            {/* Council checks */}
            {c.type !== 'national_id' ? (
                <>
                    <Body style={{ fontWeight: '600', marginTop: space.md }}>Check with the council</Body>
                    {councilChecks.length === 0 ? <Small>Not checked with {council?.name || regulator} yet.</Small> : null}
                    {councilChecks.map(ch => (
                        <View key={ch.id} style={{ marginTop: space.xs }}>
                            <Badge tone={ch.outcome === 'valid' ? 'success' : ch.outcome === 'not_connected' ? 'neutral' : 'danger'} text={COUNCIL_OUTCOME[ch.outcome] || ch.outcome} />
                            <Small>{formatDateTime(ch.created_at)} · {METHOD[ch.method] || ch.method}{ch.checked_by_email ? ` by ${ch.checked_by_email}` : ''}{ch.reference ? ` · ${ch.reference}` : ''}</Small>
                            {ch.details.message ? <Small>{ch.details.message}</Small> : null}
                            {ch.details.note ? <Small>{ch.details.note}</Small> : null}
                        </View>
                    ))}
                    <View style={{ height: space.sm }} />
                    <Button title={`Check the ${regulator} register`} kind="secondary" busy={busy === 'registry'}
                        onPress={() => run('registry', async () => {
                            const r = await api<{ check: Check }>(`/verification/credentials/${c.id}/council-check`, { method: 'POST', body: {} });
                            return r.check.outcome === 'not_connected'
                                ? `${regulator} is not connected for automatic checks yet. Check on the council portal, then record the result.`
                                : `Council register: ${COUNCIL_OUTCOME[r.check.outcome] || r.check.outcome}.`;
                        })} />
                    {council ? <Button title={`Open the ${regulator} portal`} kind="ghost" onPress={() => Linking.openURL(council.portal)} /> : null}
                    {panel === 'council'
                        ? <CouncilCheckForm id={c.id} onSaved={async t => { setPanel(null); await onDone(t); }} onError={t => onDone(t, 'danger')} />
                        : <Button title="Record what the council confirmed" kind="ghost" onPress={() => setPanel('council')} />}
                </>
            ) : null}

            {/* Decision */}
            {open ? (
                panel === 'decide'
                    ? <DocumentDecision c={c} councilValid={councilValid} onSaved={async t => { setPanel(null); await onDone(t); }} onError={t => onDone(t, 'danger')} />
                    : <><View style={{ height: space.sm }} /><Button title="Decide on this document" onPress={() => setPanel('decide')} /></>
            ) : null}
        </Card>
    );
}

function CouncilCheckForm({ id, onSaved, onError }: { id: string; onSaved: (t: string) => Promise<void>; onError: (t: string) => void }) {
    const [method, setMethod] = useState<'portal' | 'phone' | 'email' | 'letter' | 'in_person'>('portal');
    const [outcome, setOutcome] = useState<'valid' | 'not_found' | 'expired' | 'suspended' | null>(null);
    const [reference, setReference] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [errs, setErrs] = useState<Record<string, string>>({});
    async function save() {
        setBusy(true); setErrs({});
        try {
            const r = await api<{ message: string }>(`/verification/credentials/${id}/council-check`, { method: 'POST', body: { method, outcome, reference: reference.trim(), note: note.trim() || undefined } });
            await onSaved(r.message);
        } catch (e) { const f = formError(e); setErrs(f.fields); if (!Object.keys(f.fields).length) onError(f.message); } finally { setBusy(false); }
    }
    return (
        <View style={{ marginTop: space.sm }}>
            <Choice label="How did you check?" value={method} onChange={setMethod} options={[
                { value: 'portal', label: 'Council portal' }, { value: 'phone', label: 'Phone' }, { value: 'email', label: 'Email' },
                { value: 'letter', label: 'Letter' }, { value: 'in_person', label: 'In person' },
            ]} />
            <Choice label="What did the council say?" value={outcome} onChange={setOutcome} options={[
                { value: 'valid', label: 'Valid' }, { value: 'not_found', label: 'Not on register' }, { value: 'expired', label: 'Expired' }, { value: 'suspended', label: 'Suspended' },
            ]} />
            <Field label="Reference" value={reference} onChangeText={setReference} error={errs.reference}
                placeholder="e.g. HPCZ portal search 17 Oct, or call with registry officer" hint="Enough for someone else to trace the check." />
            <Field label="Note (optional)" value={note} onChangeText={setNote} multiline />
            <Button title="Save council check" onPress={save} busy={busy} disabled={!outcome || reference.trim().length < 3} />
        </View>
    );
}

function DocumentDecision({ c, councilValid, onSaved, onError }: { c: Doc; councilValid: boolean; onSaved: (t: string) => Promise<void>; onError: (t: string) => void }) {
    const [decision, setDecision] = useState<'approved' | 'more_info' | 'rejected' | null>(null);
    const [basis, setBasis] = useState<'council' | 'document' | null>(councilValid ? 'council' : null);
    const [note, setNote] = useState('');
    const [expires, setExpires] = useState(c.expires_on || '');
    const [busy, setBusy] = useState(false);
    const [errs, setErrs] = useState<Record<string, string>>({});
    const licence = c.type === 'practising_licence';
    async function save() {
        setBusy(true); setErrs({});
        try {
            const r = await api<{ message: string }>(`/verification/credentials/${c.id}/review`, { method: 'POST', body: {
                decision, note: note.trim() || undefined, basis: decision === 'approved' && licence ? basis : undefined,
                expires_on: decision === 'approved' && expires && expires !== c.expires_on ? expires : undefined,
            } });
            await onSaved(r.message);
        } catch (e) { const f = formError(e); setErrs(f.fields); onError(f.message); } finally { setBusy(false); }
    }
    return (
        <View style={{ marginTop: space.md }}>
            <Choice label="Decision" value={decision} onChange={setDecision} options={[
                { value: 'approved', label: 'Approve' }, { value: 'more_info', label: 'Ask for more' }, { value: 'rejected', label: 'Reject' },
            ]} />
            {decision === 'approved' && licence ? (
                <>
                    <Choice label="How was it confirmed?" value={basis} onChange={setBasis} options={[
                        { value: 'council', label: 'Confirmed with the council' }, { value: 'document', label: 'I examined the document' },
                    ]} />
                    {basis === 'council' && !councilValid ? <Small muted={false}>Record a council check saying the licence is valid first.</Small> : null}
                    {errs.basis ? <Small muted={false}>{errs.basis}</Small> : null}
                    <DateField label="Expiry date" value={expires} onChange={setExpires} hint="Correct it here if the worker typed it wrong." />
                </>
            ) : null}
            {decision && decision !== 'approved' ? (
                <Field label="Reason (the health worker sees this)" value={note} onChangeText={setNote} multiline error={errs.note}
                    placeholder={decision === 'more_info' ? 'The photo is blurred. Please upload the PDF from the council portal.' : 'This licence belongs to another person.'} />
            ) : null}
            <Button title={decision === 'approved' ? 'Approve' : decision === 'rejected' ? 'Reject' : 'Send back'} kind={decision === 'rejected' ? 'danger' : 'primary'}
                onPress={save} busy={busy}
                disabled={!decision || (decision !== 'approved' && note.trim().length < 3) || (decision === 'approved' && licence && (!basis || (basis === 'council' && !councilValid)))} />
        </View>
    );
}

// ---------- Equipment ----------
function EquipmentReview({ e, onDone }: { e: Equipment; onDone: (text: string, tone?: 'success' | 'danger') => Promise<void> }) {
    const [note, setNote] = useState('');
    const [returning, setReturning] = useState(false);
    const [busy, setBusy] = useState(false);
    async function decide(decision: 'approved' | 'more_info') {
        setBusy(true);
        try {
            const r = await api<{ message: string }>(`/verification/equipment/${e.id}/review`, { method: 'POST', body: { decision, note: note.trim() || undefined } });
            setReturning(false); setNote('');
            await onDone(r.message);
        } catch (err) { await onDone(formError(err).message, 'danger'); } finally { setBusy(false); }
    }
    const path = `/verification/files/equipment/${e.id}`;
    return (
        <Card>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
                <Badge tone={TONE[e.status] || 'neutral'} text={STATUS[e.status] || e.status} />
                {e.level === 'essential' ? <Badge tone="neutral" text="Essential" /> : null}
            </View>
            <Body style={{ fontWeight: '600', marginTop: space.sm }}>{e.item}</Body>
            {e.serial_number ? <Row label="Serial number" value={e.serial_number} /> : null}
            {e.calibration_date ? <Row label="Calibrated" value={formatDate(e.calibration_date)} /> : null}
            {e.expires_on ? <Row label="Valid until" value={formatDate(e.expires_on)} /> : null}
            {e.has_evidence ? <Button title="Open the photo" kind="ghost" onPress={() => openProtected(path, `equipment-${e.id}.jpg`, 'image').catch(() => {})} /> : null}
            {e.status === 'pending' ? (
                returning ? (
                    <>
                        <Field label="Reason (the health worker sees this)" value={note} onChangeText={setNote} />
                        <Button title="Send back" onPress={() => decide('more_info')} busy={busy} disabled={note.trim().length < 3} />
                    </>
                ) : (
                    <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
                        <Button title="Approve" onPress={() => decide('approved')} busy={busy} style={{ flex: 1 }} />
                        <Button title="Ask for more" kind="secondary" onPress={() => setReturning(true)} style={{ flex: 1 }} />
                    </View>
                )
            ) : null}
        </Card>
    );
}

// ---------- Photo ----------
// The photo is compared with the NRC. A first photo is approved with the profile; a new photo from
// an approved health worker is approved or rejected here.
function PhotoReview({ p, onDone }: { p: Detail['profile']; onDone: (text: string, tone?: 'success' | 'danger') => Promise<void> }) {
    const [current, setCurrent] = useState<string | null>(null);
    const [pending, setPending] = useState<string | null>(null);
    const [note, setNote] = useState('');
    const [rejecting, setRejecting] = useState(false);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        const stamp = Date.now();
        if (p.has_photo) loadProtected(`/verification/files/photo/${p.user_id}?which=current&t=${stamp}`, `photo-${p.user_id}-c.jpg`).then(setCurrent).catch(() => setCurrent(null));
        else setCurrent(null);
        if (p.photo_pending) loadProtected(`/verification/files/photo/${p.user_id}?which=pending&t=${stamp}`, `photo-${p.user_id}-p.jpg`).then(setPending).catch(() => setPending(null));
        else setPending(null);
    }, [p.user_id, p.has_photo, p.photo_pending]);
    const approvedProfile = p.verification_status === 'approved';
    async function decide(decision: 'approved' | 'rejected') {
        setBusy(true);
        try {
            const r = await api<{ message: string }>(`/verification/practitioners/${p.user_id}/photo`, { method: 'POST', body: { decision, note: note.trim() || undefined } });
            setRejecting(false); setNote('');
            await onDone(r.message);
        } catch (e) { await onDone(formError(e).message, 'danger'); } finally { setBusy(false); }
    }
    return (
        <Card>
            <View style={{ flexDirection: 'row', gap: space.lg, alignItems: 'center', flexWrap: 'wrap' }}>
                {p.has_photo ? (
                    <View style={{ alignItems: 'center', gap: 4 }}>
                        <PractitionerPhoto name={p.full_name} uri={current} size={96} />
                        <Small>Approved photo</Small>
                    </View>
                ) : null}
                {p.photo_pending ? (
                    <View style={{ alignItems: 'center', gap: 4 }}>
                        <PractitionerPhoto name={p.full_name} uri={pending} size={96} />
                        <Badge tone="warning" text={approvedProfile ? 'New photo to check' : 'Checked with the profile'} />
                    </View>
                ) : null}
                {!p.has_photo && !p.photo_pending ? <Badge tone="danger" text="No photo yet (needed before approval)" /> : null}
            </View>
            {p.photo_pending ? <Small>Compare the face with the NRC photo.</Small> : null}
            {p.photo_pending && approvedProfile ? (
                rejecting ? (
                    <>
                        <Field label="Reason (the health worker sees this)" value={note} onChangeText={setNote} placeholder="Face not clearly visible" />
                        <Button title="Reject the new photo" kind="danger" onPress={() => decide('rejected')} busy={busy} disabled={note.trim().length < 3} />
                    </>
                ) : (
                    <View style={{ flexDirection: 'row', gap: space.sm, marginTop: space.sm }}>
                        <Button title="Approve photo" onPress={() => decide('approved')} busy={busy} style={{ flex: 1 }} />
                        <Button title="Reject" kind="secondary" onPress={() => setRejecting(true)} style={{ flex: 1 }} />
                    </View>
                )
            ) : null}
        </Card>
    );
}

// ---------- The profile ----------
function ProfileDecision({ id, status, onDone }: { id: string; status: string; onDone: (text: string, tone?: 'success' | 'danger') => Promise<void> }) {
    const [decision, setDecision] = useState<'approved' | 'more_info' | 'rejected' | null>(null);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    if (status === 'approved') return <Small>This profile is approved.</Small>;
    async function save() {
        setBusy(true);
        try {
            const r = await api<{ message: string }>(`/verification/practitioners/${id}/review`, { method: 'POST', body: { decision, note: note.trim() || undefined } });
            await onDone(r.message);
        } catch (e) { await onDone(formError(e).message, 'danger'); } finally { setBusy(false); }
    }
    return (
        <View style={{ marginTop: space.sm }}>
            <Small>Approve the profile once the practising licence and the national ID are approved: it confirms this person is who their council registration says.</Small>
            <Choice label="Decision on the profile" value={decision} onChange={setDecision} options={[
                { value: 'approved', label: 'Approve' }, { value: 'more_info', label: 'Ask for more' }, { value: 'rejected', label: 'Reject' },
            ]} />
            {decision && decision !== 'approved' ? <Field label="Reason (the health worker sees this)" value={note} onChangeText={setNote} multiline /> : null}
            <Button title="Save decision" onPress={save} busy={busy} disabled={!decision || (decision !== 'approved' && note.trim().length < 3)} />
        </View>
    );
}
