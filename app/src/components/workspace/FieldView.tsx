// One field of a workspace form, by type (the Clinician Services Mockup's field types):
//   txt / num / date / time / area   typed answers (num and txt may carry a unit)
//   sel / chk                        one choice / select all that apply
//   ros / exam                       a body system: status, complaints or findings ticked, notes
//   dx                               ICD-10 / ICD-11 diagnoses (bundled lists), each suspected or confirmed
//   lab / lablink                    laboratory tests requested, and their results with H / L flags
//   img                              imaging requests (X-ray, MRI, CT, ultrasound) and their reports
//   imm                              the child's immunisation schedule, matched to their age
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { WsCatalogue, WsDiagnosis, WsField, WsValues } from '@/lib/api';
import { icdSearch, type IcdSystem } from '@/lib/icd';
import { EXAM_STATUS, IMAGING_REPORT, IMAGING_URGENCY, IMM_RECORD, immunisation, labFlag, ROS_STATUS, str, yes } from '@/lib/workspace';
import { formatDate } from '@/lib/format';
import { Badge, Button, Field, Small } from '@/ui/components';
import { DateField } from '@/ui/DateField';
import { font, radius, space, useColors } from '@/ui/theme';
import { Pills } from './Pills';

export type FieldProps = {
    f: WsField; k: string; values: WsValues; cat: WsCatalogue; dob: string | null; disabled: boolean;
    set: (key: string, v: WsValues[string] | null) => void;
    setMany: (patch: WsValues) => void;
};

function Label({ text, hint }: { text: string; hint?: string }) {
    const c = useColors();
    return (
        <Text style={{ color: c.text, fontSize: font.label, fontWeight: '600', marginBottom: space.xs }}>
            {text}{hint ? <Text style={{ color: c.textMuted, fontWeight: '400' }}> {hint}</Text> : null}
        </Text>
    );
}

export function FieldView(p: FieldProps) {
    const { f, k, values, set, disabled } = p;
    switch (f.type) {
        case 'txt': case 'num':
            return <Field label={f.extra ? `${f.label} (${f.extra})` : f.label} value={str(values[k])} editable={!disabled}
                keyboardType={f.type === 'num' ? 'decimal-pad' : 'default'} onChangeText={t => set(k, t)} />;
        case 'time':
            return <Field label={f.label} value={str(values[k])} editable={!disabled} placeholder="HH:MM" keyboardType="numbers-and-punctuation" onChangeText={t => set(k, t)} />;
        case 'area':
            return <Field label={f.label} value={str(values[k])} editable={!disabled} multiline onChangeText={t => set(k, t)} />;
        case 'date':
            return disabled
                ? <Field label={f.label} value={values[k] ? formatDate(str(values[k])) : ''} editable={false} />
                : <DateField label={f.label} value={str(values[k])} onChange={d => set(k, d)} />;
        case 'sel': {
            const opts = f.extra.split(',');
            return (
                <View style={{ marginBottom: space.md }}>
                    <Label text={f.label} />
                    <Pills options={opts} disabled={disabled} isOn={o => values[k] === o} onToggle={o => set(k, values[k] === o ? null : o)} />
                </View>
            );
        }
        case 'chk': {
            const opts = f.extra.split(',');
            return (
                <View style={{ marginBottom: space.md }}>
                    <Label text={f.label} hint="(select all that apply)" />
                    <Pills multi options={opts} disabled={disabled} isOn={(_, i) => yes(values[`${k}:${i}`])} onToggle={(_, i) => set(`${k}:${i}`, yes(values[`${k}:${i}`]) ? null : true)} />
                </View>
            );
        }
        case 'ros': case 'exam': return <SystemField {...p} />;
        case 'dx': return <DiagnosisField {...p} />;
        case 'lab': case 'lablink': return <LabField {...p} />;
        case 'img': return <ImagingField {...p} />;
        case 'imm': return <ImmunisationField {...p} />;
        default: return null;
    }
}

