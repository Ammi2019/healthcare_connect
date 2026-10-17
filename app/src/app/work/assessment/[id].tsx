// The OPD Patient Record Card, filled in by the health worker during the visit.
// Adult card from 15 years, paediatric card under 15. Same sections, in the same order, as the
// paper card (without its letterhead):
//   record no., date, time of registration -> observations/vitals -> patient details ->
//   medical history -> on examination -> provisional diagnosis -> laboratory investigations ->
//   management -> diagnosis box -> staff and signature.
// Children are also triaged with WHO ETAT. Programme modules (Under Five, Antenatal ...) add
// their own fields after the examination. Nothing changes after signing.
import { useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';
import { api, type Encounter } from '@/lib/api';
import { formatDate, formatDateTime } from '@/lib/format';
import { cardTitle, IMMUNISATIONS, OUTCOME, PATIENT_DETAILS, RDT, diagnosisText, observationLines, type CardType } from '@/lib/recordCard';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Check, Choice, Field, Heading, Loading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { DateField } from '@/ui/DateField';
import { space } from '@/ui/theme';

type ModuleField = { key: string; label: string; type: 'text' | 'number' | 'integer' | 'boolean' | 'date' | 'choice' | 'multi'; options?: string[]; unit?: string; required?: boolean };
type Loaded = {
    encounter: Encounter & {
        status: 'draft' | 'signed'; created_at: string; module_code: string; module_name: string; patient_sex: string;
        triage: (Encounter['triage'] & { avpu?: string; [k: string]: unknown }) | null;
    };
    module_fields: ModuleField[];
    card: CardType;
    patient: { full_name: string; patient_number: string; sex: string; date_of_birth: string | null; age_years: number | null };
    staff: { name: string; cadre: string };
    etat: { emergency: Record<string, string>; priority: Record<string, string> };
};
type Med = { drug: string; dose: string; frequency: string; duration: string };
type Test = { test: string; result: string };

const label = (k: string) => k.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const str = (v: unknown) => (v === null || v === undefined ? '' : String(v));

export default function RecordCard() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const { data, error, reload } = useApi<Loaded>(`/encounters/${id}`);
    const [f, setF] = useState<Record<string, string>>({});
    const [details, setDetails] = useState<Record<string, string>>({});
    const [outcome, setOutcome] = useState<Record<string, string>>({});
    const [imms, setImms] = useState<string[]>([]);
    const [tests, setTests] = useState<Test[]>([]);
    const [meds, setMeds] = useState<Med[]>([]);
    const [moduleData, setModuleData] = useState<Record<string, unknown>>({});
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger' | 'warning'; text: string } | null>(null);
    const [missing, setMissing] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [loadedId, setLoadedId] = useState<string | null>(null);

    // Fill the form once from the saved draft
    useEffect(() => {
        if (!data || loadedId === data.encounter.id) return;
        const e = data.encounter, h = e.histories || {};
        setF({
            presenting_complaint: str(e.presenting_complaint), history_of_complaint: str(e.history_of_complaint), systems_review: str(e.systems_review),
            lmp: str(h.obs_gynae?.lmp), birth_history: str(h.paediatric?.birth_history),
            past_medical: str(h.past_medical), drug_history: str(h.drug_history), family_history: str(h.family_history), social_history: str(h.social_history),
            examination_notes: str(e.examination_notes), plan: str(e.plan), follow_up_on: str(e.follow_up_on),
        });
        setDetails({ ...(e.patient_details || {}) });
        setOutcome({ ...(e.outcome || {}) });
        setImms(Array.isArray(h.paediatric?.immunisations) ? h.paediatric.immunisations : []);
        setTests((e.investigations || []).map(t => ({ test: t.test, result: t.result || '' })));
        setMeds((e.medications || []).map(m => ({ drug: m.drug, dose: m.dose || '', frequency: m.frequency || '', duration: m.duration || '' })));
        setModuleData({ ...(e.module_data || {}) });
        setLoadedId(e.id);
    }, [data, loadedId]);

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data || loadedId !== data.encounter.id) return <Loading />;
    const e = data.encounter, card = data.card, p = data.patient;
    const signed = e.status === 'signed';
    const female = p.sex === 'female';
    const set = (k: string) => (v: string) => setF(x => ({ ...x, [k]: v }));

    function body() {
        const histories: Record<string, unknown> = {
            past_medical: f.past_medical, drug_history: f.drug_history, family_history: f.family_history,
        };
        if (e.histories?.allergies) histories.allergies = e.histories.allergies;
        if (card === 'adult') {
            histories.social_history = f.social_history;
            if (female) histories.obs_gynae = { ...(e.histories?.obs_gynae || {}), lmp: f.lmp };
        } else {
            histories.paediatric = { ...(e.histories?.paediatric || {}), birth_history: f.birth_history, immunisations: imms };
        }
        const out: Record<string, unknown> = {
            patient_details: details, presenting_complaint: f.presenting_complaint, history_of_complaint: f.history_of_complaint,
            systems_review: f.systems_review, histories, examination_notes: f.examination_notes, plan: f.plan,
            follow_up_on: f.follow_up_on || null, outcome,
            investigations: tests.filter(t => t.test.trim()).map(t => ({ test: t.test.trim(), result: t.result.trim() || null, status: t.result.trim() ? 'result_available' : 'requested' })),
            medications: meds.filter(m => m.drug.trim()),
        };
        if (data!.module_fields.length) out.module_data = moduleData;
        return out;
    }

    async function save(quiet = false) {
        setBusy('save'); setMsg(null);
        try {
            await api(`/encounters/${id}`, { method: 'PUT', body: body() });
            if (!quiet) setMsg({ tone: 'success', text: 'Saved.' });
            return true;
        } catch (err) {
            const fe = formError(err);
            setMsg({ tone: 'danger', text: [fe.message, ...Object.values(fe.fields)].join(' ') });
            return false;
        } finally { setBusy(null); }
    }

    async function sign() {
        if (!(await save(true))) return;
        setBusy('sign'); setMissing({});
        try {
            const r = await api<{ message: string }>(`/encounters/${id}/sign`, { method: 'POST' });
            setMsg({ tone: 'success', text: r.message });
            await reload(); setLoadedId(null);
        } catch (err) {
            const fe = formError(err);
            setMissing(fe.fields);
            setMsg({ tone: 'warning', text: `${fe.message} ${Object.values(fe.fields).join(' ')}` });
        } finally { setBusy(null); }
    }

    const latest = e.vitals[e.vitals.length - 1];

    return (
        <Screen onRefresh={signed ? reload : undefined}>
            <Badge tone={signed ? 'success' : 'warning'} text={signed ? `Signed ${formatDateTime(e.signed_at!)}` : 'Draft'} />
            <Title>{cardTitle(card)}</Title>
            <Card>
                <Row label="Record no." value={p.patient_number} />
                <Row label="Date" value={formatDateTime(e.created_at).split(', ')[0]} />
                <Row label="Time of registration" value={formatDateTime(e.created_at).split(', ').pop() || ''} />
                {e.module_code !== 'opd' ? <Row label="Service" value={e.module_name} /> : null}
            </Card>
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}

            {/* ---- Observations/vitals ---- */}
            <Heading>Observations/vitals</Heading>
            <Card>
                {observationLines(latest).map(([l, v]) => <Row key={l} label={l} value={v} />)}
                {latest ? <Small>Recorded {formatDateTime(latest.recorded_at)}{e.vitals.length > 1 ? ` (${e.vitals.length} sets)` : ''}</Small> : <Small>Not recorded yet.</Small>}
                {missing.vitals ? <Small muted={false}>{missing.vitals}</Small> : null}
                {!signed ? <VitalsForm id={id} onSaved={async t => { setMsg({ tone: 'success', text: t }); await reload(); }} /> : null}
            </Card>

            {/* ---- WHO ETAT for children ---- */}
            {card === 'paediatric' ? (
                <>
                    <Heading>Emergency triage (WHO ETAT)</Heading>
                    <TriageForm id={id} triage={e.triage} etat={data.etat} signed={signed} missing={missing.triage}
                        onSaved={async t => { setMsg({ tone: t.startsWith('EMERGENCY') ? 'danger' : 'success', text: t }); await reload(); }} />
                </>
            ) : null}

            {/* ---- Patient details ---- */}
            <Heading>Patient details</Heading>
            <Card>
                <Row label="Name" value={p.full_name} />
                <Row label="Age" value={p.age_years !== null ? `${p.age_years} years` : '—'} />
                <Row label="Sex" value={label(p.sex)} />
                <View style={{ height: space.sm }} />
                {PATIENT_DETAILS.map(([k, l]) => (
                    <Field key={k} label={l} value={details[k] || ''} editable={!signed} onChangeText={t => setDetails(d => ({ ...d, [k]: t }))} />
                ))}
            </Card>

            {/* ---- Medical history ---- */}
            <Heading>Medical history</Heading>
            <Card>
                <Field label="Chief complaints" value={f.presenting_complaint} onChangeText={set('presenting_complaint')} multiline editable={!signed} error={missing.presenting_complaint} />
                <Field label="History of presenting complaints" value={f.history_of_complaint} onChangeText={set('history_of_complaint')} multiline editable={!signed} />
                <Field label="Review of systems" hint="CVS, RS, GIT, GUT, MS and CNS: give only relevant history." value={f.systems_review} onChangeText={set('systems_review')} multiline editable={!signed} />
                {card === 'adult' && female ? (
                    signed ? <Row label="LMP" value={f.lmp ? formatDate(f.lmp) : '—'} /> : <DateField label="LMP" value={f.lmp} onChange={set('lmp')} />
                ) : null}
                {card === 'paediatric' ? (
                    <>
                        <Field label="Birth/neonatal history" value={f.birth_history} onChangeText={set('birth_history')} multiline editable={!signed} />
                        <Body style={{ fontWeight: '600', marginBottom: space.xs }}>Immunisation history (tick as appropriate)</Body>
                        {IMMUNISATIONS.map(([k, l]) => (
                            <Check key={k} label={l} checked={imms.includes(k)} disabled={signed}
                                onChange={on => setImms(x => (on ? [...x, k] : x.filter(y => y !== k)))} />
                        ))}
                        <View style={{ height: space.md }} />
                    </>
                ) : null}
                <Field label="Past medical history" value={f.past_medical} onChangeText={set('past_medical')} multiline editable={!signed} />
                <Field label="Drug history" value={f.drug_history} onChangeText={set('drug_history')} multiline editable={!signed} />
                <Field label="Family history" value={f.family_history} onChangeText={set('family_history')} multiline editable={!signed} />
                {card === 'adult' ? <Field label="Social history" value={f.social_history} onChangeText={set('social_history')} multiline editable={!signed} /> : null}
            </Card>

            {/* ---- On examination ---- */}
            <Heading>On examination</Heading>
            <Card>
                <Field label="Findings" value={f.examination_notes} onChangeText={set('examination_notes')} multiline editable={!signed} error={missing.examination} />
            </Card>

            {/* ---- Programme module fields ---- */}
            {data.module_fields.length ? (
                <>
                    <Heading>{e.module_name}</Heading>
                    <Card>
                        {data.module_fields.map(mf => (
                            <ModuleInput key={mf.key} f={mf} value={moduleData[mf.key]} disabled={signed} error={missing[`module_data.${mf.key}`]}
                                onChange={val => setModuleData(d => ({ ...d, [mf.key]: val }))} />
                        ))}
                    </Card>
                </>
            ) : null}

            {/* ---- Provisional diagnosis ---- */}
            <Heading>Provisional diagnosis</Heading>
            <Card>
                {e.diagnoses.length === 0 ? <Small>None yet.</Small> : null}
                {e.diagnoses.map(d => (
                    <View key={d.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm }}>
                        <Body style={{ flex: 1, fontWeight: d.is_primary ? '600' : '400' }}>{diagnosisText(d)}{d.is_primary ? ' (OPD diagnosis)' : ''}</Body>
                        {!signed ? <Button title="Remove" kind="ghost" onPress={async () => {
                            try { await api(`/encounters/${id}/diagnoses/${d.id}`, { method: 'DELETE' }); await reload(); }
                            catch (err) { setMsg({ tone: 'danger', text: formError(err).message }); }
                        }} /> : null}
                    </View>
                ))}
                {missing.diagnoses ? <Small muted={false}>{missing.diagnoses}</Small> : null}
                {!signed ? <DiagnosisForm id={id} first={e.diagnoses.length === 0} onSaved={reload} onError={t => setMsg({ tone: 'danger', text: t })} /> : null}
            </Card>

            {/* ---- Laboratory investigations ---- */}
            <Heading>Laboratory investigations</Heading>
            <Card>
                {tests.map((t, i) => (
                    <View key={i} style={{ marginBottom: space.sm }}>
                        <Field label={`Test ${i + 1}`} value={t.test} editable={!signed} placeholder="e.g. Malaria RDT, FBC, urinalysis"
                            onChangeText={v => setTests(x => x.map((y, j) => (j === i ? { ...y, test: v } : y)))} />
                        <Field label="Result (if back)" value={t.result} editable={!signed}
                            onChangeText={v => setTests(x => x.map((y, j) => (j === i ? { ...y, result: v } : y)))} />
                    </View>
                ))}
                {tests.length === 0 ? <Small>None requested.</Small> : null}
                {!signed ? <Button title="Add a test" kind="ghost" onPress={() => setTests(x => [...x, { test: '', result: '' }])} /> : null}
            </Card>

            {/* ---- Management ---- */}
            <Heading>Management</Heading>
            <Card>
                <Field label="Management" value={f.plan} onChangeText={set('plan')} multiline editable={!signed} error={missing.plan}
                    placeholder="Treatment given, advice, review" />
                {meds.map((m, i) => (
                    <View key={i} style={{ marginBottom: space.sm }}>
                        <Field label={`Medicine ${i + 1}`} value={m.drug} editable={!signed} onChangeText={v => setMeds(x => x.map((y, j) => (j === i ? { ...y, drug: v } : y)))} />
                        <View style={{ flexDirection: 'row', gap: space.sm }}>
                            <View style={{ flex: 1 }}><Field label="Dose" value={m.dose} editable={!signed} onChangeText={v => setMeds(x => x.map((y, j) => (j === i ? { ...y, dose: v } : y)))} /></View>
                            <View style={{ flex: 1 }}><Field label="How often" value={m.frequency} editable={!signed} placeholder="TDS" onChangeText={v => setMeds(x => x.map((y, j) => (j === i ? { ...y, frequency: v } : y)))} /></View>
                            <View style={{ flex: 1 }}><Field label="How long" value={m.duration} editable={!signed} placeholder="5 days" onChangeText={v => setMeds(x => x.map((y, j) => (j === i ? { ...y, duration: v } : y)))} /></View>
                        </View>
                    </View>
                ))}
                {!signed ? <Button title="Add a medicine" kind="ghost" onPress={() => setMeds(x => [...x, { drug: '', dose: '', frequency: '', duration: '' }])} /> : null}
                {signed ? <Row label="Review" value={f.follow_up_on ? formatDate(f.follow_up_on) : '—'} />
                    : <DateField label="Review date (optional)" value={f.follow_up_on} onChange={set('follow_up_on')} />}
            </Card>

            {/* ---- The card's diagnosis box ---- */}
            <Heading>Diagnosis</Heading>
            <Card>
                <Row label="OPD diagnosis" value={(() => { const d = e.diagnoses.find(x => x.is_primary) || e.diagnoses[0]; return d ? diagnosisText(d) : '—'; })()} />
                <View style={{ height: space.sm }} />
                {OUTCOME.map(([k, l]) => (
                    <Field key={k} label={l} value={outcome[k] || ''} editable={!signed} onChangeText={t => setOutcome(o => ({ ...o, [k]: t }))} />
                ))}
            </Card>

            {/* ---- Staff and signature ---- */}
            <Heading>Staff</Heading>
            <Card>
                <Row label="Staff" value={`${data.staff.name} (${data.staff.cadre})`} />
                <Row label="Signed" value={signed ? formatDateTime(e.signed_at!) : 'Not yet'} />
            </Card>
            {!signed ? (
                <View style={{ gap: space.sm }}>
                    <Button title="Save draft" kind="secondary" onPress={() => save()} busy={busy === 'save'} />
                    <Button title="Sign the record" onPress={sign} busy={busy === 'sign'} />
                    <Small>Once signed the record cannot be changed. It appears in the patient's file straight away.</Small>
                </View>
            ) : (
                <Button title="Back to the booking" kind="secondary" onPress={() => router.back()} />
            )}
        </Screen>
    );
}

