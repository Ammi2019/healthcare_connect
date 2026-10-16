// Date field with a calendar, on phones.
//   Android: the system calendar dialog, opening on the year list (quick for a date of birth)
//   iPhone:  a wheel picker that opens under the field, with a Done button
// The web version is DateField.web.tsx (the browser's own calendar).
// Value in and out is a plain "YYYY-MM-DD" string.
import { useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { formatDate } from '@/lib/format';
import { Button } from './components';
import { font, radius, space, useColors } from './theme';

export type DateFieldProps = {
    label: string;
    value: string;                 // "YYYY-MM-DD" or ""
    onChange: (ymd: string) => void;
    min?: string;                  // "YYYY-MM-DD"
    max?: string;
    error?: string;
    hint?: string;
    placeholder?: string;
};

const toDate = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d); };
const toYmd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function DateField({ label, value, onChange, min, max, error, hint, placeholder = 'Choose a date' }: DateFieldProps) {
    const c = useColors();
    const [open, setOpen] = useState(false);
    const start = value ? toDate(value) : max ? toDate(max) : new Date();
    const limits = { minimumDate: min ? toDate(min) : undefined, maximumDate: max ? toDate(max) : undefined };

    function show() {
        if (Platform.OS === 'android') {
            DateTimePickerAndroid.open({
                value: start, mode: 'date', startOnYearSelection: true, ...limits,
                onValueChange: (_e, d) => onChange(toYmd(d)),
            });
        } else {
            setOpen(o => !o);
        }
    }

    return (
        <View style={{ marginBottom: space.md }}>
            <Text style={{ fontSize: font.label, fontWeight: '600', marginBottom: space.xs, color: c.text }}>{label}</Text>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${label}: ${value ? formatDate(value) : 'not chosen'}. Opens a calendar.`}
                onPress={show}
                style={{
                    minHeight: 48, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, justifyContent: 'center',
                    borderColor: error ? c.danger : open ? c.primary : c.border, backgroundColor: c.surface,
                }}>
                <Text style={{ fontSize: font.body, color: value ? c.text : c.textMuted }}>{value ? formatDate(value) : placeholder}</Text>
            </Pressable>
            {open && Platform.OS === 'ios' ? (
                <View>
                    <DateTimePicker value={start} mode="date" display="spinner" {...limits}
                        onValueChange={(_e, d) => onChange(toYmd(d))} />
                    <Button title="Done" kind="secondary" onPress={() => { if (!value) onChange(toYmd(start)); setOpen(false); }} />
                </View>
            ) : null}
            {error ? <Text style={{ color: c.danger, fontSize: font.small, marginTop: space.xs }}>{error}</Text>
                : hint ? <Text style={{ color: c.textMuted, fontSize: font.small, marginTop: space.xs }}>{hint}</Text> : null}
        </View>
    );
}