// ---------- A body system (review of systems or examination) ----------
function SystemField({ f, k, values, set, disabled }: FieldProps) {
    const c = useColors();
    const ros = f.type === 'ros';
    const labels = ros ? ROS_STATUS : EXAM_STATUS;
    const st = str(values[k]);
    const opts = f.extra.split(',');
    const ticked = opts.filter((_, i) => yes(values[`${k}:f${i}`]));
    const abnormal = st === labels[1];
    const border = abnormal ? c.warning : st === labels[0] ? c.success : c.border;
    return (
        <View style={{ borderWidth: 1, borderColor: border, borderRadius: radius.md, padding: space.md, marginBottom: space.sm, backgroundColor: c.surface }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm, marginBottom: space.sm }}>
                <Text style={{ flex: 1, color: c.text, fontWeight: '600', fontSize: font.label }}>{f.label}</Text>
                <Badge tone={abnormal ? 'warning' : st === labels[0] ? 'success' : 'neutral'} text={st ? (abnormal && ticked.length ? `${st} · ${ticked.length}` : st) : 'Not recorded'} />
            </View>
            <Pills options={labels} disabled={disabled} isOn={o => st === o} onToggle={o => set(k, st === o ? null : o)}
                tone={o => (o === labels[1] ? 'warning' : o === labels[0] ? 'success' : undefined)} />
            {abnormal ? (
                <View style={{ marginTop: space.sm }}>
                    <Small>{ros ? 'Complaints present' : 'Findings'} (select all that apply)</Small>
                    <View style={{ height: space.xs }} />
                    <Pills multi options={opts} disabled={disabled} isOn={(_, i) => yes(values[`${k}:f${i}`])} onToggle={(_, i) => set(`${k}:f${i}`, yes(values[`${k}:f${i}`]) ? null : true)} />
                    <View style={{ height: space.sm }} />
                    <Field label="Details" value={str(values[`${k}:n`])} editable={!disabled} multiline onChangeText={t => set(`${k}:n`, t)} />
                </View>
            ) : null}
        </View>
    );
}

// ---------- Diagnosis: ICD-10 / ICD-11 ----------
function DiagnosisField({ k, values, set, disabled }: FieldProps) {
    const c = useColors();
    const [sys, setSys] = useState<IcdSystem>('ICD-11');
    const [q, setQ] = useState('');
    const picked = (values[`${k}:list`] as WsDiagnosis[] | undefined) || [];
    const found = useMemo(() => (q.trim().length >= 2 ? icdSearch(sys, q) : []), [sys, q]);
    const put = (list: WsDiagnosis[]) => set(`${k}:list`, list.length ? list : null);
    return (
        <View style={{ marginBottom: space.md }}>
            <Label text="Diagnosis (required)" hint="(at least one, ICD-10 or ICD-11, built into the app: works offline)" />
            {!disabled ? (
                <>
                    <Pills options={['ICD-11', 'ICD-10']} isOn={o => sys === o} onToggle={o => setSys(o as IcdSystem)} />
                    <View style={{ height: space.sm }} />
                    <Field label={`Search ${sys} by diagnosis name or code`} value={q} onChangeText={setQ} placeholder="e.g. malaria, pneumonia, B54" />
                    {found.map(r => {
                        const already = picked.some(x => x.code === r.code && x.sys === sys);
                        return (
                            <Pressable key={r.code} accessibilityRole="button" accessibilityLabel={`Add ${r.code} ${r.title}`} disabled={already}
                                onPress={() => { put([...picked, { sys, code: r.code, title: r.title, certainty: '' }]); setQ(''); }}
                                style={({ pressed }) => ({ flexDirection: 'row', gap: space.sm, alignItems: 'center', paddingVertical: space.sm, paddingHorizontal: space.sm,
                                    borderBottomWidth: 1, borderBottomColor: c.border, backgroundColor: pressed ? c.primarySoft : 'transparent' })}>
                                <Text style={{ color: c.primary, fontWeight: '700', width: 72 }}>{r.code}</Text>
                                <Text style={{ flex: 1, color: c.text }}>{r.title}</Text>
                                <Text style={{ color: already ? c.textMuted : c.primary, fontWeight: '600' }}>{already ? 'Added' : 'Add'}</Text>
                            </Pressable>
                        );
                    })}
                    {q.trim().length >= 2 && !found.length ? <Small>No match in {sys}. Try another word, or switch code list.</Small> : null}
                </>
            ) : null}
            {!picked.length ? <Small>No diagnosis added yet. The first one you add is the primary diagnosis.</Small> : null}
            {picked.map((d, i) => (
                <View key={d.sys + d.code} style={{ borderWidth: 1, borderColor: d.certainty ? c.border : c.warning, borderRadius: radius.md, padding: space.md, marginTop: space.sm, backgroundColor: c.surface }}>
                    <View style={{ flexDirection: 'row', gap: space.sm, alignItems: 'center', flexWrap: 'wrap' }}>
                        <Badge tone={i === 0 ? 'info' : 'neutral'} text={i === 0 ? 'Primary' : 'Secondary'} />
                        <Text style={{ color: c.textMuted, fontSize: font.small }}>{d.sys} {d.code}</Text>
                    </View>
                    <Text style={{ color: c.text, fontWeight: '600', marginVertical: space.xs }}>{d.title}</Text>
                    <Small>Diagnosis status (optional)</Small>
                    <Pills options={['Suspected', 'Confirmed']} disabled={disabled} isOn={o => d.certainty === o}
                        tone={o => (o === 'Suspected' ? 'warning' : 'success')}
                        onToggle={o => put(picked.map((x, j) => (j === i ? { ...x, certainty: x.certainty === o ? '' : o as WsDiagnosis['certainty'] } : x)))} />
                    {d.certainty ? (
                        <View style={{ marginTop: space.sm }}>
                            <Field label={d.certainty === 'Confirmed' ? 'Confirmed by' : 'Reason suspected / differentials'} value={d.basis || ''} editable={!disabled}
                                placeholder={d.certainty === 'Confirmed' ? 'e.g. RDT positive, FBC result, X-ray' : 'e.g. clinical features; rule out malaria'}
                                onChangeText={t => put(picked.map((x, j) => (j === i ? { ...x, basis: t } : x)))} />
                        </View>
                    ) : null}
                    {!disabled ? <Button title="Remove" kind="ghost" onPress={() => put(picked.filter((_, j) => j !== i))} /> : null}
                </View>
            ))}
        </View>
    );
}