// ---------- Observations ----------
function VitalsForm({ id, onSaved }: { id: string; onSaved: (t: string) => Promise<void> }) {
    const [v, setV] = useState<Record<string, string>>({});
    const [glucoseTest, setGlucoseTest] = useState<'rbs' | 'fbs'>('rbs');
    const [rdt, setRdt] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [errs, setErrs] = useState<Record<string, string>>({});
    const [err, setErr] = useState<string | null>(null);
    const set = (k: string) => (t: string) => setV(x => ({ ...x, [k]: t }));
    async function save() {
        setBusy(true); setErrs({}); setErr(null);
        const body: Record<string, unknown> = {};
        for (const [k, val] of Object.entries(v)) if (val.trim()) body[k] = Number(val.replace(',', '.'));
        if (body.glucose_mmol_l !== undefined) body.glucose_test = glucoseTest;
        if (rdt) body.malaria_rdt = rdt;
        try {
            await api(`/encounters/${id}/vitals`, { method: 'POST', body });
            setV({}); setRdt(null);
            await onSaved('Observations saved.');
        } catch (e) { const fe = formError(e); setErrs(fe.fields); setErr(fe.message); } finally { setBusy(false); }
    }
    const num = (k: string, l: string, ph: string) => (
        <View style={{ flex: 1 }}><Field label={l} value={v[k] || ''} onChangeText={set(k)} keyboardType="decimal-pad" placeholder={ph} error={errs[k]} /></View>
    );
    return (
        <View style={{ marginTop: space.md }}>
            <View style={{ flexDirection: 'row', gap: space.sm }}>{num('systolic_mmhg', 'BP systolic', '120')}{num('diastolic_mmhg', 'BP diastolic', '80')}</View>
            <View style={{ flexDirection: 'row', gap: space.sm }}>{num('pulse_bpm', 'Pulse', '/min')}{num('temperature_c', 'Temperature', '°C')}</View>
            <View style={{ flexDirection: 'row', gap: space.sm }}>{num('weight_kg', 'Weight', 'kg')}{num('glucose_mmol_l', 'RBS/FBS', 'mmol/L')}</View>
            {v.glucose_mmol_l ? <Choice label="Glucose test" value={glucoseTest} onChange={setGlucoseTest} options={[{ value: 'rbs', label: 'RBS (random)' }, { value: 'fbs', label: 'FBS (fasting)' }]} /> : null}
            <Choice label="RDT (malaria)" value={rdt} onChange={setRdt} options={Object.entries(RDT).map(([value, l]) => ({ value, label: l }))} />
            {err ? <Notice tone="danger" text={err} /> : null}
            <Button title="Save observations" kind="secondary" onPress={save} busy={busy} disabled={!rdt && !Object.values(v).some(x => x.trim())} />
        </View>
    );
}

