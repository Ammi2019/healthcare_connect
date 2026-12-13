// My profile, built from the Staff Profile Mockup (November 2026):
//   - "Home › My profile" so staff always know where they are
//   - who I am: photo, name, role, council number, status, with Edit profile and Start a visit
//   - ONE "Next step" bar: the single most important thing to do (a licence about to expire first)
//   - four short tabs instead of one long scroll: Overview · Licence & documents · Work settings · Account
//     (on a phone the tabs are a segmented switch)
import { useEffect, useMemo, useState } from 'react';
import { router } from 'expo-router';
import { Pressable, Switch, Text, useWindowDimensions, View } from 'react-native';
import { api, type Credential, type EquipmentItem, type StaffHome, STAFF_GROUP, type WeeklySlot } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formError, useApi } from '@/lib/useApi';
import { formatDate, formatDateTime } from '@/lib/format';
import { councilLine, stepTarget, useMyPhoto } from '@/lib/staff';
import { PractitionerPhoto } from '@/components/PractitionerPhoto';
import { Button, Check, Field, Gap, Loading, Notice, Screen, Small } from '@/ui/components';
import { PatientAvatar } from '@/ui/staff';
import { font, radius, space, useColors } from '@/ui/theme';

type Tab = 'overview' | 'docs' | 'work' | 'account';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function MyProfile() {
    const c = useColors();
    const wide = useWindowDimensions().width >= 760;
    const { me, signOut, refresh } = useAuth();
    const home = useApi<StaffHome>('/practitioner/home');
    const creds = useApi<{ credentials: Credential[] }>('/practitioner/credentials');
    const equip = useApi<{ equipment: EquipmentItem[] }>('/practitioner/equipment');
    const hours = useApi<{ slots: WeeklySlot[] }>('/practitioner/availability');
    const photo = useMyPhoto(home.data?.profile.has_photo || home.data?.profile.photo_pending);
    const [tab, setTab] = useState<Tab>('overview');
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);

    if (home.error) return <Screen><Notice tone="danger" text={home.error} /></Screen>;
    if (!home.data) return <Loading />;
    const { profile: p, readiness: r, counts: n, recent_patients: recent } = home.data;
    const clinical = p.staff_group === 'clinical';

    // The one most important thing to do
    const latest = (t: string) => creds.data?.credentials.find(x => x.type === t);
    const licence = latest('practising_licence');
    const daysLeft = licence?.expires_on ? Math.ceil((new Date(licence.expires_on).getTime() - Date.now()) / 86400000) : null;
    const todo = r.next_steps.find(s => !s.waiting);
    const next = licence && licence.status === 'approved' && daysLeft !== null && daysLeft <= 60
        ? { text: `Your practising licence expires on ${formatDate(licence.expires_on)}. Upload the renewed one to stay bookable.`, link: 'Upload licence', to: '/work/documents' }
        : todo ? { text: todo.text, link: 'Do it now', to: stepTarget(todo.step) } : null;

    const tabs: { value: Tab; label: string; short: string }[] = [
        { value: 'overview', label: 'Overview', short: 'Overview' }, { value: 'docs', label: 'Licence & documents', short: 'Documents' },
        { value: 'work', label: 'Work settings', short: 'Work' }, { value: 'account', label: 'Account', short: 'Account' },
    ];

    return (
        <Screen maxWidth={1040} refreshing={home.loading} onRefresh={() => { void home.reload(); void creds.reload(); }}>
            {/* Where am I */}
            <View style={{ flexDirection: 'row', gap: space.sm, marginBottom: space.md }}>
                <Pressable accessibilityRole="link" onPress={() => router.push('/work')}><Text style={{ color: c.primary, fontSize: font.label }}>Home</Text></Pressable>
                <Text style={{ color: c.textMuted }} accessibilityElementsHidden>›</Text>
                <Text style={{ color: c.text, fontWeight: '600', fontSize: font.label }}>My profile</Text>
            </View>

            {/* Who I am */}
            <View style={[card(c), { flexDirection: wide ? 'row' : 'column', alignItems: wide ? 'center' : 'stretch', gap: space.lg }]}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.lg, flex: 1 }}>
                    <PractitionerPhoto name={p.full_name} uri={photo} size={wide ? 96 : 64} />
                    <View style={{ flex: 1 }}>
                        <Text accessibilityRole="header" style={{ color: c.text, fontSize: wide ? 28 : 20, fontWeight: '700' }}>{p.full_name}</Text>
                        <Text style={{ color: c.textMuted, fontSize: 15, marginTop: 2 }}>{p.cadre_name}{councilLine(p.regulator, p.registration_number)}</Text>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.sm }}>
                            <Pill tone={r.approved ? 'success' : 'warning'} text={r.approved ? '✓ Approved' : 'Not yet approved'} />
                            <Pill tone="info" text={`${STAFF_GROUP[p.staff_group] || 'Clinical'} staff`} />
                            {clinical && r.bookable ? <Pill tone="info" text="Patients can book me" /> : null}
                        </View>
                    </View>
                </View>
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                    <Button title="Edit profile" kind="secondary" style={{ flex: wide ? undefined : 1 }} onPress={() => router.push('/work/profile')} />
                    <Button title="Start a visit" style={{ flex: wide ? undefined : 1 }} onPress={() => router.push('/work/patients')} />
                </View>
            </View>

            {/* One clear next step */}
            {next ? (
                <Pressable accessibilityRole="link" disabled={!next.to} onPress={() => next.to && router.push(next.to as never)}
                    style={{ backgroundColor: c.warningSoft, borderWidth: 1, borderColor: '#F0D49A', borderRadius: radius.md, padding: space.md, marginBottom: space.md,
                        flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm }}>
                    <Text style={{ color: c.warning, fontWeight: '700' }}>Next step</Text>
                    <Text style={{ color: c.text, flex: 1, minWidth: 200 }}>{next.text}</Text>
                    {next.to ? <Text style={{ color: c.primary, fontWeight: '600' }}>{next.link} ›</Text> : null}
                </Pressable>
            ) : null}
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}

            {/* Four short pages: tabs on a computer, a segmented switch on a phone */}
            {wide ? (
                <View accessibilityRole="tablist" style={{ flexDirection: 'row', borderBottomWidth: 1, borderBottomColor: c.border, marginBottom: space.lg }}>
                    {tabs.map(t => {
                        const on = t.value === tab;
                        return (
                            <Pressable key={t.value} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setTab(t.value)}
                                style={{ minHeight: 44, paddingHorizontal: space.lg, justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: on ? c.primary : 'transparent', marginBottom: -1 }}>
                                <Text style={{ color: on ? c.primary : c.textMuted, fontWeight: on ? '700' : '500', fontSize: 15 }}>{t.label}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            ) : (
                <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: c.surfaceMuted, borderRadius: radius.md, padding: 4, gap: 4, marginBottom: space.md }}>
                    {tabs.map(t => {
                        const on = t.value === tab;
                        return (
                            <Pressable key={t.value} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setTab(t.value)}
                                style={{ flex: 1, minHeight: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? c.surface : 'transparent' }}>
                                <Text style={{ color: on ? c.primary : c.textMuted, fontWeight: on ? '700' : '500', fontSize: 13 }} numberOfLines={1}>{t.short}</Text>
                            </Pressable>
                        );
                    })}
                </View>
            )}

            {tab === 'overview' ? (
                <View style={{ gap: space.lg }}>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
                        <Stat value={n.today} label="Visits today" onPress={() => router.push('/work/bookings')} />
                        <Stat value={n.waiting_confirmation} label="Requests to confirm" onPress={() => router.push('/work/bookings')} />
                        <Stat value={n.my_patients} label="My patients" onPress={() => router.push('/work/patients')} />
                        <Stat value={n.drafts} label="Records to finish" />
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.lg }}>
                        <Approval home={home.data} hasEmail={!!me?.user.email} />
                        <View style={[card(c), { flexGrow: 1, flexBasis: 320, marginBottom: 0 }]}>
                            <Text style={{ color: c.text, fontSize: 18, fontWeight: '700', marginBottom: space.sm }}>Patients I saw last</Text>
                            {!recent.length ? <Small>No patients yet. Start a visit to add your first.</Small> : null}
                            {recent.map(pt => (
                                <Pressable key={pt.id} accessibilityRole="link" onPress={() => router.push(`/work/registry/${pt.id}` as never)}
                                    style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, borderTopWidth: 1, borderTopColor: c.border }}>
                                    <PatientAvatar name={pt.full_name} sex={pt.sex} size={36} />
                                    <View style={{ flex: 1 }}>
                                        <Text style={{ color: c.text, fontWeight: '600' }}>{pt.full_name}</Text>
                                        <Text style={{ color: c.textMuted, fontSize: 13 }}>{pt.patient_number} · seen {formatDateTime(pt.last_seen_at)}</Text>
                                    </View>
                                    <Text style={{ color: c.primary, fontWeight: '600' }}>Open ›</Text>
                                </Pressable>
                            ))}
                        </View>
                    </View>
                </View>
            ) : null}

            {tab === 'docs' ? (
                <View style={[card(c), { padding: 0, overflow: 'hidden' }]}>
                    {p.regulator ? <DocRow name="Practising licence" sub={licence ? `${p.regulator}${licence.expires_on ? ` · expires ${formatDate(licence.expires_on)}` : ''}` : 'Not uploaded yet'}
                        status={licence ? statusWord(licence.status) : 'Needed'} ok={licence?.status === 'approved'} action={licence ? 'Replace' : 'Upload'} to="/work/documents" /> : null}
                    <DocRow name="National ID (NRC)" sub={latest('national_id')?.number || 'Not uploaded yet'} status={latest('national_id') ? statusWord(latest('national_id')!.status) : 'Needed'}
                        ok={latest('national_id')?.status === 'approved'} action={latest('national_id') ? 'View' : 'Upload'} to="/work/documents" />
                    <DocRow name="Confidentiality pledge" sub={r.pledge_signed ? `${p.regulator || 'Staff'} pledge` : 'Read and sign it'} status={r.pledge_signed ? 'Signed' : 'Not signed'}
                        ok={r.pledge_signed} action="Read" to="/work/pledge" />
                    {clinical ? <DocRow name="Equipment" sub={`${(equip.data?.equipment || []).filter(i => i.level === 'essential').length} essential items`}
                        status={r.equipment_ready ? 'All approved' : 'Some needed'} ok={r.equipment_ready} action="Manage" to="/work/equipment" last /> : null}
                </View>
            ) : null}

            {tab === 'work' ? <WorkSettings home={home.data} slots={hours.data?.slots || []} onSaved={async t => { setMsg({ tone: 'success', text: t }); await home.reload(); }}
                onError={t => setMsg({ tone: 'danger', text: t })} /> : null}

            {tab === 'account' ? <Account email={me?.user.email || null} phone={me?.user.phone || null} unread={n.unread}
                onSaved={async t => { setMsg({ tone: 'success', text: t }); await refresh(); }} onError={t => setMsg({ tone: 'danger', text: t })} signOut={() => { void signOut(); }} /> : null}
        </Screen>
    );
}

