// Dispensing, for pharmacists and pharmacy technologists. Enter the prescription number the
// patient shows (ZM-RX-...), check the prescription, do the four checks, record what was given
// (batch and expiry; the register entry for controlled medicines), and sign with your password.
// Part of a prescription can be given now and the rest later on the same number.
import { useState } from 'react';
import { View } from 'react-native';
import { api, RX_STATUS, rxTone, type Dispensing, type Prescription } from '@/lib/api';
import { saveHtmlPdf } from '@/lib/fileExport';
import { formatDateTime } from '@/lib/format';
import { dispensingHtml, prescriptionHtml } from '@/lib/prescriptionHtml';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Check, Choice, Field, Heading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { DateField } from '@/ui/DateField';
import { space } from '@/ui/theme';

type Loaded = { prescription: Prescription; outcomes: Record<string, string>; checks: Record<string, string>; counselling: Record<string, string> };
type Line = { outcome: string | null; quantity: string; batch_number: string; expiry_date: string; substitute: string; controlled_register_ref: string };
const qtyText = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

export default function Pharmacy() {
    const recent = useApi<{ dispensings: { id: string; dispensing_number: string; dispensed_at: string; rx_number: string; status: Prescription['status']; patient_name: string; patient_number: string }[] }>('/pharmacy/dispensings');
    const [number, setNumber] = useState('');
    const [data, setData] = useState<Loaded | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger' | 'warning'; text: string } | null>(null);
    const [lastDispensing, setLastDispensing] = useState<Dispensing | null>(null);

    async function find(n = number) {
        setBusy('find'); setMsg(null); setData(null); setLastDispensing(null);
        try { setData(await api<Loaded>(`/pharmacy/prescriptions/${encodeURIComponent(n.trim().toUpperCase())}`)); }
        catch (e) { setMsg({ tone: 'danger', text: formError(e).message }); } finally { setBusy(null); }
    }

    return (
        <Screen onRefresh={recent.reload} refreshing={recent.loading}>
            <Title>Dispense a prescription</Title>
            {recent.error ? <Notice tone="danger" text={recent.error} /> : null}
            <Card>
                <Field label="Prescription number" value={number} onChangeText={setNumber} autoCapitalize="characters" placeholder="ZM-RX-261017-000123"
                    hint="The patient shows it on their phone or on the printed prescription." />
                <Button title="Find" onPress={() => find()} busy={busy === 'find'} disabled={number.trim().length < 10} />
            </Card>
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}
            {data ? <Dispense key={`${data.prescription.status}-${data.prescription.dispensings.length}`} data={data} onDone={async (text, d, rx) => {
                setMsg({ tone: 'success', text }); setLastDispensing(d); setData({ ...data, prescription: rx }); await recent.reload();
            }} onError={t => setMsg({ tone: 'danger', text: t })} /> : null}
            {data && lastDispensing ? (
                <Button title={`Download dispensing record ${lastDispensing.dispensing_number}`} kind="secondary"
                    onPress={() => saveHtmlPdf(dispensingHtml(data.prescription, lastDispensing), lastDispensing.dispensing_number, 'Save or send the dispensing record')} />
            ) : null}

            <Heading>Dispensed recently</Heading>
            {recent.data && !recent.data.dispensings.length ? <Small>Nothing yet.</Small> : null}
            {recent.data?.dispensings.map(d => (
                <Card key={d.id} onPress={() => { setNumber(d.rx_number); void find(d.rx_number); }}>
                    <Body style={{ fontWeight: '600' }}>{d.dispensing_number}</Body>
                    <Small>{formatDateTime(d.dispensed_at)} · {d.patient_name} ({d.patient_number}) · {d.rx_number}</Small>
                    <Badge tone={rxTone(d.status)} text={RX_STATUS[d.status]} />
                </Card>
            ))}
        </Screen>
    );
}

