// A dropdown that works the same on phones and on the web: the field shows the current choice,
// and tapping it opens a list with a search box (useful for long lists such as the 116 districts).
import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { font, radius, space, useColors } from './theme';

export type Option = { value: string; label: string; hint?: string };

export function Select({ label, value, options, onChange, placeholder = 'Choose …', disabled, error, hint, searchable }: {
    label: string;
    value: string | null;
    options: Option[];
    onChange: (value: string) => void;
    placeholder?: string;
    disabled?: boolean;
    error?: string;
    hint?: string;
    searchable?: boolean;      // default: on when there are more than 8 options
}) {
    const c = useColors();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const chosen = options.find(o => o.value === value);
    const showSearch = searchable ?? options.length > 8;
    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        return q ? options.filter(o => o.label.toLowerCase().includes(q)) : options;
    }, [options, query]);

    function pick(v: string) {
        onChange(v);
        setOpen(false);
        setQuery('');
    }

    return (
        <View style={{ marginBottom: space.md }}>
            <Text style={[styles.label, { color: disabled ? c.textMuted : c.text }]}>{label}</Text>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${label}: ${chosen ? chosen.label : 'not chosen'}`}
                accessibilityState={{ disabled: !!disabled }}
                disabled={disabled}
                onPress={() => setOpen(true)}
                style={[styles.field, {
                    backgroundColor: disabled ? c.surfaceMuted : c.surface,
                    borderColor: error ? c.danger : c.border,
                }]}>
                <Text style={{ flex: 1, fontSize: font.body, color: chosen ? c.text : c.textMuted }} numberOfLines={1}>
                    {chosen ? chosen.label : placeholder}
                </Text>
                <Text style={{ color: c.textMuted, fontSize: font.body }}>▾</Text>
            </Pressable>
            {error ? <Text style={{ color: c.danger, fontSize: font.small, marginTop: space.xs }}>{error}</Text>
                : hint ? <Text style={{ color: c.textMuted, fontSize: font.small, marginTop: space.xs }}>{hint}</Text> : null}

            <Modal visible={open} animationType="slide" transparent onRequestClose={() => setOpen(false)}>
                <View style={styles.backdrop}>
                    <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: c.background }]}>
                        <View style={styles.sheetHead}>
                            <Text style={{ flex: 1, fontSize: font.body, fontWeight: '700', color: c.text }}>{label}</Text>
                            <Pressable accessibilityRole="button" onPress={() => { setOpen(false); setQuery(''); }} hitSlop={12}>
                                <Text style={{ color: c.primary, fontSize: font.body, fontWeight: '600' }}>Close</Text>
                            </Pressable>
                        </View>
                        {showSearch ? (
                            <TextInput
                                accessibilityLabel={`Search ${label.toLowerCase()}`}
                                placeholder="Search"
                                placeholderTextColor={c.textMuted}
                                value={query}
                                onChangeText={setQuery}
                                autoCorrect={false}
                                style={[styles.search, { color: c.text, backgroundColor: c.surface, borderColor: c.border }]}
                            />
                        ) : null}
                        <FlatList
                            data={shown}
                            keyExtractor={o => o.value}
                            keyboardShouldPersistTaps="handled"
                            ListEmptyComponent={<Text style={{ color: c.textMuted, padding: space.md }}>Nothing matches “{query}”.</Text>}
                            renderItem={({ item }) => {
                                const on = item.value === value;
                                return (
                                    <Pressable
                                        accessibilityRole="button"
                                        accessibilityState={{ selected: on }}
                                        onPress={() => pick(item.value)}
                                        style={[styles.item, { borderBottomColor: c.border, backgroundColor: on ? c.primarySoft : 'transparent' }]}>
                                        <Text style={{ fontSize: font.body, color: c.text, fontWeight: on ? '700' : '400' }}>{item.label}</Text>
                                        {item.hint ? <Text style={{ fontSize: font.small, color: c.textMuted }}>{item.hint}</Text> : null}
                                    </Pressable>
                                );
                            }}
                        />
                    </SafeAreaView>
                </View>
            </Modal>
        </View>
    );
}

const styles = StyleSheet.create({
    label: { fontSize: font.label, fontWeight: '600', marginBottom: space.xs },
    field: {
        borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, minHeight: 48,
        flexDirection: 'row', alignItems: 'center', gap: space.sm,
    },
    backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
    sheet: { maxHeight: '85%', width: '100%', maxWidth: 640, alignSelf: 'center', borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, overflow: 'hidden' },
    sheetHead: { flexDirection: 'row', alignItems: 'center', padding: space.md },
    search: { marginHorizontal: space.md, marginBottom: space.sm, borderWidth: 1, borderRadius: radius.md, paddingHorizontal: space.md, minHeight: 44, fontSize: font.body },
    item: { paddingHorizontal: space.md, paddingVertical: space.md, borderBottomWidth: StyleSheet.hairlineWidth },
});
