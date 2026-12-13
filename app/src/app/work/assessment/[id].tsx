// The clinician workspace form for one visit: the Clinician Services Mockup as the app's assessment
// tool (owner's decision, November 2026: it replaces every earlier format).
//   - patient ribbon: name, age, sex, record number and details from the patient's profile
//   - numbered sections; body-system sections fold away with "Mark the rest normal"
//   - every section has its own comments; general comments at the end
//   - x / y fields filled, Save draft (also saved automatically a moment after each change)
//   - prescription (Zambia EML, signed with your password) and Sign & submit with the confidentiality confirmation
// Visits recorded with an earlier format open read-only here.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { api, RX_STATUS, rxTone, type Encounter, type FormSummary, type Prescription, type WsCatalogue, type WsForm, type WsValues } from '@/lib/api';
import { formatDateTime, formatStamp } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { EXAM_STATUS, fieldFilled, fieldKey, immunisation, ROS_STATUS, str } from '@/lib/workspace';
import { FieldView } from '@/components/workspace/FieldView';
import { VisitRecord } from '@/components/VisitRecord';
import { Badge, Body, Button, Check, Field, Gap, Loading, Notice, Screen, Small } from '@/ui/components';
import { Hero } from '@/ui/staff';
import { font, radius, space, useColors } from '@/ui/theme';

type Reply = {
    encounter: Encounter & { status: 'draft' | 'signed'; module_code: string; editable: boolean; open_until: string };
    workspace: {
        form: WsForm; values: WsValues; summary: FormSummary; ribbon: { label: string; value: string | null }[]; location_status: string | null;
        history: Version[];
    } | null;
    patient: { full_name: string; patient_number: string; sex: string; date_of_birth: string | null; age_years: number | null };
    staff: { name: string; cadre: string };
};

type Version = { version: number; kind: 'signed' | 'edited'; saved_at: string; saved_by: string | null; summary: FormSummary };

