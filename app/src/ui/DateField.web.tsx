// Date field with a calendar, in the browser: uses the browser's own date picker
// (<input type="date">), which every modern browser shows as a calendar.
import { createElement, useState } from 'react';
import { Text, View } from 'react-native';
import type { DateFieldProps } from './DateField';
import { font, radius, space, useColors } from './theme';

export function DateField({ label, value, onChange, min, max, error, hint }: DateFieldProps) {
    const c = useColors();
    const [focused, setFocused] = useState(false);
    return (
        <View style={{ marginBottom: space.md }}>
            <Text style={{ fontSize: font.label, fontWeight: '600', marginBottom: space.xs, color: c.text }}>{label}</Text>
            {createElement('input', {
                type: 'date',
                value,
                min,
                max,
                'aria-label': label,
                'aria-invalid': !!error,
                onChange: (e: { target: { value: string } }) => onChange(e.target.value),
                onFocus: () => setFocused(true),
                onBlur: () => setFocused(false),
                style: {
                    minHeight: 48, boxSizing: 'border-box', width: '100%', padding: `0 ${space.md}px`,
                    fontSize: font.body, fontFamily: 'inherit', color: c.text, backgroundColor: c.surface,
                    border: `1px solid ${error ? c.danger : focused ? c.primary : c.border}`, borderRadius: radius.md,
                    outline: 'none', colorScheme: 'light dark',
                },
            })}
            {error ? <Text style={{ color: c.danger, fontSize: font.small, marginTop: space.xs }}>{error}</Text>
                : hint ? <Text style={{ color: c.textMuted, fontSize: font.small, marginTop: space.xs }}>{hint}</Text> : null}
        </View>
    );
}
