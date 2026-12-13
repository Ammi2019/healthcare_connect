// Building blocks for the staff screens, in the look of the staff profile mockup: a white header card, number tiles, quick-action tiles,
// tappable list rows (like a phone's Settings app) and a patient row. Same colours as the rest
// of the app (ui/theme.ts), light and dark.
import Ionicons from '@expo/vector-icons/Ionicons';
import type { ReactNode } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { font, radius, space, useColors } from './theme';

export type IconName = keyof typeof Ionicons.glyphMap;

/** The page's header card (mockup style): white, bordered, with a breadcrumb above it when given. */
export function Hero({ children, crumb }: { children: ReactNode; crumb?: string }) {
    const c = useColors();
    return (
        <View style={{ marginBottom: space.lg }}>
            {crumb ? <Crumb text={crumb} /> : null}
            <View style={{ backgroundColor: c.surface, borderColor: c.border, borderWidth: 1, borderRadius: radius.lg, padding: space.lg }}>
                {children}
            </View>
        </View>
    );
}

/** "Home › My patients" above a page title. */
export function Crumb({ text }: { text: string }) {
    const c = useColors();
    return <Text style={{ color: c.textMuted, fontSize: font.small, marginBottom: space.sm, marginLeft: 2 }}>{text}</Text>;
}

/** A small pill badge: "Approved", "Clinical" … */
export function HeroPill({ icon, text, tone = 'primary' }: { icon?: IconName; text: string; tone?: 'primary' | 'success' | 'warning' | 'muted' }) {
    const c = useColors();
    const [bg, fg] = { primary: [c.primarySoft, c.primary], success: [c.successSoft, c.success], warning: [c.warningSoft, c.warning], muted: [c.surfaceMuted, c.textMuted] }[tone];
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: bg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 3 }}>
            {icon ? <Ionicons name={icon} size={13} color={fg} /> : null}
            <Text style={{ color: fg, fontSize: 12, fontWeight: '600' }}>{text}</Text>
        </View>
    );
}

/** A number with its label; tappable when it leads somewhere. Use inside <TileRow>. */
export function StatTile({ value, label, icon, tone = 'primary', onPress }: {
    value: number | string; label: string; icon: IconName; tone?: 'primary' | 'warning' | 'danger' | 'success'; onPress?: () => void;
}) {
    const c = useColors();
    const fg = { primary: c.primary, warning: c.warning, danger: c.danger, success: c.success }[tone];
    const bg = { primary: c.primarySoft, warning: c.warningSoft, danger: c.dangerSoft, success: c.successSoft }[tone];
    return (
        <Pressable accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={`${label}: ${value}`} onPress={onPress} disabled={!onPress}
            style={({ pressed }) => ({ flexGrow: 1, flexBasis: '45%', minWidth: 140, backgroundColor: c.surface, borderColor: c.border, borderWidth: 1,
                borderRadius: radius.card, padding: space.md, opacity: pressed ? 0.85 : 1 })}>
            <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', marginBottom: space.sm }}>
                <Ionicons name={icon} size={17} color={fg} />
            </View>
            <Text style={{ color: c.text, fontSize: 24, fontWeight: '700' }}>{value}</Text>
            <Text style={{ color: c.textMuted, fontSize: font.small }}>{label}</Text>
        </Pressable>
    );
}
export function TileRow({ children }: { children: ReactNode }) {
    return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginBottom: space.md }}>{children}</View>;
}

/** A big square button with an icon: "Find a patient", "Register a patient" … */
export function ActionTile({ icon, title, onPress, hint }: { icon: IconName; title: string; onPress: () => void; hint?: string }) {
    const c = useColors();
    return (
        <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityHint={hint} onPress={onPress}
            style={({ pressed }) => ({ flexGrow: 1, flexBasis: '45%', minWidth: 140, minHeight: 92, borderRadius: radius.card, padding: space.md,
                backgroundColor: pressed ? c.primarySoft : c.surface, borderWidth: 1, borderColor: c.border, justifyContent: 'space-between' })}>
            <Ionicons name={icon} size={24} color={c.primary} />
            <Text style={{ color: c.text, fontSize: font.label, fontWeight: '600', marginTop: space.sm }}>{title}</Text>
        </Pressable>
    );
}