// ---------- Laboratory: tests requested, and their results ----------
function LabField({ k, values, set, cat, disabled }: FieldProps) {
    const c = useColors();
    const [open, setOpen] = useState<Record<number, boolean>>({});
    const count = cat.lab.reduce((n, d, di) => n + d.tests.filter((_, ti) => yes(values[`${k}:lab:${di}:${ti}`])).length, 0);
    return (
        <View style={{ marginBottom: space.md }}>
            <Label text="Laboratory investigations" />
            <Small>{count ? `${count} test${count === 1 ? '' : 's'} requested` : 'No tests requested yet'}. Tick a test to request it; enter results when they come back. Grouped tests (FBC, urinalysis, profiles) include all their component tests.</Small>
            {cat.lab.map((d, di) => {
                const picked = d.tests.filter((_, ti) => yes(values[`${k}:lab:${di}:${ti}`])).length;
                const isOpen = open[di] ?? picked > 0;
                return (
                    <View key={d.name} style={{ borderWidth: 1, borderColor: c.border, borderRadius: radius.md, marginTop: space.sm, backgroundColor: c.surface, overflow: 'hidden' }}>
                        <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }} onPress={() => setOpen(o => ({ ...o, [di]: !isOpen }))}
                            style={{ flexDirection: 'row', alignItems: 'center', padding: space.md, gap: space.sm }}>
                            <Text style={{ flex: 1, color: c.text, fontWeight: '600' }}>{d.name}</Text>
                            {picked ? <Badge tone="info" text={`${picked} requested`} /> : null}
                            <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={c.textMuted} />
                        </Pressable>
                        {isOpen ? (
                            <View style={{ paddingHorizontal: space.md, paddingBottom: space.md, gap: space.sm }}>
                                {d.tests.map((t, ti) => {
                                    const tk = `${k}:lab:${di}:${ti}`;
                                    const on = yes(values[tk]);
                                    return (
                                        <View key={t.n}>
                                            <Pills multi options={[t.n + (t.comps ? ` (${t.comps.length} tests)` : '')]} disabled={disabled} isOn={() => on} onToggle={() => set(tk, on ? null : true)} />
                                            {on && t.text ? <Field label={t.hint || 'Details'} value={str(values[`${tk}:text`])} editable={!disabled} onChangeText={x => set(`${tk}:text`, x)} /> : null}
                                            {on && !t.text ? (t.comps || [[t.n, '', ''] as [string, string, string]]).map(([name, ref, unit], ci) => {
                                                const rk = `${tk}:r${ci}`;
                                                const flag = labFlag(values[rk], ref);
                                                return (
                                                    <View key={name} style={{ flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, marginTop: space.xs }}>
                                                        <View style={{ flex: 1 }}>
                                                            <Field label={`${name}${unit ? ` (${unit})` : ''}`} value={str(values[rk])} editable={!disabled}
                                                                hint={ref ? `Ref ${ref}` : undefined} onChangeText={x => set(rk, x)} />
                                                        </View>
                                                        {flag ? <View style={{ marginBottom: space.lg }}><Badge tone={flag === 'H' ? 'danger' : 'info'} text={flag} /></View> : null}
                                                    </View>
                                                );
                                            }) : null}
                                        </View>
                                    );
                                })}
                            </View>
                        ) : null}
                    </View>
                );
            })}
        </View>
    );
}