// ---------- pieces ----------
const card = (c: ReturnType<typeof useColors>) => ({ backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: radius.lg, padding: space.lg, marginBottom: space.md });
const statusWord = (s: string) => ({ approved: 'Approved', pending: 'Waiting for review', more_info: 'More information needed', rejected: 'Not accepted', expired: 'Expired' } as Record<string, string>)[s] || s;

function Pill({ text, tone }: { text: string; tone: 'success' | 'warning' | 'info' }) {
    const c = useColors();
    const [bg, fg] = { success: [c.successSoft, c.success], warning: [c.warningSoft, c.warning], info: [c.primarySoft, c.primary] }[tone];
    return <View style={{ backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 5 }}><Text style={{ color: fg, fontSize: 13, fontWeight: '600' }}>{text}</Text></View>;
}

function Stat({ value, label, onPress }: { value: number; label: string; onPress?: () => void }) {
    const c = useColors();
    return (
        <Pressable accessibilityRole={onPress ? 'link' : undefined} accessibilityLabel={`${label}: ${value}`} disabled={!onPress} onPress={onPress}
            style={({ pressed }) => ({ flexGrow: 1, flexBasis: 150, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderRadius: radius.lg, padding: space.md, opacity: pressed ? 0.85 : 1 })}>
            <Text style={{ color: c.text, fontSize: 28, fontWeight: '700' }}>{value}</Text>
            <Text style={{ color: c.textMuted, fontSize: 14 }}>{label}</Text>
        </Pressable>
    );
}

