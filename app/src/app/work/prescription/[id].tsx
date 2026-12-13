// Prescribing from an assessment (the id is the assessment's). Medicines come only from the
// formulary (Zambia Essential Medicines List, standard formulations). The prescription is a
// draft until the prescriber signs it with their password; it then gets its permanent number
// (ZM-RX-YYMMDD-NNNNNN), cannot be changed, appears in the patient's file and can be
// downloaded as a PDF. Any pharmacy on the platform looks it up by that number.
import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { Text, View } from 'react-native';
import { api, FREQUENCY_LABEL, RX_STATUS, rxTone, type Formulation, type FormularyMedicine, type Frequency, type Prescription } from '@/lib/api';
import { saveHtmlPdf } from '@/lib/fileExport';
import { formatDateTime } from '@/lib/format';
import { prescriptionHtml } from '@/lib/prescriptionHtml';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Field, Heading, Loading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { font, space, useColors } from '@/ui/theme';

const FREQS = Object.keys(FREQUENCY_LABEL) as Frequency[];
const PER_DAY: Record<Frequency, number | null> = { OD: 1, BD: 2, TDS: 3, QID: 4, NOCTE: 1, WEEKLY: 1 / 7, STAT: null, PRN: null };
const qtyText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

function suggested(f: Formulation | null, dose: string, freq: Frequency | null, days: string): number | null {
    if (!f || !f.countable || !freq) return null;
    const n = parseFloat(dose.replace(',', '.'));
    if (!(n > 0)) return null;
    if (freq === 'STAT') return Math.ceil(n);
    const d = parseInt(days, 10);
    return PER_DAY[freq] && d > 0 ? Math.ceil(n * PER_DAY[freq]! * d) : null;
}

export default function PrescriptionScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const list = useApi<{ prescriptions: Prescription[] }>(`/prescriptions?encounter_id=${id}`);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger' | 'warning'; text: string } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    if (list.error) return <Screen><Notice tone="danger" text={list.error} /></Screen>;
    if (!list.data) return <Loading />;
    const draft = list.data.prescriptions.find(p => p.status === 'draft') || null;
    const done = list.data.prescriptions.filter(p => p.status !== 'draft');

    async function startDraft() {
        setBusy('start'); setMsg(null);
        try { await api('/prescriptions', { method: 'POST', body: { encounter_id: id } }); await list.reload(); }
        catch (e) { setMsg({ tone: 'danger', text: formError(e).message }); } finally { setBusy(null); }
    }

    return (
        <Screen onRefresh={list.reload} refreshing={list.loading}>
            <Title>Prescription</Title>
            <Small>Medicines from the Zambia Essential Medicines List, in their standard formulations. Signed with your password.</Small>
            <View style={{ height: space.md }} />
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}

            {draft ? <DraftEditor rx={draft} onChanged={list.reload} onMessage={setMsg} />
                : <Button title="Write a prescription" onPress={startDraft} busy={busy === 'start'} />}

            {done.length ? <Heading>Signed prescriptions</Heading> : null}
            {done.map(rx => <SignedPrescription key={rx.id} rx={rx} onChanged={list.reload} onMessage={setMsg} />)}
        </Screen>
    );
}