// ---------- Imaging: requests and reports ----------
function ImagingField({ f, k, values, set, disabled }: FieldProps) {
    const c = useColors();
    const mods = f.extra.split(',');
    return (
        <View style={{ marginBottom: space.md }}>
            <Label text={f.label} />
            {mods.map((m, mi) => {
                const b = `${k}:i${mi}`;
                const urg = str(values[`${b}:urg`]) || 'Not requested';
                const req = urg !== 'Not requested';
                const rs = str(values[`${b}:rs`]) || 'Awaiting report';
                return (
                    <View key={m} style={{ borderWidth: 1, borderColor: req ? c.primary : c.border, borderRadius: radius.md, padding: space.md, marginTop: space.sm, backgroundColor: c.surface }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.sm }}>
                            <Text style={{ flex: 1, color: c.text, fontWeight: '600' }}>{m}</Text>
                            {req ? <Badge tone={rs === 'Report available' ? 'success' : 'warning'} text={rs} /> : null}
                        </View>
                        <Pills options={IMAGING_URGENCY} disabled={disabled} isOn={o => urg === o} onToggle={o => set(`${b}:urg`, o === 'Not requested' ? null : o)}
                            tone={o => (o === 'Urgent' ? 'warning' : undefined)} />
                        {req ? (
                            <View style={{ marginTop: space.sm }}>
                                <Field label="Site / region" value={str(values[`${b}:site`])} editable={!disabled} onChangeText={x => set(`${b}:site`, x)}
                                    placeholder={m === 'X-ray' ? 'e.g. Chest PA, left wrist' : m === 'Ultrasound' ? 'e.g. Abdomen, pelvis, obstetric' : 'e.g. Head, abdomen, spine'} />
                                <Field label="Clinical indication / question for the radiologist" value={str(values[`${b}:ind`])} editable={!disabled} multiline onChangeText={x => set(`${b}:ind`, x)} />
                                <Label text="Result status" />
                                <Pills options={IMAGING_REPORT} disabled={disabled} isOn={o => rs === o} onToggle={o => set(`${b}:rs`, o)} />
                                {rs === 'Report available' ? (
                                    <View style={{ marginTop: space.sm }}>
                                        {disabled ? <Field label="Date performed" value={str(values[`${b}:date`])} editable={false} />
                                            : <DateField label="Date performed" value={str(values[`${b}:date`])} onChange={d => set(`${b}:date`, d)} />}
                                        <Field label="Findings / report" value={str(values[`${b}:rep`])} editable={!disabled} multiline onChangeText={x => set(`${b}:rep`, x)} />
                                        <Field label="Radiologist / sonographer comments" value={str(values[`${b}:rc`])} editable={!disabled} multiline onChangeText={x => set(`${b}:rc`, x)} />
                                        <Field label="Clinician comments on the result" value={str(values[`${b}:cc`])} editable={!disabled} multiline onChangeText={x => set(`${b}:cc`, x)} />
                                    </View>
                                ) : null}
                            </View>
                        ) : null}
                    </View>
                );
            })}
            <Small>Images themselves are not uploaded yet: write the report and keep the films with the patient.</Small>
        </View>
    );
}

// ---------- Immunisation schedule ----------
const IMM_TONE = { given: 'success', up: 'neutral', due: 'info', missed: 'danger', late: 'danger', na: 'neutral' } as const;