// ---------- WHO ETAT ----------
function TriageForm({ id, triage, etat, signed, missing, onSaved }: {
    id: string; triage: Loaded['encounter']['triage']; etat: Loaded['etat']; signed: boolean; missing?: string; onSaved: (t: string) => Promise<void>;
}) {
    const [avpu, setAvpu] = useState<'A' | 'V' | 'P' | 'U' | null>((triage?.avpu as 'A') || null);
    const [signs, setSigns] = useState<Record<string, boolean>>(() => {
        const s: Record<string, boolean> = {};
        for (const k of [...Object.keys(etat.emergency), ...Object.keys(etat.priority)]) s[k] = triage?.[k] === true;
        return s;
    });
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    async function save() {
        setBusy(true); setErr(null);
        try {
            const r = await api<{ advice: string }>(`/encounters/${id}/triage`, { method: 'PUT', body: { avpu, ...signs } });
            await onSaved(r.advice);
        } catch (e) { setErr(formError(e).message); } finally { setBusy(false); }
    }
    return (
        <Card>
            {triage ? <Badge tone={triage.category === 'emergency' ? 'danger' : triage.category === 'priority' ? 'warning' : 'success'}
                text={triage.category === 'non_urgent' ? 'Non-urgent' : label(triage.category)} /> : <Small>Not triaged yet. Children must be triaged before the record is signed.</Small>}
            {missing ? <Small muted={false}>{missing}</Small> : null}
            {!signed ? (
                <>
                    <Choice label="AVPU" value={avpu} onChange={setAvpu} options={[
                        { value: 'A', label: 'Alert' }, { value: 'V', label: 'Voice' }, { value: 'P', label: 'Pain' }, { value: 'U', label: 'Unresponsive' },
                    ]} />
                    <Body style={{ fontWeight: '600' }}>Emergency signs</Body>
                    {Object.entries(etat.emergency).map(([k, l]) => <Check key={k} label={l} checked={!!signs[k]} onChange={on => setSigns(s => ({ ...s, [k]: on }))} />)}
                    <Body style={{ fontWeight: '600', marginTop: space.sm }}>Priority signs</Body>
                    {Object.entries(etat.priority).map(([k, l]) => <Check key={k} label={l} checked={!!signs[k]} onChange={on => setSigns(s => ({ ...s, [k]: on }))} />)}
                    {err ? <Notice tone="danger" text={err} /> : null}
                    <View style={{ height: space.sm }} />
                    <Button title="Save triage" kind="secondary" onPress={save} busy={busy} disabled={!avpu} />
                    <Small>The category is worked out from the signs.</Small>
                </>
            ) : null}
        </Card>
    );
}

