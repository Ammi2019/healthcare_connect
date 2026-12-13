// A patient in a list (registry search, my patients, possible duplicates): avatar, name, number,
// age and sex, where they live, and your relationship to them. Tapping opens the patient.
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { type RegistryPatient } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { Badge } from '@/ui/components';
import { PatientAvatar } from '@/ui/staff';
import { font, radius, space, useColors } from '@/ui/theme';

export function PatientCard({ p }: { p: RegistryPatient }) {
    const c = useColors();
    const sex = p.sex === 'female' ? 'F' : p.sex === 'male' ? 'M' : '';
    return (
        <Pressable accessibilityRole="button" accessibilityLabel={`${p.full_name}, ${p.patient_number}`}
            onPress={() => router.push(`/work/registry/${p.id}` as never)}
            style={({ pressed }) => ({ flexDirection: 'row', gap: space.md, alignItems: 'center', backgroundColor: pressed ? c.surfaceMuted : c.surface,
                borderWidth: 1, borderColor: c.border, borderRadius: radius.lg, padding: space.md, marginBottom: space.sm })}>
            <PatientAvatar name={p.full_name} sex={p.sex} />
            <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: c.text, fontSize: font.body, fontWeight: '600' }} numberOfLines={1}>{p.full_name}</Text>
                <Text style={{ color: c.textMuted, fontSize: font.small }} numberOfLines={1}>
                    {p.patient_number} · {p.age_years ?? '?'} yrs {sex}{p.district ? ` · ${p.town ? p.town + ', ' : ''}${p.district}` : ''}
                </Text>
                <View style={{ flexDirection: 'row', gap: space.xs, marginTop: 2 }}>
                    {p.my_patient ? <Badge tone="success" text={`My patient${p.last_seen_at ? ' · ' + formatDate(p.last_seen_at.slice(0, 10)) : ''}`} />
                        : p.can_open ? <Badge tone="info" text="Booked with you" /> : <Badge text="Not seen yet" />}
                </View>
            </View>
            <Ionicons name="chevron-forward" size={18} color={c.textMuted} />
        </Pressable>
    );
}