export default function WorkspaceForm() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const c = useColors();
    const enc = useApi<Reply>(`/encounters/${id}`);
    const cat = useApi<WsCatalogue>('/reference/workspace');
    const rxs = useApi<{ prescriptions: Prescription[] }>(`/prescriptions?encounter_id=${id}`);
    const [values, setValues] = useState<WsValues>({});
    const [dirty, setDirty] = useState(false);
    const [savedAt, setSavedAt] = useState<string | null>(null);
    const [busy, setBusy] = useState<'save' | 'sign' | null>(null);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger' | 'warning'; text: string } | null>(null);
    const [confirmed, setConfirmed] = useState(false);
    const [openSec, setOpenSec] = useState<Record<number, boolean>>({});
    const loaded = useRef(false);

    useEffect(() => {
        if (enc.data?.workspace && !loaded.current) { setValues(enc.data.workspace.values || {}); loaded.current = true; }
    }, [enc.data]);

    const set = useCallback((key: string, v: WsValues[string] | null) => {
        setValues(cur => { const n = { ...cur }; if (v === null || v === '') delete n[key]; else n[key] = v; return n; });
        setDirty(true);
    }, []);
    const setMany = useCallback((patch: WsValues) => {
        setValues(cur => { const n = { ...cur }; for (const [k, v] of Object.entries(patch)) { if (v === null || v === '') delete n[k]; else n[k] = v; } return n; });
        setDirty(true);
    }, []);

    const save = useCallback(async (quiet = false) => {
        if (!quiet) { setBusy('save'); setMsg(null); }
        try {
            const r = await api<{ message: string }>(`/encounters/${id}/form`, { method: 'PUT', body: { values } });
            setDirty(false); setSavedAt(new Date().toISOString());
            if (!quiet) setMsg({ tone: 'success', text: r.message });
            if (enc.data?.encounter.status === 'signed') await enc.reload();   // the new version appears in the history
            return true;
        } catch (e) { setMsg({ tone: 'danger', text: formError(e).message }); return false; }
        finally { if (!quiet) setBusy(null); }
    }, [id, values, enc]);

    // Autosave a moment after the last change
    useEffect(() => {
        if (!dirty || enc.data?.encounter.status !== 'draft') return;
        const t = setTimeout(() => { void save(true); }, 2500);
        return () => clearTimeout(t);
    }, [dirty, values, save, enc.data]);

    const progress = useMemo(() => {
        const form = enc.data?.workspace?.form;
        if (!form || !cat.data) return { filled: 0, total: 0 };
        let filled = 0, total = 0;
        form.sections.forEach((s, si) => s.fields.forEach((f, fi) => { total++; if (fieldFilled(cat.data!, f, fieldKey(form, si, fi), values)) filled++; }));
        return { filled, total };
    }, [enc.data, cat.data, values]);

    async function sign() {
        setBusy('sign'); setMsg(null);
        try {
            if (dirty && !(await save(true))) return;
            const r = await api<{ message: string }>(`/encounters/${id}/sign`, { method: 'POST', body: { confirm: confirmed } });
            setMsg({ tone: 'success', text: r.message });
            await enc.reload();
        } catch (e) {
            const f = formError(e);
            setMsg({ tone: 'danger', text: [f.message, ...Object.values(f.fields)].join(' ') });
        } finally { setBusy(null); }
    }

    if (enc.error || cat.error) return <Screen><Notice tone="danger" text={(enc.error || cat.error)!} /></Screen>;
    if (!enc.data || !cat.data) return <Loading />;
    const { encounter: e, workspace: ws, patient: p } = enc.data;

    // A visit recorded with an earlier format: read-only
    if (!ws) {
        return (
            <Screen>
                <Notice text="This visit was recorded with an earlier format. It can be read here; new visits use the clinician workspace." />
                <VisitRecord e={e} />
            </Screen>
        );
    }
    const form = ws.form;
    const signed = e.status === 'signed';
    // Owner's rule: the record stays open for editing for one day after the visit started, signed or not
    const locked = signed && !e.editable;
    const sex = p.sex === 'female' ? 'Female' : p.sex === 'male' ? 'Male' : p.sex;
    const immField = form.sections.flatMap((s, si) => s.fields.map((f, fi) => ({ f, k: fieldKey(form, si, fi) }))).find(x => x.f.type === 'imm');
    const missedImm = immField ? immunisation(cat.data, immField.k, values, p.date_of_birth).rows.filter(r => r.code === 'missed').map(r => r.name) : [];
    const lastIdx = form.sections.length - 1;

    return (
        <Screen>
            {/* Patient ribbon: from the patient's profile */}
            <Hero crumb="Home › Visit › Assessment">
                <Text style={[{ color: c.textMuted }, { fontSize: 13 }]}>{form.group} › {form.name}</Text>
                <Text accessibilityRole="header" style={[{ color: c.text }, { fontSize: 22, fontWeight: '700', marginTop: 2 }]}>{p.full_name}</Text>
                <Text style={[{ color: c.textMuted }, { fontSize: 14 }]}>{p.age_years ?? '?'} years · {sex} · Record no. {p.patient_number}</Text>
                {/* Every assessment carries its date, time and the health care provider who made it */}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.sm, flexWrap: 'wrap' }}>
                    <Ionicons name="time-outline" size={15} color={c.primary} />
                    <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>{formatStamp(e.encounter_at)}</Text>
                    <Text style={{ color: c.textMuted, fontSize: 14 }}>·</Text>
                    <Ionicons name="person-outline" size={15} color={c.primary} />
                    <Text style={{ color: c.text, fontSize: 14, fontWeight: '600' }}>{enc.data.staff.name}</Text>
                    <Text style={{ color: c.textMuted, fontSize: 14 }}>{enc.data.staff.cadre}</Text>
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md, marginTop: space.sm }}>
                    {ws.ribbon.filter(r => r.value).map(r => (
                        <View key={r.label}><Text style={[{ color: c.textMuted }, { fontSize: 11 }]}>{r.label.toUpperCase()}</Text><Text style={[{ color: c.text }, { fontSize: 13 }]}>{r.value}</Text></View>
                    ))}
                </View>
                <Text style={[{ color: c.textMuted }, { fontSize: 11, marginTop: space.sm }]}>From patient profile</Text>
            </Hero>
            {missedImm.length ? <Notice tone="danger" text={`Missed immunisations: ${missedImm.length} (${missedImm.join(', ')}). See the immunisation schedule below.`} /> : null}

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm, flexWrap: 'wrap' }}>
                <Badge tone={signed ? 'success' : 'warning'} text={signed ? 'Signed' : 'Draft'} />
                {signed ? <Badge tone={locked ? 'neutral' : 'info'} text={locked ? 'Closed' : `Open for editing until ${formatDateTime(e.open_until)}`} /> : null}
                <Small>{progress.filled} / {progress.total} fields{savedAt && !signed ? ` · saved ${formatDateTime(savedAt)}` : ''}{dirty && !signed ? ' · saving…' : ''}</Small>
            </View>
            <View style={{ height: 6, borderRadius: radius.pill, backgroundColor: c.surfaceMuted, overflow: 'hidden', marginBottom: space.sm }}>
                <View style={{ width: `${progress.total ? (progress.filled / progress.total) * 100 : 0}%`, height: '100%', backgroundColor: c.primary }} />
            </View>
            {form.standards.length ? <Small>Standard / format: {form.standards.join(' · ')}</Small> : null}
            {ws.location_status === 'unavailable' ? <Small>Location was not available when the visit started; that is recorded and does not affect the visit.</Small> : null}
            {msg ? <View style={{ marginTop: space.sm }}><Notice tone={msg.tone} text={msg.text} /></View> : null}
            <Gap />

            {form.sections.map((s, si) => {
                const sys = s.fields.map((f, fi) => ({ f, k: fieldKey(form, si, fi) })).filter(x => x.f.type === 'ros' || x.f.type === 'exam');
                const foldable = sys.length > 0;
                const isOpen = !foldable || !!openSec[si];
                const done = sys.filter(x => str(values[x.k]) !== '').length;
                const ab = sys.filter(x => values[x.k] === (x.f.type === 'ros' ? ROS_STATUS[1] : EXAM_STATUS[1])).length;
                const normal = sys.length ? (sys[0]!.f.type === 'ros' ? ROS_STATUS[0]! : EXAM_STATUS[0]!) : '';
                const badge = si === 0 ? c.warning : si === lastIdx ? c.success : c.primary;
                return (
                    <View key={si} style={{ borderWidth: 1, borderColor: c.border, borderRadius: radius.lg, backgroundColor: c.surface, marginBottom: space.md, overflow: 'hidden' }}>
                        <Pressable accessibilityRole={foldable ? 'button' : 'header'} accessibilityState={foldable ? { expanded: isOpen } : undefined}
                            disabled={!foldable} onPress={() => setOpenSec(o => ({ ...o, [si]: !isOpen }))}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md }}>
                            <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: badge, alignItems: 'center', justifyContent: 'center' }}>
                                <Text style={{ color: '#FFFFFF', fontWeight: '700' }}>{si + 1}</Text>
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: c.text, fontSize: font.heading, fontWeight: '700' }}>{s.title}</Text>
                                {foldable ? <Small>{done} of {sys.length} recorded{ab ? ` · ${ab} ${normal === 'Normal' ? 'abnormal' : 'with complaints'}` : ''}</Small>
                                    : s.note ? <Small>{s.note}</Small> : null}
                            </View>
                            {foldable ? <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={20} color={c.textMuted} /> : null}
                        </Pressable>
                        {isOpen ? (
                            <View style={{ paddingHorizontal: space.md, paddingBottom: space.md }}>
                                {foldable && s.note ? <Small>{s.note}</Small> : null}
                                {foldable && !locked ? (
                                    <Button title={normal === 'Normal' ? 'Mark the rest normal' : 'Mark the rest "no complaints"'} kind="ghost"
                                        onPress={() => setMany(Object.fromEntries(sys.filter(x => !values[x.k]).map(x => [x.k, normal])))} />
                                ) : null}
                                {s.fields.map((f, fi) => (
                                    <FieldView key={fi} f={f} k={fieldKey(form, si, fi)} values={values} cat={cat.data!} dob={p.date_of_birth}
                                        disabled={locked} set={set} setMany={setMany} />
                                ))}
                                <Field label={`Comments on ${s.title} (optional)`} value={str(values[`${form.id}:${si}:comment`])} editable={!locked} multiline
                                    onChangeText={t => set(`${form.id}:${si}:comment`, t)} />
                            </View>
                        ) : null}
                    </View>
                );
            })}

            <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: radius.lg, backgroundColor: c.surface, padding: space.md, marginBottom: space.md }}>
                <Text style={{ color: c.text, fontSize: font.heading, fontWeight: '700', marginBottom: space.xs }}>Notes</Text>
                <Field label="General comments" hint="Anything not covered above: overall impression, concerns, handover or referral notes"
                    value={str(values[`${form.id}:general`])} editable={!locked} multiline onChangeText={t => set(`${form.id}:general`, t)} />
            </View>

            {/* Prescription: the formulary-based e-prescription, signed with the password */}
            <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: radius.lg, backgroundColor: c.surface, padding: space.md, marginBottom: space.md }}>
                <Text style={{ color: c.text, fontSize: font.heading, fontWeight: '700' }}>℞ Prescription</Text>
                <Small>Zambia Essential Medicines List · signed by the prescriber · sent to pharmacy</Small>
                {(rxs.data?.prescriptions || []).map(rx => (
                    <View key={rx.id} style={{ marginTop: space.sm }}>
                        <Body style={{ fontWeight: '600' }}>{rx.rx_number || 'Draft prescription'}</Body>
                        <Badge tone={rxTone(rx.status)} text={RX_STATUS[rx.status]} />
                        <Small>{rx.items.map(i => `${i.medicine} ${i.strength}`).join(', ') || 'No medicines yet'}</Small>
                    </View>
                ))}
                <Gap size={space.sm} />
                <Button title={(rxs.data?.prescriptions || []).some(r => r.status === 'draft') ? 'Continue the prescription' : 'Write a prescription'} kind="secondary"
                    onPress={() => router.push(`/work/prescription/${id}`)} />
            </View>

            {signed && !locked ? (
                <>
                    <Notice tone="success" text={`Signed ${e.signed_at ? formatStamp(e.signed_at) : ''} by ${enc.data.staff.name}. You can keep editing this record until ${formatDateTime(e.open_until)}; every saved change is kept in its history. After that it closes and corrections are added as amendments.`} />
                    <Button title={dirty ? 'Save changes' : 'No changes to save'} busy={busy === 'save'} disabled={!dirty} onPress={() => { void save(false); }} />
                    <Gap />
                </>
            ) : signed ? (
                <>
                    <Notice tone="neutral" text={`Signed ${e.signed_at ? formatStamp(e.signed_at) : ''} by ${enc.data.staff.name}. The record closed one day after the visit; corrections are added as amendments.`} />
                    {e.amendments?.length ? e.amendments.map(a => <Small key={a.id}>Correction {formatDateTime(a.created_at)}: {a.field}: {a.new_value} ({a.reason})</Small>) : null}
                </>
            ) : (
                <>
                    <Button title="Save draft" kind="secondary" busy={busy === 'save'} onPress={() => { void save(false); }} />
                    <Gap />
                    <Check checked={confirmed} onChange={setConfirmed}
                        label="I confirm this record is accurate and will be kept confidential, respecting the patient's privacy and autonomy as required by HPCZ / NMCZ." />
                    <Gap size={space.sm} />
                    <Button title="Sign & submit record" busy={busy === 'sign'} disabled={!confirmed} onPress={() => { void sign(); }} />
                </>
            )}
            {ws.history.length ? <History versions={ws.history} /> : null}
        </Screen>
    );
}

