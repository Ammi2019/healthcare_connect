// Tappable choice pills, used all over the workspace forms. Single choice (tap again to clear) or
// "select all that apply" (each pill a tick box).
import { Pressable, Text, View } from 'react-native';
import { font, radius, space, useColors } from '@/ui/theme';

export function Pills({ options, isOn, onToggle, multi, disabled, tone }: {
    options: string[]; isOn: (o: string, i: number) => boolean; onToggle: (o: string, i: number) => void;
    multi?: boolean; disabled?: boolean; tone?: (o: string) => 'warning' | 'success' | undefined;
}) {
    const c = useColors();
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }} accessibilityRole={multi ? undefined : 'radiogroup'}>
            {options.map((o, i) => {
                const on = isOn(o, i);
                const t = on && tone ? tone(o) : undefined;
                const bg = !on ? c.surface : t === 'warning' ? c.warning : t === 'success' ? c.success : c.primary;
                return (
                    <Pressable key={o + i} accessibilityRole={multi ? 'checkbox' : 'radio'} accessibilityState={{ checked: on, selected: on, disabled: !!disabled }}
                        accessibilityLabel={o} disabled={disabled} onPress={() => onToggle(o, i)}
                        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: radius.pill,
                            borderColor: on ? bg : c.border, backgroundColor: bg, paddingHorizontal: space.md, paddingVertical: 7, minHeight: 38,
                            opacity: disabled ? 0.65 : pressed ? 0.85 : 1 })}>
                        {multi ? <Text style={{ color: on ? c.primaryText : c.textMuted, fontWeight: '700' }}>{on ? '✓' : '+'}</Text> : null}
                        <Text style={{ color: on ? c.primaryText : c.text, fontSize: font.label, fontWeight: on ? '600' : '400' }}>{o}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}