/** A group of rows inside one rounded card, with an optional caption above it. */
export function Section({ title, children }: { title?: string; children: ReactNode }) {
    const c = useColors();
    return (
        <View style={{ marginBottom: space.lg }}>
            {title ? <Text accessibilityRole="header" style={{ color: c.text, fontSize: 16, fontWeight: '700', marginBottom: space.sm, marginLeft: 2 }}>{title}</Text> : null}
            <View style={{ backgroundColor: c.surface, borderColor: c.border, borderWidth: 1, borderRadius: radius.card, overflow: 'hidden' }}>{children}</View>
        </View>
    );
}

/** One tappable line in a Section: icon, title, subtitle, a status on the right, and a chevron. */
export function ListRow({ icon, title, subtitle, right, onPress, tone = 'primary', last }: {
    icon: IconName; title: string; subtitle?: string; right?: ReactNode; onPress?: () => void;
    tone?: 'primary' | 'warning' | 'danger' | 'success' | 'muted'; last?: boolean;
}) {
    const c = useColors();
    const fg = { primary: c.primary, warning: c.warning, danger: c.danger, success: c.success, muted: c.textMuted }[tone];
    const bg = { primary: c.primarySoft, warning: c.warningSoft, danger: c.dangerSoft, success: c.successSoft, muted: c.surfaceMuted }[tone];
    return (
        <Pressable accessibilityRole={onPress ? 'button' : undefined} accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}
            onPress={onPress} disabled={!onPress}
            style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.md,
                minHeight: 56, backgroundColor: pressed ? c.surfaceMuted : 'transparent',
                borderBottomWidth: last ? 0 : 1, borderBottomColor: c.divider })}>
            <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={icon} size={18} color={fg} />
            </View>
            <View style={{ flex: 1 }}>
                <Text style={{ color: c.text, fontSize: 15, fontWeight: '600' }}>{title}</Text>
                {subtitle ? <Text style={{ color: c.textMuted, fontSize: font.small, marginTop: 2 }} numberOfLines={2}>{subtitle}</Text> : null}
            </View>
            {right}
            {onPress ? <Ionicons name="chevron-forward" size={18} color={c.textFaint} /> : null}
        </Pressable>
    );
}

/** Initials in a circle, coloured by sex: used for patients (who have no photo on the platform). */
export function PatientAvatar({ name, sex, size = 44 }: { name: string; sex?: string; size?: number }) {
    const c = useColors();
    const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('');
    const bg = sex === 'female' ? '#F7E1EC' : sex === 'male' ? '#DDEBFA' : c.surfaceMuted;
    const fg = sex === 'female' ? '#9B2C5E' : sex === 'male' ? '#1F5C99' : c.textMuted;
    return (
        <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
            style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ color: fg, fontWeight: '700', fontSize: size * 0.36 }}>{letters}</Text>
        </View>
    );
}

/** Search box with a magnifier and a clear button. */
export function SearchBox({ value, onChange, placeholder, autoFocus }: { value: string; onChange: (v: string) => void; placeholder: string; autoFocus?: boolean }) {
    const c = useColors();
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border,
            borderRadius: radius.button, paddingHorizontal: space.md, minHeight: 48, marginBottom: space.md }}>
            <Ionicons name="search" size={18} color={c.textMuted} />
            <TextInput accessibilityLabel={placeholder} value={value} onChangeText={onChange} placeholder={placeholder} placeholderTextColor={c.textMuted}
                autoFocus={autoFocus} autoCorrect={false} autoCapitalize="words" returnKeyType="search"
                style={{ flex: 1, color: c.text, fontSize: font.body, paddingVertical: space.sm }} />
            {value ? (
                <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => onChange('')} hitSlop={10}>
                    <Ionicons name="close-circle" size={18} color={c.textMuted} />
                </Pressable>
            ) : null}
        </View>
    );
}
