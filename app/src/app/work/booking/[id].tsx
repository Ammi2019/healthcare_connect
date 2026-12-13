// A booking, from the health worker's side, with every action they can take:
//   requested   -> confirm, or decline (cancel with a reason)
//   confirmed   -> check in (location captured automatically when possible, never required),
//                  mark a no-show, cancel
//   in_progress -> check out
//   any time    -> open the patient's file once the patient has approved access
//   with access -> start or open the clinician workspace form (the assessment) for this visit
import { useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { tryPosition } from '@/lib/location';
import { Linking, View } from 'react-native';
import { api, type WorkerBooking } from '@/lib/api';
import { BOOKING_STATUS, formatDateTime, formatStamp, formatTime, money, statusTone, VISIT_TYPE } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Choice, Field, Heading, Loading, Notice, Row, Screen, Small, Title } from '@/ui/components';
import { space } from '@/ui/theme';


export default function WorkBooking() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const { data, error, reload } = useApi<{ booking: WorkerBooking }>(`/bookings/${id}`);
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
    const [panel, setPanel] = useState<'cancel' | 'access' | null>(null);
    const [reason, setReason] = useState('');
    const [scope, setScope] = useState<'single_visit' | 'ongoing'>('single_visit');

    // A new record starts from the Services menu (General Cases, Maternity, Physio ...), which
    // opens the chosen service's assessment format.
    // A visit can hold several assessments (migration 017); each opens on its own.
    function newAssessment() { router.push(`/work/services/${id}`); }

    async function act(name: string, path: string, body?: object, done?: string) {
        setBusy(name); setMsg(null);
        try {
            const r = await api<{ message: string; distance_from_visit_km?: string }>(`/bookings/${id}/${path}`, { method: 'POST', body: body || {} });
            setMsg({ tone: 'success', text: done || r.message + (r.distance_from_visit_km ? ` You are ${r.distance_from_visit_km} km from the pin.` : '') });
            setPanel(null); setReason('');
            await reload();
        } catch (e) { setMsg({ tone: 'danger', text: formError(e).message }); } finally { setBusy(null); }
    }

    // Check-in and check-out send where you are when the device can tell; without it the visit
    // still goes ahead (owner's rule: location never stops a visit).
    async function withLocation(name: 'check-in' | 'check-out') {
        setBusy(name); setMsg(null);
        const point = await tryPosition();
        await act(name, name, point || {});
    }

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const b = data.booking;
    const open = b.status === 'requested' || b.status === 'confirmed';

    return (
        <Screen onRefresh={reload}>
            <Badge tone={statusTone(b.status)} text={BOOKING_STATUS[b.status]} />
            <Title>{formatDateTime(b.starts_at)}–{formatTime(b.ends_at)}</Title>
            {msg ? <Notice tone={msg.tone} text={msg.text} /> : null}

            <Card>
                <Row label="Patient number" value={b.patient.number} />
                <Row label="Patient" value={`${b.patient.name}${b.patient.age !== null ? `, ${b.patient.age} years` : ''}, ${b.patient.sex}`} />
                <Row label="Visit" value={VISIT_TYPE[b.type]} />
                <Row label="Fee" value={money(b.fee)} />
                {b.reason ? <Row label="Reason" value={b.reason} /> : null}
                {b.visit?.distance_km ? <Row label="Distance" value={`${b.visit.distance_km} km from your base`} /> : null}
                {b.visit?.landmarks ? <Row label="Landmarks" value={b.visit.landmarks} /> : null}
                {b.patient.phone ? <Row label="Phone" value={b.patient.phone} /> : null}
                {b.cancel_reason ? <Row label="Cancelled because" value={b.cancel_reason} /> : null}
            </Card>

            <View style={{ gap: space.sm }}>
                {b.patient.phone ? <Button title={`Call ${b.patient.phone}`} kind="secondary" onPress={() => Linking.openURL(`tel:${b.patient.phone}`)} /> : null}
                {b.visit?.latitude ? <Button title="Directions to the home" kind="secondary"
                    onPress={() => Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${b.visit!.latitude},${b.visit!.longitude}`)} /> : null}

                {b.status === 'requested' ? <Button title="Confirm this visit" onPress={() => act('confirm', 'confirm')} busy={busy === 'confirm'} /> : null}
                {b.status === 'confirmed' ? <Button title="Check in (start the visit)" onPress={() => withLocation('check-in')} busy={busy === 'check-in'} /> : null}
                {b.status === 'in_progress' ? <Button title="Check out (end the visit)" onPress={() => withLocation('check-out')} busy={busy === 'check-out'} /> : null}
                {b.status === 'confirmed' ? <Button title="Patient did not come" kind="secondary" onPress={() => act('no-show', 'no-show')} busy={busy === 'no-show'} /> : null}
            </View>

            <Heading>Assessments</Heading>
            {(b.encounters || []).map(a => (
                <Card key={a.id} onPress={a.mine ? () => router.push(`/work/assessment/${a.id}`) : undefined}
                    accessibilityLabel={`${a.title}, ${formatStamp(a.encounter_at)}, by ${a.practitioner_name}`}>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginBottom: space.xs }}>
                        <Badge tone={a.signed ? 'success' : 'warning'} text={a.signed ? 'Signed' : 'Draft'} />
                        {a.signed ? <Badge tone={a.open ? 'info' : 'neutral'} text={a.open ? 'Open for editing' : 'Closed'} /> : null}
                    </View>
                    <Body style={{ fontWeight: '700' }}>{a.title}</Body>
                    <Small muted={false}>{formatStamp(a.encounter_at)}</Small>
                    <Small>By {a.practitioner_name} · {a.cadre_name}{a.edited_at ? ` · last edited ${formatStamp(a.edited_at)}` : ''}</Small>
                </Card>
            ))}
            {!(b.encounters || []).length ? <Small>No assessment yet for this visit.</Small> : null}
            {!['cancelled', 'no_show'].includes(b.status) ? (
                <>
                    <Button title={(b.encounters || []).length ? 'Start another assessment' : 'Choose the service and start an assessment'} onPress={newAssessment} />
                    <Small>Pick the service (General Cases, Maternity, Physio …); each opens its own standard assessment format. A visit can have several assessments.</Small>
                </>
            ) : null}

            <Heading>Patient file</Heading>
            {b.file_access ? (
                <>
                    <Notice tone="success" text="The patient has allowed you to open their file." />
                    <Button title="Open the patient's file" kind="secondary" onPress={() => router.push(`/work/patient/${b.patient.id}`)} />
                </>
            ) : open || b.status === 'in_progress' ? (
                panel === 'access' ? (
                    <Card>
                        <Field label="Why do you need the file?" value={reason} onChangeText={setReason} multiline
                            placeholder="To review your history before the visit" hint="The patient sees this and decides." />
                        <Choice label="For how long?" value={scope} onChange={setScope} options={[
                            { value: 'single_visit', label: 'This visit' }, { value: 'ongoing', label: 'Ongoing care' },
                        ]} />
                        <Button title="Send request to the patient" onPress={() => act('access', 'request-access', { reason: reason.trim(), scope }, 'Request sent. The patient will approve or decline it.')}
                            busy={busy === 'access'} disabled={reason.trim().length < 5} />
                    </Card>
                ) : (
                    <>
                        <Small>You can only open the file after the patient approves your request.</Small>
                        <View style={{ height: space.sm }} />
                        <Button title="Ask the patient for access" kind="secondary" onPress={() => setPanel('access')} />
                    </>
                )
            ) : <Small>No access to this patient's file.</Small>}

            {open ? (
                <>
                    <Heading>{b.status === 'requested' ? 'Decline' : 'Cancel'}</Heading>
                    {panel === 'cancel' ? (
                        <Card>
                            <Field label="Reason (the patient sees this)" value={reason} onChangeText={setReason} placeholder="Called to an emergency" />
                            <Button title={b.status === 'requested' ? 'Decline request' : 'Cancel visit'} kind="danger"
                                onPress={() => act('cancel', 'cancel', { reason: reason.trim() })} busy={busy === 'cancel'} disabled={reason.trim().length < 3} />
                        </Card>
                    ) : <Button title={b.status === 'requested' ? 'Decline this request' : 'Cancel this visit'} kind="secondary" onPress={() => setPanel('cancel')} />}
                </>
            ) : null}
        </Screen>
    );
}
