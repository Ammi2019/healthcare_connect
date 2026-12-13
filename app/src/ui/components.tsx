// Building blocks used by every screen: page, text, buttons, form fields, cards and messages.
// Kept small on purpose: no UI library, so the app stays light on mobile data.
import { useState, type ReactNode } from 'react';
import {
    ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, useWindowDimensions, View,
    type TextInputProps, type ViewStyle
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { font, radius, space, useColors } from './theme';

// ---------- Page ----------
export function Screen({ children, refreshing, onRefresh, edges = ['bottom'], maxWidth = 640 }: {
    children: ReactNode; refreshing?: boolean; onRefresh?: () => void; edges?: ('top' | 'bottom')[];
    maxWidth?: number;   // reading width; dashboards such as My profile use more of a wide screen
}) {
    const c = useColors();
    return (
        <SafeAreaView edges={edges} style={{ flex: 1, backgroundColor: c.background }}>
            <ScrollView
                contentContainerStyle={styles.page}
                keyboardShouldPersistTaps="handled"
                refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}>
                <View style={[styles.column, { maxWidth }]}>{children}</View>
            </ScrollView>
        </SafeAreaView>
    );
}

export function Loading() {
    const c = useColors();
    return <View style={[styles.center, { backgroundColor: c.background }]}><ActivityIndicator color={c.primary} size="large" /></View>;
}

// ---------- Text ----------
export function Title({ children }: { children: ReactNode }) {
    const c = useColors();
    return <Text accessibilityRole="header" style={{ fontSize: font.title, fontWeight: '700', color: c.text, marginBottom: space.sm }}>{children}</Text>;
}
export function Heading({ children }: { children: ReactNode }) {
    const c = useColors();
    return <Text accessibilityRole="header" style={{ fontSize: font.heading, fontWeight: '600', color: c.text, marginTop: space.lg, marginBottom: space.sm }}>{children}</Text>;
}
export function Body({ children, muted, style }: { children: ReactNode; muted?: boolean; style?: object }) {
    const c = useColors();
    return <Text style={[{ fontSize: font.body, lineHeight: 22, color: muted ? c.textMuted : c.text }, style]}>{children}</Text>;
}
export function Small({ children, muted = true }: { children: ReactNode; muted?: boolean }) {
    const c = useColors();
    return <Text style={{ fontSize: font.small, lineHeight: 18, color: muted ? c.textMuted : c.text }}>{children}</Text>;
}

// ---------- Buttons ----------
type ButtonKind = 'primary' | 'secondary' | 'danger' | 'ghost';
export function Button({ title, onPress, kind = 'primary', disabled, busy, style }: {
    title: string; onPress: () => void; kind?: ButtonKind; disabled?: boolean; busy?: boolean; style?: ViewStyle;
}) {
    const c = useColors();
    const bg = { primary: c.primary, secondary: c.surface, danger: c.danger, ghost: 'transparent' }[kind];
    const fg = { primary: c.primaryText, secondary: c.primary, danger: '#FFFFFF', ghost: c.primary }[kind];
    const off = disabled || busy;
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: !!off, busy: !!busy }}
            disabled={off}
            onPress={onPress}
            style={({ pressed }) => [
                styles.button,
                { backgroundColor: bg, borderColor: kind === 'secondary' ? c.border : bg, opacity: off ? 0.5 : pressed ? 0.85 : 1 },
                style,
            ]}>
            {busy ? <ActivityIndicator color={fg} /> : <Text style={{ color: fg, fontSize: font.body, fontWeight: '600' }}>{title}</Text>}
        </Pressable>
    );
}