// ---------- The draft: add medicines, then sign ----------
function DraftEditor({ rx, onChanged, onMessage }: { rx: Prescription; onChanged: () => Promise<void>; onMessage: (m: { tone: 'success' | 'danger' | 'warning'; text: string } | null) => void }) {
    const [q, setQ] = useState('');
    const search = useApi<{ medicines: FormularyMedicine[] }>(q.trim().length >= 2 ? `/reference/formulary?q=${encodeURIComponent(q.trim())}` : null);
    const [pick, setPick] = useState<{ m: FormularyMedicine; f: Formulation } | null>(null);
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [errs, setErrs] = useState<Record<string, string>>({});

    async function remove(itemId: number) {
        setBusy('rm' + itemId);
        try { await api(`/prescriptions/${rx.id}/items/${itemId}`, { method: 'DELETE' }); await onChanged(); }
        catch (e) { onMessage({ tone: 'danger', text: formError(e).message }); } finally { setBusy(null); }
    }
    async function sign() {
        setBusy('sign'); setErrs({}); onMessage(null);
        try {
            const r = await api<{ message: string }>(`/prescriptions/${rx.id}/sign`, { method: 'POST', body: { password } });
            setPassword('');
            onMessage({ tone: 'success', text: r.message });
            await onChanged();
        } catch (e) { const fe = formError(e); setErrs(fe.fields); onMessage({ tone: 'danger', text: fe.message }); } finally { setBusy(null); }
    }
    async function discard() {
        setBusy('discard');
        try { await api(`/prescriptions/${rx.id}`, { method: 'DELETE' }); await onChanged(); }
        catch (e) { onMessage({ tone: 'danger', text: formError(e).message }); } finally { setBusy(null); }
    }

    return (
        <>
            <Badge tone="warning" text="Draft: not valid until signed" />
            <Heading>Medicines ({rx.items.length})</Heading>
            {rx.items.length === 0 ? <Small>No medicines yet. Search the formulary below.</Small> : null}
            {rx.items.map((i, n) => (
                <Card key={i.id}>
                    <Body style={{ fontWeight: '600' }}>{n + 1}. {i.medicine}</Body>
                    <Small muted={false}>{i.dosage_form} {i.strength} · {i.route}{i.controlled ? ' · Controlled medicine' : ''}</Small>
                    <Body>{i.dose} {FREQUENCY_LABEL[i.frequency]}{i.duration_days ? ` for ${i.duration_days} days` : ''} · Quantity {qtyText(i.quantity)} {i.unit}</Body>
                    {i.instructions ? <Small>{i.instructions}</Small> : null}
                    <Button title="Remove" kind="ghost" onPress={() => remove(i.id)} busy={busy === 'rm' + i.id} />
                </Card>
            ))}

            <Heading>Add a medicine</Heading>
            <Card>
                {pick ? (
                    <AddItem rxId={rx.id} pick={pick} onCancel={() => setPick(null)}
                        onAdded={async () => { setPick(null); setQ(''); await onChanged(); }} />
                ) : (
                    <>
                        <Field label="Search the formulary" value={q} onChangeText={setQ} placeholder="Medicine or class, e.g. amoxicillin, antimalarials" autoCapitalize="none" />
                        {search.loading ? <Small>Searching …</Small> : null}
                        {search.data && !search.data.medicines.length ? <Small>Not in the formulary. Check the spelling or search by class.</Small> : null}
                        {search.data?.medicines.map(m => (
                            <View key={m.id} style={{ marginBottom: space.md }}>
                                <Body style={{ fontWeight: '600' }}>{m.name}</Body>
                                <Small>{m.category}{m.controlled ? ' · Controlled medicine' : ''}</Small>
                                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs }}>
                                    {m.formulations.map(f => (
                                        <Button key={f.id} title={`${f.dosage_form} ${f.strength}`} kind="secondary" onPress={() => setPick({ m, f })} />
                                    ))}
                                </View>
                            </View>
                        ))}
                    </>
                )}
            </Card>

            <Heading>Sign</Heading>
            <Card>
                <Small>Signing gives the prescription its number and locks it. It then appears in the patient's file, and any pharmacy on the platform can dispense it.</Small>
                <View style={{ height: space.sm }} />
                <Field label="Your password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" error={errs.password} />
                <Button title="Sign the prescription" onPress={sign} busy={busy === 'sign'} disabled={!rx.items.length || !password} />
                <View style={{ height: space.sm }} />
                <Button title="Discard this draft" kind="ghost" onPress={discard} busy={busy === 'discard'} />
            </Card>
        </>
    );
}