function Approval({ home, hasEmail }: { home: StaffHome; hasEmail: boolean }) {
    const c = useColors();
    const { profile: p, readiness: r } = home;
    const checks = [
        { done: hasEmail, label: 'Email added' },
        { done: !!p.has_photo, label: p.photo_pending ? 'Profile photo (waiting for review)' : 'Profile photo approved' },
        ...(p.regulator ? [{ done: r.licence_current, label: 'Practising licence approved' }] : []),
        { done: r.pledge_signed, label: 'Confidentiality pledge signed' },
        ...(p.staff_group === 'clinical' ? [{ done: r.equipment_ready, label: 'Essential equipment approved' }] : []),
        { done: r.verification_status === 'approved', label: 'Verified by a reviewer' },
    ];
    const done = checks.filter(x => x.done).length;
    return (
        <View style={[card(c), { flexGrow: 1, flexBasis: 320, marginBottom: 0 }]}>
            <Text style={{ color: c.text, fontSize: 18, fontWeight: '700' }}>Getting approved</Text>
            <Small>{done} of {checks.length} checks done</Small>
            <View accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: checks.length, now: done }}
                style={{ height: 8, borderRadius: radius.pill, backgroundColor: c.surfaceMuted, overflow: 'hidden', marginVertical: space.sm }}>
                <View style={{ width: `${(done / checks.length) * 100}%`, height: '100%', backgroundColor: done === checks.length ? c.success : c.primary }} />
            </View>
            {checks.map(x => (
                <View key={x.label} style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm, borderTopWidth: 1, borderTopColor: c.border }}>
                    <View style={{ width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: x.done ? c.successSoft : c.warningSoft }}>
                        <Text style={{ color: x.done ? c.success : c.warning, fontWeight: '700', fontSize: 12 }}>{x.done ? '✓' : '!'}</Text>
                    </View>
                    <Text style={{ color: c.text, flex: 1 }}>{x.label}</Text>
                </View>
            ))}
        </View>
    );
}