/** A row of pill-shaped choices; one selected. */
export function Choice<T extends string>({ options, value, onChange, label }: {
    options: { value: T; label: string }[]; value: T | null; onChange: (v: T) => void; label?: string;
}) {
    const c = useColors();
    return (
        <View style={{ marginBottom: space.md }}>
            {label ? <Text style={[styles.label, { color: c.text }]}>{label}</Text> : null}
            <View style={styles.wrap} accessibilityRole="radiogroup">
                {options.map(o => {
                    const on = o.value === value;
                    return (
                        <Pressable
                            key={o.value}
                            accessibilityRole="radio"
                            accessibilityState={{ selected: on }}
                            onPress={() => onChange(o.value)}
                            style={[styles.pill, { backgroundColor: on ? c.primary : c.surface, borderColor: on ? c.primary : c.border }]}>
                            <Text style={{ color: on ? c.primaryText : c.text, fontSize: font.label, fontWeight: on ? '600' : '400' }}>{o.label}</Text>
                        </Pressable>
                    );
                })}
            </View>
        </View>
    );
}

// ---------- Form field ----------
export function Field({ label, error, hint, ...input }: TextInputProps & { label: string; error?: string; hint?: string }) {
    const c = useColors();
    const [focused, setFocused] = useState(false);
    return (
        <View style={{ marginBottom: space.md }}>
            <Text style={[styles.label, { color: c.text }]}>{label}</Text>
            <TextInput
                accessibilityLabel={label}
                placeholderTextColor={c.textMuted}
                {...input}
                onFocus={e => { setFocused(true); input.onFocus?.(e); }}
                onBlur={e => { setFocused(false); input.onBlur?.(e); }}
                style={[styles.input, {
                    color: c.text, backgroundColor: c.surface,
                    borderColor: error ? c.danger : focused ? c.primary : c.border,
                    minHeight: input.multiline ? 88 : 48, textAlignVertical: input.multiline ? 'top' : 'center',
                }]}
            />
            {error ? <Text style={{ color: c.danger, fontSize: font.small, marginTop: space.xs }}>{error}</Text>
                : hint ? <Text style={{ color: c.textMuted, fontSize: font.small, marginTop: space.xs }}>{hint}</Text> : null}
        </View>
    );
}

// ---------- Cards and messages ----------
export function Card({ children, onPress, accessibilityLabel }: { children: ReactNode; onPress?: () => void; accessibilityLabel?: string }) {
    const c = useColors();
    const style = [styles.card, { backgroundColor: c.surface, borderColor: c.border }];
    if (!onPress) return <View style={style}>{children}</View>;
    return (
        <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel} onPress={onPress}
            style={({ pressed }) => [...style, { opacity: pressed ? 0.85 : 1 }]}>
            {children}
        </Pressable>
    );
}

type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export function Badge({ text, tone = 'neutral' }: { text: string; tone?: Tone }) {
    const c = useColors();
    const map = {
        neutral: [c.surfaceMuted, c.textMuted], info: [c.primarySoft, c.primary], success: [c.successSoft, c.success],
        warning: [c.warningSoft, c.warning], danger: [c.dangerSoft, c.danger],
    } as const;
    const [bg, fg] = map[tone];
    return (
        <View style={{ alignSelf: 'flex-start', backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3 }}>
            <Text style={{ color: fg, fontSize: 12, fontWeight: '600' }}>{text}</Text>
        </View>
    );
}

export function Notice({ text, tone = 'info' }: { text: string; tone?: Tone }) {
    const c = useColors();
    const map = { neutral: [c.surfaceMuted, c.text], info: [c.primarySoft, c.text], success: [c.successSoft, c.text], warning: [c.warningSoft, c.text], danger: [c.dangerSoft, c.danger] } as const;
    const [bg, fg] = map[tone];
    return (
        <View accessibilityRole={tone === 'danger' ? 'alert' : undefined} style={{ backgroundColor: bg, borderRadius: radius.md, padding: space.md, marginBottom: space.md,
            borderWidth: 1, borderColor: tone === 'warning' ? c.warningBorder : 'transparent' }}>
            <Text style={{ color: fg, fontSize: font.label, lineHeight: 20 }}>{text}</Text>
        </View>
    );
}