// ---------- Diagnosis ----------
function DiagnosisForm({ id, first, onSaved, onError }: { id: string; first: boolean; onSaved: () => Promise<void>; onError: (t: string) => void }) {
    const [text, setText] = useState('');
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    async function add() {
        setBusy(true);
        try {
            await api(`/encounters/${id}/diagnoses`, { method: 'POST', body: {
                notes: text.trim(), icd10_code: code.trim() || undefined, icd10_title: code.trim() ? text.trim() : undefined,
                certainty: 'working', is_primary: first,
            } });
            setText(''); setCode('');
            await onSaved();
        } catch (e) { const fe = formError(e); onError([fe.message, ...Object.values(fe.fields)].join(' ')); } finally { setBusy(false); }
    }
    return (
        <View style={{ marginTop: space.sm }}>
            <Field label={first ? 'Provisional diagnosis' : 'Another diagnosis'} value={text} onChangeText={setText} placeholder="e.g. Uncomplicated malaria" />
            <Field label="ICD-10 code (optional)" value={code} onChangeText={setCode} autoCapitalize="characters" placeholder="e.g. B54" hint="Helps national reporting." />
            <Button title="Add diagnosis" kind="secondary" onPress={add} busy={busy} disabled={text.trim().length < 2} />
        </View>
    );
}