function AddItem({ rxId, pick, onAdded, onCancel }: { rxId: string; pick: { m: FormularyMedicine; f: Formulation }; onAdded: () => Promise<void>; onCancel: () => void }) {
    const [dose, setDose] = useState('');
    const [freq, setFreq] = useState<Frequency | null>(null);
    const [days, setDays] = useState('');
    const [quantity, setQuantity] = useState('');
    const [instructions, setInstructions] = useState('');
    const [errs, setErrs] = useState<Record<string, string>>({});
    const [err, setErr] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const auto = suggested(pick.f, dose, freq, days);
    const needsDays = freq !== null && freq !== 'STAT' && freq !== 'PRN';

    async function add() {
        setBusy(true); setErrs({}); setErr(null);
        try {
            await api(`/prescriptions/${rxId}/items`, { method: 'POST', body: {
                formulation_id: pick.f.id, dose: dose.trim(), frequency: freq,
                duration_days: needsDays && days ? Number(days) : undefined,
                quantity: quantity.trim() ? Number(quantity.replace(',', '.')) : undefined,
                instructions: instructions.trim() || undefined,
            } });
            await onAdded();
        } catch (e) { const fe = formError(e); setErrs(fe.fields); setErr(fe.message); } finally { setBusy(false); }
    }

    return (
        <View>
            <Body style={{ fontWeight: '600' }}>{pick.m.name}</Body>
            <Small muted={false}>{pick.f.dosage_form} {pick.f.strength} · {pick.f.route} · counted in {pick.f.unit}s</Small>
            {pick.m.controlled ? <Notice tone="warning" text="Controlled medicine: the pharmacy records it in the controlled-drugs register." /> : null}
            <View style={{ height: space.sm }} />
            <Field label="Dose" value={dose} onChangeText={setDose} placeholder={pick.f.countable ? `e.g. 1 (${pick.f.unit})` : 'e.g. 5 mL, 1 g'} error={errs.dose} />
            <Choice label="How often" value={freq} onChange={setFreq} options={FREQS.map(f => ({ value: f, label: `${f} · ${FREQUENCY_LABEL[f]}` }))} />
            {errs.frequency ? <Small muted={false}>{errs.frequency}</Small> : null}
            {needsDays ? <Field label="For how many days" value={days} onChangeText={setDays} keyboardType="number-pad" error={errs.duration_days} /> : null}
            <Field label={`Quantity to give (${pick.f.unit}s)`} value={quantity} onChangeText={setQuantity} keyboardType="decimal-pad" error={errs.quantity}
                placeholder={auto ? String(auto) : undefined} hint={auto ? `Worked out: ${auto}. Leave empty to use it.` : pick.f.countable ? undefined : 'How many bottles, vials, tubes …'} />
            <Field label="Instructions to the patient (optional)" value={instructions} onChangeText={setInstructions} placeholder="e.g. after meals; complete the course" />
            {err ? <Notice tone="danger" text={[err, ...Object.values(errs)].join(' ')} /> : null}
            <Button title="Add to the prescription" onPress={add} busy={busy} disabled={!dose.trim() || !freq} />
            <View style={{ height: space.sm }} />
            <Button title="Choose another medicine" kind="ghost" onPress={onCancel} />
        </View>
    );
}

// ---------- A signed prescription: number, status, download, cancel ----------
function SignedPrescription({ rx, onChanged, onMessage }: { rx: Prescription; onChanged: () => Promise<void>; onMessage: (m: { tone: 'success' | 'danger' | 'warning'; text: string } | null) => void }) {
    const c = useColors();
    const [cancelling, setCancelling] = useState(false);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    async function cancel() {
        setBusy(true);
        try { const r = await api<{ message: string }>(`/prescriptions/${rx.id}/cancel`, { method: 'POST', body: { reason } }); onMessage({ tone: 'success', text: r.message }); setCancelling(false); await onChanged(); }
        catch (e) { const fe = formError(e); onMessage({ tone: 'danger', text: [fe.message, ...Object.values(fe.fields)].join(' ') }); } finally { setBusy(false); }
    }
    return (
        <Card>
            <Text selectable style={{ fontFamily: 'monospace', fontSize: font.title, fontWeight: '700', color: c.text }}>{rx.rx_number}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginVertical: space.sm }}>
                <Badge tone={rxTone(rx.status)} text={RX_STATUS[rx.status]} />
            </View>
            <Row label="Signed" value={rx.signed_at ? formatDateTime(rx.signed_at) : '—'} />
            {rx.items.map((i, n) => (
                <Small key={i.id} muted={false}>{n + 1}. {i.medicine} {i.strength} · {i.dose} {i.frequency}{i.duration_days ? ` × ${i.duration_days} d` : ''} · {qtyText(i.quantity)} {i.unit}{i.dispensed_quantity ? ` (given ${qtyText(i.dispensed_quantity)})` : ''}</Small>
            ))}
            {rx.status === 'cancelled' ? <Small>Cancelled: {rx.cancel_reason}</Small> : null}
            <View style={{ height: space.sm }} />
            <Button title="Download PDF" kind="secondary" onPress={() => saveHtmlPdf(prescriptionHtml(rx), rx.rx_number || 'prescription', 'Save or send the prescription')} />
            {rx.status === 'signed' && !cancelling ? <Button title="Cancel this prescription" kind="ghost" onPress={() => setCancelling(true)} /> : null}
            {cancelling ? (
                <View style={{ marginTop: space.sm }}>
                    <Field label="Why cancel?" value={reason} onChangeText={setReason} placeholder="e.g. wrong medicine; write a new prescription" />
                    <Button title="Cancel the prescription" kind="danger" onPress={cancel} busy={busy} disabled={reason.trim().length < 5} />
                </View>
            ) : null}
        </Card>
    );
}