export function Empty({ title, text }: { title: string; text?: string }) {
    const c = useColors();
    return (
        <View style={{ alignItems: 'center', paddingVertical: space.xxl, paddingHorizontal: space.lg }}>
            <Text style={{ color: c.text, fontSize: font.body, fontWeight: '600', marginBottom: space.xs, textAlign: 'center' }}>{title}</Text>
            {text ? <Text style={{ color: c.textMuted, fontSize: font.label, textAlign: 'center' }}>{text}</Text> : null}
        </View>
    );
}

/** A label/value line inside a card. */
export function Row({ label, value }: { label: string; value: ReactNode }) {
    const c = useColors();
    return (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: space.md, paddingVertical: 6 }}>
            <Text style={{ color: c.textMuted, fontSize: font.label, flexShrink: 0 }}>{label}</Text>
            <Text style={{ color: c.text, fontSize: font.label, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
        </View>
    );
}

export function Gap({ size = space.md }: { size?: number }) { return <View style={{ height: size }} />; }

// ---------- Tabs inside a screen ----------
// As in the mockup: underlined tabs on a computer, a segmented switch on a phone.
export function TabBar<T extends string>({ tabs, value, onChange }: { tabs: { value: T; label: string }[]; value: T; onChange: (v: T) => void }) {
    const c = useColors();
    const phone = useWindowDimensions().width < 600;
    if (phone) {
        return (
            <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: c.surfaceMuted, borderRadius: radius.md, padding: 4, gap: 4, marginBottom: space.md }}>
                {tabs.map(t => {
                    const on = t.value === value;
                    return (
                        <Pressable key={t.value} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(t.value)}
                            style={{ flex: 1, minHeight: 40, borderRadius: 9, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4,
                                backgroundColor: on ? c.surface : 'transparent' }}>
                            <Text style={{ color: on ? c.primary : c.textMuted, fontWeight: on ? '700' : '500', fontSize: font.label }} numberOfLines={1}>{t.label}</Text>
                        </Pressable>
                    );
                })}
            </View>
        );
    }
    return (
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', gap: space.lg, borderBottomWidth: 1, borderBottomColor: c.border, marginBottom: space.md }}>
            {tabs.map(t => {
                const on = t.value === value;
                return (
                    <Pressable key={t.value} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => onChange(t.value)}
                        style={{ alignItems: 'center', paddingVertical: space.md, paddingHorizontal: 2, borderBottomWidth: 3, borderBottomColor: on ? c.primary : 'transparent', marginBottom: -1 }}>
                        <Text style={{ color: on ? c.primary : c.textMuted, fontWeight: on ? '700' : '500', fontSize: 15 }} numberOfLines={1}>{t.label}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

// ---------- Tick box ----------
export function Check({ label, checked, onChange, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
    const c = useColors();
    return (
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled: !!disabled }} accessibilityLabel={label}
            disabled={disabled} onPress={() => onChange(!checked)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 40, opacity: disabled ? 0.6 : 1 }}>
            <View style={{ width: 22, height: 22, borderRadius: 4, borderWidth: 2, borderColor: checked ? c.primary : c.border,
                backgroundColor: checked ? c.primary : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                {checked ? <Text style={{ color: c.primaryText, fontWeight: '700', fontSize: 14 }}>✓</Text> : null}
            </View>
            <Text style={{ flex: 1, color: c.text, fontSize: font.body }}>{label}</Text>
        </Pressable>
    );
}

const styles = StyleSheet.create({
    page: { padding: space.lg, paddingBottom: space.xxl, flexGrow: 1 },
    column: { width: '100%', maxWidth: 640, alignSelf: 'center' },   // comfortable reading width on tablets and desktop
    center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    button: { minHeight: 44, borderRadius: radius.button, borderWidth: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.lg },
    label: { fontSize: font.label, fontWeight: '600', marginBottom: space.xs },
    input: { borderWidth: 1, borderRadius: radius.button, paddingHorizontal: space.md, paddingVertical: space.sm, fontSize: font.body },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    pill: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: space.md, paddingVertical: space.sm, minHeight: 40, justifyContent: 'center' },
    card: { borderWidth: 1, borderRadius: radius.card, padding: space.lg, marginBottom: space.md },
});