function DocRow({ name, sub, status, ok, action, to, last }: { name: string; sub: string; status: string; ok: boolean; action: string; to: string; last?: boolean }) {
    const c = useColors();
    return (
        <Pressable accessibilityRole="link" accessibilityLabel={`${name}: ${status}. ${action}`} onPress={() => router.push(to as never)}
            style={({ pressed }) => ({ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.md, padding: space.lg, minHeight: 56,
                borderBottomWidth: last ? 0 : 1, borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceMuted : 'transparent' })}>
            <View style={{ flex: 1, minWidth: 180 }}>
                <Text style={{ color: c.text, fontWeight: '600', fontSize: 16 }}>{name}</Text>
                <Text style={{ color: c.textMuted, fontSize: 14 }}>{sub}</Text>
            </View>
            <Pill tone={ok ? 'success' : 'warning'} text={status} />
            <Text style={{ color: c.primary, fontWeight: '600' }}>{action} ›</Text>
        </Pressable>
    );
}

function WorkSettings({ home, slots, onSaved, onError }: { home: StaffHome; slots: WeeklySlot[]; onSaved: (t: string) => Promise<void>; onError: (t: string) => void }) {
    const c = useColors();
    const p = home.profile;
    const clinical = p.staff_group === 'clinical';
    const [address, setAddress] = useState(p.practice_address || '');
    const [radiusKm, setRadiusKm] = useState(p.service_radius_km ? String(Number(p.service_radius_km)) : '');
    const [clinic, setClinic] = useState(p.offers_clinic_visits);
    const [homeVisits, setHomeVisits] = useState(p.offers_home_visits);
    const [tele, setTele] = useState(p.offers_teleconsult);
    const [nearby, setNearby] = useState(p.notify_nearby !== false);
    const [busy, setBusy] = useState(false);
    useEffect(() => { setNearby(p.notify_nearby !== false); }, [p.notify_nearby]);
    const hoursText = useMemo(() => slots.length
        ? slots.map(s => `${DAYS[s.weekday]} ${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`).join(', ') : 'Not set yet', [slots]);
    async function save() {
        setBusy(true);
        try {
            await api('/practitioner/profile', { method: 'PUT', body: {
                practice_address: address.trim() || undefined, service_radius_km: radiusKm || undefined, notify_nearby: nearby,
                ...(clinical ? { offers_clinic_visits: clinic, offers_home_visits: homeVisits, offers_teleconsult: tele } : {}),
            } });
            await onSaved('Work settings saved.');
        } catch (e) { onError(formError(e).message); } finally { setBusy(false); }
    }
    return (
        <View style={card(c)}>
            <Field label="Practice address" value={address} onChangeText={setAddress} />
            <Field label="Distance for nearby requests (km)" value={radiusKm} onChangeText={setRadiusKm} keyboardType="decimal-pad" hint="Up to 100 km. Empty means 25 km." />
            {clinical ? (
                <>
                    <Text style={{ color: c.text, fontWeight: '600', fontSize: font.label, marginBottom: space.xs }}>Visits I offer</Text>
                    <Check label="At my clinic" checked={clinic} onChange={setClinic} />
                    <Check label="At the patient's home" checked={homeVisits} onChange={setHomeVisits} />
                    <Check label="By phone or video" checked={tele} onChange={setTele} />
                    <Gap size={space.sm} />
                </>
            ) : null}
            <Text style={{ color: c.text, fontWeight: '600', fontSize: font.label, marginBottom: space.xs }}>Notifications</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 }}>
                <Text style={{ color: c.text, flex: 1, fontSize: font.body }}>Tell me about requests near me</Text>
                <Switch value={nearby} onValueChange={setNearby} accessibilityLabel="Tell me about requests near me" />
            </View>
            <View style={{ borderTopWidth: 1, borderTopColor: c.border, marginTop: space.md, paddingTop: space.md, gap: space.sm }}>
                {clinical ? (
                    <Pressable accessibilityRole="link" onPress={() => router.push('/work/availability')}>
                        <Text style={{ color: c.primary, fontWeight: '600' }}>Set my weekly hours ›</Text>
                        <Small>{hoursText}</Small>
                    </Pressable>
                ) : null}
                <Button title="Save changes" busy={busy} onPress={() => { void save(); }} />
            </View>
        </View>
    );
}