function Dispense({ data, onDone, onError }: { data: Loaded; onDone: (text: string, d: Dispensing, rx: Prescription) => Promise<void>; onError: (t: string) => void }) {
    const rx = data.prescription;
    const open = rx.status === 'signed' || rx.status === 'partially_dispensed';
    const pending = rx.items.filter(i => i.remaining_quantity > 0);
    const [checks, setChecks] = useState<Record<string, boolean>>({});
    const [counselling, setCounselling] = useState<string[]>([]);
    const [lines, setLines] = useState<Record<number, Line>>(() => Object.fromEntries(pending.map(i => [i.id, {
        outcome: null, quantity: qtyText(i.remaining_quantity), batch_number: '', expiry_date: '', substitute: '', controlled_register_ref: '',
    }])));
    const [notes, setNotes] = useState('');
    const [password, setPassword] = useState('');
    const [busy, setBusy] = useState(false);
    const [errs, setErrs] = useState<Record<string, string>>({});
    const set = (id: number, k: keyof Line) => (v: string | null) => setLines(x => ({ ...x, [id]: { ...x[id], [k]: v ?? '' } }));
    const chosen = pending.filter(i => lines[i.id]?.outcome);

    async function submit() {
        setBusy(true); setErrs({});
        try {
            const r = await api<{ message: string; prescription: Prescription; dispensing_number: string }>(`/pharmacy/prescriptions/${rx.rx_number}/dispense`, { method: 'POST', body: {
                password, checks, counselling, notes: notes.trim() || undefined,
                items: chosen.map(i => {
                    const l = lines[i.id];
                    return { item_id: i.id, outcome: l.outcome, quantity: l.outcome === 'out_of_stock' ? 0 : Number(l.quantity.replace(',', '.')),
                        batch_number: l.batch_number, expiry_date: l.expiry_date, substitute: l.substitute || undefined, controlled_register_ref: l.controlled_register_ref || undefined };
                }),
            } });
            const d = r.prescription.dispensings.find(x => x.dispensing_number === r.dispensing_number)!;
            setPassword('');
            await onDone(r.message, d, r.prescription);
        } catch (e) {
            const fe = formError(e); setErrs(fe.fields);
            onError([fe.message, ...Object.values(fe.fields)].join(' '));
        } finally { setBusy(false); }
    }

    return (
        <>
            <Card>
                <Body style={{ fontWeight: '700' }}>{rx.rx_number}</Body>
                <Badge tone={rxTone(rx.status)} text={RX_STATUS[rx.status]} />
                <View style={{ height: space.sm }} />
                <Row label="Patient" value={`${rx.patient_name} · ${rx.patient_number} · ${rx.patient_age ?? '—'} years · ${rx.patient_sex}`} />
                <Row label="Allergies" value={rx.patient_allergies || 'None recorded'} />
                <Row label="Prescriber" value={`${rx.prescriber_name} (${rx.prescriber_cadre}, ${rx.prescriber_regulator} ${rx.prescriber_registration || ''})`} />
                <Row label="Signed" value={rx.signed_at ? formatDateTime(rx.signed_at) : '—'} />
                <Row label="Diagnosis" value={rx.diagnoses.map(d => d.text).filter(Boolean).join('; ') || '—'} />
                {rx.status === 'cancelled' ? <Notice tone="danger" text={`Cancelled by the prescriber: ${rx.cancel_reason}`} /> : null}
                <Button title="Download the prescription" kind="ghost" onPress={() => saveHtmlPdf(prescriptionHtml(rx), rx.rx_number || 'prescription')} />
            </Card>

            <Heading>Medicines</Heading>
            {rx.items.map(i => (
                <Card key={i.id}>
                    <Body style={{ fontWeight: '600' }}>{i.medicine} {i.dosage_form} {i.strength}</Body>
                    {i.controlled ? <Badge tone="warning" text="Controlled medicine" /> : null}
                    <Small muted={false}>{i.dose} {i.frequency_label}{i.duration_days ? ` for ${i.duration_days} days` : ''} · prescribed {qtyText(i.quantity)} {i.unit}</Small>
                    {i.instructions ? <Small>{i.instructions}</Small> : null}
                    <Small>Already given: {qtyText(i.dispensed_quantity)} · left: {qtyText(i.remaining_quantity)}</Small>
                    {open && i.remaining_quantity > 0 && lines[i.id] ? (
                        <View style={{ marginTop: space.sm }}>
                            <Choice label="What happened" value={lines[i.id].outcome} onChange={set(i.id, 'outcome')}
                                options={Object.entries(data.outcomes).map(([value, label]) => ({ value, label }))} />
                            {lines[i.id].outcome && lines[i.id].outcome !== 'out_of_stock' ? (
                                <>
                                    <Field label={`Quantity given (${i.unit}s)`} value={lines[i.id].quantity} onChangeText={set(i.id, 'quantity')} keyboardType="decimal-pad" />
                                    <Field label="Batch number" value={lines[i.id].batch_number} onChangeText={set(i.id, 'batch_number')} autoCapitalize="characters" />
                                    <DateField label="Expiry date" value={lines[i.id].expiry_date} onChange={set(i.id, 'expiry_date')} />
                                    {lines[i.id].outcome === 'substituted' ? <Field label="Given instead (generic and strength)" value={lines[i.id].substitute} onChangeText={set(i.id, 'substitute')} /> : null}
                                    {i.controlled ? <Field label="Controlled-drugs register entry" value={lines[i.id].controlled_register_ref} onChangeText={set(i.id, 'controlled_register_ref')} /> : null}
                                </>
                            ) : null}
                        </View>
                    ) : null}
                </Card>
            ))}

            {open ? (
                <>
                    <Heading>Pharmacist checks</Heading>
                    <Card>
                        {Object.entries(data.checks).map(([k, l]) => <Check key={k} label={l} checked={!!checks[k]} onChange={on => setChecks(x => ({ ...x, [k]: on }))} />)}
                        {errs.checks ? <Small muted={false}>{errs.checks}</Small> : null}
                    </Card>
                    <Heading>Counselling given</Heading>
                    <Card>
                        {Object.entries(data.counselling).map(([k, l]) => <Check key={k} label={l} checked={counselling.includes(k)}
                            onChange={on => setCounselling(x => (on ? [...x, k] : x.filter(y => y !== k)))} />)}
                        <Field label="Notes (optional)" value={notes} onChangeText={setNotes} multiline />
                    </Card>
                    <Heading>Sign</Heading>
                    <Card>
                        <Field label="Your password" value={password} onChangeText={setPassword} secureTextEntry autoCapitalize="none" error={errs.password} />
                        <Button title={`Dispense ${chosen.length} medicine${chosen.length === 1 ? '' : 's'}`} onPress={submit} busy={busy}
                            disabled={!password || !chosen.length || Object.keys(data.checks).some(k => !checks[k])} />
                        <Small>Medicines without an outcome stay on the prescription for later.</Small>
                    </Card>
                </>
            ) : null}

            {rx.dispensings.length ? <Heading>Dispensing records</Heading> : null}
            {rx.dispensings.map(d => (
                <Card key={d.id}>
                    <Body style={{ fontWeight: '600' }}>{d.dispensing_number}</Body>
                    <Small>{formatDateTime(d.dispensed_at)} · {d.pharmacist_name}</Small>
                    <Button title="Download" kind="ghost" onPress={() => saveHtmlPdf(dispensingHtml(rx, d), d.dispensing_number)} />
                </Card>
            ))}
        </>
    );
}
