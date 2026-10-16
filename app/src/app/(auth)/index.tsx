// Welcome: a warm first screen on a teal gradient, open to every kind of health worker
// and patient, then sign in or create an account.
import Ionicons from '@expo/vector-icons/Ionicons';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const CADRES = ['Doctors', 'Clinical officers', 'Nurses', 'Midwives', 'Physiotherapists', 'and more'];

const POINTS: { icon: keyof typeof Ionicons.glyphMap; text: string }[] = [
    { icon: 'shield-checkmark', text: 'Every health worker\'s licence, confidentiality pledge and equipment are checked.' },
    { icon: 'home', text: 'Book a visit at the clinic, at home, or by phone.' },
    { icon: 'lock-closed', text: 'Your file is yours: health workers must ask before they open it.' },
];

export default function Welcome() {
    return (
        <LinearGradient
            colors={['#0B6E69', '#0F8A7E', '#2FA89A']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={{ flex: 1 }}>
            {/* soft decorative circles */}
            <View pointerEvents="none" style={[styles.blob, { width: 320, height: 320, top: -120, right: -100 }]} />
            <View pointerEvents="none" style={[styles.blob, { width: 220, height: 220, top: 260, left: -110 }]} />
            <View pointerEvents="none" style={[styles.blob, { width: 160, height: 160, bottom: -40, right: 30 }]} />

            <SafeAreaView edges={['top', 'bottom']} style={{ flex: 1 }}>
                <ScrollView contentContainerStyle={styles.page}>
                    <View style={styles.column}>
                        <View style={styles.logo} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                            <Ionicons name="medkit" size={34} color="#0B6E69" />
                        </View>
                        <Text accessibilityRole="header" style={styles.title}>Healthcare Connect</Text>
                        <Text style={styles.tagline}>Care from verified health workers, close to home.</Text>

                        <Text style={styles.inclusive}>
                            For patients and families across Zambia, and for every health worker registered with the
                            Health Professions Council (HPCZ) or the Nursing and Midwifery Council (NMCZ).
                        </Text>
                        <View style={styles.chips}>
                            {CADRES.map(c => <View key={c} style={styles.chip}><Text style={styles.chipText}>{c}</Text></View>)}
                        </View>

                        <View style={styles.card}>
                            {POINTS.map(p => (
                                <View key={p.icon} style={styles.point}>
                                    <View style={styles.pointIcon}><Ionicons name={p.icon} size={18} color="#0B6E69" /></View>
                                    <Text style={styles.pointText}>{p.text}</Text>
                                </View>
                            ))}
                        </View>

                        <Pressable accessibilityRole="button" onPress={() => router.push('/sign-up')}
                            style={({ pressed }) => [styles.primary, { opacity: pressed ? 0.9 : 1 }]}>
                            <Text style={styles.primaryText}>I need care: create a patient account</Text>
                        </Pressable>
                        <Pressable accessibilityRole="button" onPress={() => router.push('/sign-up-worker')}
                            style={({ pressed }) => [styles.secondary, { opacity: pressed ? 0.8 : 1 }]}>
                            <Text style={styles.secondaryText}>I'm a health worker: join</Text>
                        </Pressable>
                        <Pressable accessibilityRole="button" onPress={() => router.push('/sign-in')}
                            style={({ pressed }) => [styles.link, { opacity: pressed ? 0.7 : 1 }]}>
                            <Text style={styles.linkText}>Already registered? <Text style={{ fontWeight: '700', textDecorationLine: 'underline' }}>Sign in</Text></Text>
                        </Pressable>

                        <Text style={styles.note}>Not for emergencies. In an emergency, go to the nearest health facility straight away.</Text>
                    </View>
                </ScrollView>
            </SafeAreaView>
        </LinearGradient>
    );
}

const WHITE = '#FFFFFF';
const styles = StyleSheet.create({
    page: { flexGrow: 1, justifyContent: 'center', padding: 24 },
    column: { width: '100%', maxWidth: 520, alignSelf: 'center' },
    blob: { position: 'absolute', borderRadius: 999, backgroundColor: 'rgba(255,255,255,0.08)' },
    logo: { width: 64, height: 64, borderRadius: 20, backgroundColor: WHITE, alignItems: 'center', justifyContent: 'center', marginBottom: 20 },
    title: { color: WHITE, fontSize: 30, fontWeight: '800', letterSpacing: -0.3 },
    tagline: { color: 'rgba(255,255,255,0.92)', fontSize: 18, lineHeight: 26, marginTop: 6 },
    inclusive: { color: 'rgba(255,255,255,0.88)', fontSize: 14, lineHeight: 21, marginTop: 20 },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
    chip: { backgroundColor: 'rgba(255,255,255,0.16)', borderColor: 'rgba(255,255,255,0.35)', borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
    chipText: { color: WHITE, fontSize: 13, fontWeight: '600' },
    card: { backgroundColor: WHITE, borderRadius: 20, padding: 18, marginTop: 24, gap: 14 },
    point: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
    pointIcon: { width: 32, height: 32, borderRadius: 10, backgroundColor: '#E0F1EF', alignItems: 'center', justifyContent: 'center' },
    pointText: { flex: 1, color: '#14232B', fontSize: 15, lineHeight: 21 },
    primary: { backgroundColor: WHITE, minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 24 },
    primaryText: { color: '#0B6E69', fontSize: 17, fontWeight: '700' },
    secondary: { minHeight: 52, borderRadius: 14, alignItems: 'center', justifyContent: 'center', marginTop: 12, borderWidth: 1.5, borderColor: 'rgba(255,255,255,0.85)' },
    secondaryText: { color: WHITE, fontSize: 17, fontWeight: '600' },
    link: { minHeight: 48, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
    linkText: { color: WHITE, fontSize: 16 },
    note: { color: 'rgba(255,255,255,0.85)', fontSize: 13, lineHeight: 19, marginTop: 20, textAlign: 'center' },
});
