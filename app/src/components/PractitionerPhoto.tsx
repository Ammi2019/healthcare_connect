// A health worker's approved profile photo (public, like their profile), or their initials when
// there is none. Used wherever patients see a health worker: search, profile, bookings.
import { useState } from 'react';
import { Image, Text, View } from 'react-native';
import { API_URL } from '@/lib/config';
import { useColors } from '@/ui/theme';

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]!.toUpperCase()).join('');

export function PractitionerPhoto({ id, name, hasPhoto, size = 56, uri }: { id?: string; name: string; hasPhoto?: boolean; size?: number; uri?: string | null }) {
    const c = useColors();
    const [failed, setFailed] = useState(false);
    const src = uri || (hasPhoto && id ? `${API_URL}/practitioners/${id}/photo` : null);
    const box = { width: size, height: size, borderRadius: size / 2 };
    if (src && !failed) {
        return <Image source={{ uri: src }} onError={() => setFailed(true)} accessibilityLabel={`Photo of ${name}`}
            style={[box, { backgroundColor: c.surfaceMuted }]} resizeMode="cover" />;
    }
    return (
        <View accessibilityLabel={`${name} (no photo)`} style={[box, { backgroundColor: c.primarySoft, alignItems: 'center', justifyContent: 'center' }]}>
            <Text style={{ color: c.primary, fontWeight: '700', fontSize: size * 0.36 }}>{initials(name)}</Text>
        </View>
    );
}