/** Every signed and saved version of the record, newest first; tap one to read it as it was. */
function History({ versions }: { versions: Version[] }) {
    const c = useColors();
    const [open, setOpen] = useState<number | null>(null);
    return (
        <View style={{ borderWidth: 1, borderColor: c.border, borderRadius: radius.lg, backgroundColor: c.surface, marginTop: space.md, overflow: 'hidden' }}>
            <View style={{ padding: space.md }}>
                <Text accessibilityRole="header" style={{ color: c.text, fontSize: font.heading, fontWeight: '700' }}>History</Text>
                <Small>{versions.length} version{versions.length === 1 ? '' : 's'} · kept permanently, cannot be changed</Small>
            </View>
            {versions.map(v => {
                const on = open === v.version;
                return (
                    <View key={v.version} style={{ borderTopWidth: 1, borderTopColor: c.divider }}>
                        <Pressable accessibilityRole="button" accessibilityState={{ expanded: on }} onPress={() => setOpen(on ? null : v.version)}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md, minHeight: 52 }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>Version {v.version} · {v.kind === 'signed' ? 'Signed' : 'Edited'}</Text>
                                <Small>{formatStamp(v.saved_at)}{v.saved_by ? ` · ${v.saved_by}` : ''}</Small>
                            </View>
                            <Ionicons name={on ? 'chevron-up' : 'chevron-down'} size={18} color={c.textFaint} />
                        </Pressable>
                        {on ? (
                            <View style={{ paddingHorizontal: space.md, paddingBottom: space.md }}>
                                {v.summary.length ? v.summary.map(sec => (
                                    <View key={sec.section} style={{ marginBottom: space.sm }}>
                                        <Text style={{ color: c.text, fontWeight: '700', fontSize: font.label }}>{sec.section}</Text>
                                        {sec.items.map((it, i) => <Small key={i}>{it.label}: {it.value}</Small>)}
                                    </View>
                                )) : <Small>Nothing recorded.</Small>}
                            </View>
                        ) : null}
                    </View>
                );
            })}
        </View>
    );
}