// ---------- A programme module's own field ----------
function ModuleInput({ f, value, onChange, disabled, error }: { f: ModuleField; value: unknown; onChange: (v: unknown) => void; disabled: boolean; error?: string }) {
    const l = `${f.label}${f.unit ? ` (${f.unit})` : ''}${f.required ? ' *' : ''}`;
    if (f.type === 'boolean') {
        return (
            <>
                <Choice label={l} value={value === true ? 'yes' : value === false ? 'no' : null} onChange={v => !disabled && onChange(v === 'yes')}
                    options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} />
                {error ? <Small muted={false}>{error}</Small> : null}
            </>
        );
    }
    if (f.type === 'choice') {
        return (
            <>
                <Choice label={l} value={(value as string) || null} onChange={v => !disabled && onChange(v)} options={(f.options || []).map(o => ({ value: o, label: label(o) }))} />
                {error ? <Small muted={false}>{error}</Small> : null}
            </>
        );
    }
    if (f.type === 'multi') {
        const list = Array.isArray(value) ? (value as string[]) : [];
        return (
            <View style={{ marginBottom: space.md }}>
                <Body style={{ fontWeight: '600' }}>{l}</Body>
                {(f.options || []).map(o => <Check key={o} label={label(o)} checked={list.includes(o)} disabled={disabled}
                    onChange={on => onChange(on ? [...list, o] : list.filter(x => x !== o))} />)}
                {error ? <Small muted={false}>{error}</Small> : null}
            </View>
        );
    }
    if (f.type === 'date') {
        return disabled ? <Row label={f.label} value={value ? formatDate(String(value)) : '—'} />
            : <DateField label={l} value={str(value)} onChange={v => onChange(v || null)} error={error} />;
    }
    const numeric = f.type === 'number' || f.type === 'integer';
    return (
        <Field label={l} value={str(value)} editable={!disabled} keyboardType={numeric ? 'decimal-pad' : 'default'} error={error}
            onChangeText={t => onChange(numeric ? (t.trim() === '' ? null : Number(t.replace(',', '.'))) : t)} multiline={!numeric} />
    );
}
