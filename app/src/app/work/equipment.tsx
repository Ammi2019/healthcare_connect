// The equipment checklist for the worker's cadre: add a photo (and serial number or
// calibration date where needed) for each item; a verifier checks them.
import { useState } from 'react';
import * as DocumentPicker from 'expo-document-picker';
import { View } from 'react-native';
import { apiUpload, type EquipmentItem, type PickedFile } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { formError, useApi } from '@/lib/useApi';
import { Badge, Body, Button, Card, Field, Heading, Notice, Screen, Small } from '@/ui/components';
import { DateField } from '@/ui/DateField';
import { space } from '@/ui/theme';

const today = new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 10);
const TONE: Record<string, 'success' | 'warning' | 'danger' | 'info'> = { approved: 'success', pending: 'info', more_info: 'warning', rejected: 'danger', expired: 'danger' };

function ItemCard({ item, onSaved }: { item: EquipmentItem; onSaved: () => void }) {
    const [open, setOpen] = useState(false);
    const [file, setFile] = useState<PickedFile | null>(null);
    const [serial, setSerial] = useState('');
    const [calibrated, setCalibrated] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<{ message: string; fields: Record<string, string> } | null>(null);

    async function pick() {
        const r = await DocumentPicker.getDocumentAsync({ type: ['image/jpeg', 'image/png', 'application/pdf'], copyToCacheDirectory: true });
        if (!r.canceled && r.assets?.[0]) setFile(r.assets[0]);
    }
    async function save() {
        setBusy(true); setErr(null);
        try {
            await apiUpload(`/practitioner/equipment/${item.item_id}`, { serial_number: serial.trim(), calibration_date: calibrated }, file, 'PUT');
            setOpen(false); setFile(null); onSaved();
        } catch (e) { setErr(formError(e)); } finally { setBusy(false); }
    }

    return (
        <Card>
            <View style={{ flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' }}>
                <Badge tone={item.level === 'essential' ? 'warning' : 'neutral'} text={item.level === 'essential' ? 'Essential' : 'Recommended'} />
                {item.status ? <Badge tone={TONE[item.status] || 'info'} text={item.status === 'more_info' ? 'More information needed' : item.status} /> : <Badge text="Not added" />}
            </View>
            <Body style={{ fontWeight: '600', marginTop: 6 }}>{item.name}</Body>
            {item.serial_number ? <Small>Serial: {item.serial_number}</Small> : null}
            {item.expires_on ? <Small>Valid until {formatDate(item.expires_on)}</Small> : null}
            {item.review_note ? <Small muted={false}>Verifier: {item.review_note}</Small> : null}
            <View style={{ height: space.sm }} />
            {!open ? (
                <Button title={item.status ? 'Update' : 'Add photo'} kind="secondary" onPress={() => setOpen(true)} />
            ) : (
                <View>
                    {err ? <Notice tone="danger" text={err.message} /> : null}
                    <Button title={file ? `Chosen: ${file.name}` : 'Choose a clear photo of the item'} kind="secondary" onPress={pick} />
                    {err?.fields.file ? <Small muted={false}>{err.fields.file}</Small> : null}
                    <View style={{ height: space.md }} />
                    {item.needs_serial_or_calibration ? (
                        <>
                            <Field label="Serial number" value={serial} onChangeText={setSerial} error={err?.fields.serial_number} />
                            <DateField label="Or: last calibration date" value={calibrated} onChange={setCalibrated} max={today} />
                        </>
                    ) : null}
                    <Button title="Send for checking" onPress={save} busy={busy} disabled={!file && !item.has_evidence} />
                </View>
            )}
        </Card>
    );
}

export default function Equipment() {
    const { data, reload } = useApi<{ equipment: EquipmentItem[] }>('/practitioner/equipment');
    return (
        <Screen onRefresh={reload}>
            <Notice text="Every essential item must be checked before patients can book you. Any change sends the item back for checking." />
            <Heading>Checklist for your cadre</Heading>
            {data?.equipment.map(i => <ItemCard key={i.item_id} item={i} onSaved={reload} />)}
        </Screen>
    );
}