function ImmunisationField({ k, values, set, setMany, cat, dob, disabled }: FieldProps) {
    const c = useColors();
    const d = immunisation(cat, k, values, dob);
    const [open, setOpen] = useState<Record<string, boolean>>({});
    const missed = d.rows.filter(r => r.code === 'missed').map(r => r.name);
    const due = d.rows.filter(r => r.code === 'due').map(r => r.name);
    const late = d.rows.filter(r => r.code === 'late').map(r => r.name);
    const visits = cat.immunisation.map(v => ({ age: v.age, rows: d.rows.filter(r => r.visit === v.age) }));
    if (!dob) return <Small>The patient's date of birth is not recorded, so the schedule cannot be matched to their age.</Small>;
    return (
        <View style={{ marginBottom: space.md }}>
            <Label text="Immunisation schedule" />
            <Small>Age today: {d.ageText}. Zambia EPI under-five card; R21 malaria vaccine at 6, 7, 8 and 18 months in malaria-vaccine districts. A dose is flagged as missed 4 weeks after its due date.</Small>
            <View style={{ height: space.sm }} />
            <Label text="Malaria vaccine district" />
            <Pills options={['Yes', 'No']} disabled={disabled} isOn={o => (d.malaria ? 'Yes' : 'No') === o} onToggle={o => set(`${k}:imm:malaria`, o)} />
            <View style={{ height: space.sm }} />
            {missed.length ? <View style={{ backgroundColor: c.dangerSoft, borderRadius: radius.md, padding: space.md, marginBottom: space.sm }}>
                <Text style={{ color: c.danger, fontWeight: '700' }}>{missed.length} immunisation{missed.length === 1 ? '' : 's'} missed</Text>
                <Text style={{ color: c.text }}>{missed.join(', ')}. Give catch-up doses today if there is no contraindication, then record them below.</Text>
            </View> : null}
            {due.length ? <Small muted={false}>Due now: {due.join(', ')}</Small> : null}
            {late.length ? <Small muted={false}>Missed, past the age limit: {late.join(', ')}. These can no longer be given.</Small> : null}
            {!missed.length && !due.length ? <Badge tone="success" text="Up to date for the child's age" /> : null}
            {visits.map(v => {
                const nMissed = v.rows.filter(r => r.code === 'missed').length;
                const isOpen = open[v.age] ?? nMissed > 0;
                const applic = v.rows.filter(r => r.code !== 'na');
                const nGiven = v.rows.filter(r => r.code === 'given').length;
                return (
                    <View key={v.age} style={{ borderWidth: 1, borderColor: nMissed ? c.danger : c.border, borderRadius: radius.md, marginTop: space.sm, backgroundColor: c.surface }}>
                        <Pressable accessibilityRole="button" accessibilityState={{ expanded: isOpen }} onPress={() => setOpen(o => ({ ...o, [v.age]: !isOpen }))}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md }}>
                            <Text style={{ flex: 1, color: c.text, fontWeight: '600' }}>{v.age} <Text style={{ color: c.textMuted, fontWeight: '400' }}>· due {formatDate(v.rows[0]?.dueDate || null)}</Text></Text>
                            <Badge tone={nMissed ? 'danger' : applic.length && nGiven === applic.length ? 'success' : 'neutral'}
                                text={!applic.length ? 'Not applicable' : nMissed ? `${nMissed} missed` : `${nGiven} of ${applic.length} given`} />
                            <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={c.textMuted} />
                        </Pressable>
                        {isOpen ? v.rows.map(r => {
                            const rk = `${k}:imm:r:${r.id}`, dk = `${k}:imm:d:${r.id}`, wk = `${k}:imm:why:${r.id}`;
                            const rec = str(values[rk]);
                            return (
                                <View key={r.id} style={{ borderTopWidth: 1, borderTopColor: c.border, padding: space.md, gap: space.xs }}>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
                                        <Text style={{ flex: 1, color: c.text, fontWeight: '600' }}>{r.name}</Text>
                                        <Badge tone={IMM_TONE[r.code]} text={r.status} />
                                    </View>
                                    {r.lateNote ? <Small>{r.lateNote}</Small> : null}
                                    {r.code !== 'na' ? (
                                        <>
                                            <Pills options={IMM_RECORD} disabled={disabled} isOn={o => rec === o}
                                                onToggle={o => setMany({ [rk]: rec === o ? '' : o, ...(o === 'Given' && rec !== o && !values[dk] ? { [dk]: new Date().toISOString().slice(0, 10) } : {}) })} />
                                            {rec === 'Given' ? (disabled ? <Small>Given {formatDate(str(values[dk]) || null)}</Small>
                                                : <DateField label="Date given" value={str(values[dk])} onChange={x => set(dk, x)} />) : null}
                                            {rec && rec !== 'Given' && rec !== 'Not given' ? <Field label="Reason" value={str(values[wk])} editable={!disabled} onChangeText={x => set(wk, x)} /> : null}
                                        </>
                                    ) : null}
                                </View>
                            );
                        }) : null}
                    </View>
                );
            })}
        </View>
    );
}