function Account({ email, phone, unread, onSaved, onError, signOut }: {
    email: string | null; phone: string | null; unread: number; onSaved: (t: string) => Promise<void>; onError: (t: string) => void; signOut: () => void;
}) {
    const c = useColors();
    const [edit, setEdit] = useState<'email' | 'password' | null>(null);
    const [newEmail, setNewEmail] = useState(email || '');
    const [pw, setPw] = useState({ current: '', next: '' });
    const [busy, setBusy] = useState(false);
    async function run(fn: () => Promise<{ message: string }>) {
        setBusy(true);
        try { const r = await fn(); setEdit(null); setPw({ current: '', next: '' }); await onSaved(r.message); }
        catch (e) { const f = formError(e); onError(Object.values(f.fields)[0] || f.message); } finally { setBusy(false); }
    }
    const Row = ({ label, value, onPress, last }: { label: string; value: string; onPress?: () => void; last?: boolean }) => (
        <Pressable accessibilityRole={onPress ? 'button' : undefined} disabled={!onPress} onPress={onPress}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, minHeight: 56,
                borderBottomWidth: last ? 0 : 1, borderBottomColor: c.border, backgroundColor: pressed ? c.surfaceMuted : 'transparent' })}>
            <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontWeight: '600' }}>{label}</Text>
                <Text style={{ color: c.textMuted, fontSize: 14 }}>{value}</Text>
            </View>
            {onPress ? <Text style={{ color: c.primary, fontWeight: '600', fontSize: 18 }}>›</Text> : null}
        </Pressable>
    );
    return (
        <>
            <View style={[card(c), { padding: 0, overflow: 'hidden' }]}>
                <Row label="Email" value={email || 'Add your email (staff must have one)'} onPress={() => setEdit(edit === 'email' ? null : 'email')} />
                <Row label="Phone" value={phone || 'No phone'} />
                <Row label="Password" value="Change your password" onPress={() => setEdit(edit === 'password' ? null : 'password')} />
                <Row label="Notifications" value={unread ? `${unread} new · see all` : 'See all notifications'} onPress={() => router.push('/work/notifications')} last />
            </View>
            {edit === 'email' ? (
                <View style={card(c)}>
                    <Field label="Email" value={newEmail} onChangeText={setNewEmail} keyboardType="email-address" autoCapitalize="none" autoComplete="email" />
                    <Button title="Save email" busy={busy} disabled={!newEmail.includes('@')}
                        onPress={() => { void run(() => api('/auth/email', { method: 'PUT', body: { email: newEmail.trim() } })); }} />
                </View>
            ) : null}
            {edit === 'password' ? (
                <View style={card(c)}>
                    <Field label="Current password" value={pw.current} onChangeText={t => setPw(x => ({ ...x, current: t }))} secureTextEntry autoComplete="current-password" />
                    <Field label="New password" value={pw.next} onChangeText={t => setPw(x => ({ ...x, next: t }))} secureTextEntry autoComplete="new-password"
                        hint="At least 10 characters, with letters and numbers." />
                    <Button title="Change password" busy={busy} disabled={!pw.current || !pw.next}
                        onPress={() => { void run(() => api('/auth/password', { method: 'POST', body: { current_password: pw.current, new_password: pw.next } })); }} />
                </View>
            ) : null}
            <Button title="Sign out" kind="danger" onPress={signOut} />
        </>
    );
}
