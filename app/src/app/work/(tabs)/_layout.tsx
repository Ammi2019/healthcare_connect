// Staff menu (from the Staff Profile Mockup): always the same five places, named in words.
//   computer / tablet (760 px and wider): a menu down the left side, icon and name
//   phone: the bar along the bottom
// Home, Patients (registry + my patients), Requests near me, Bookings, My profile.
import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router/js-tabs';
import { useWindowDimensions, type ColorValue } from 'react-native';
import { useAuth } from '@/lib/auth';
import { useColors } from '@/ui/theme';

type IconName = keyof typeof Ionicons.glyphMap;
const icon = (name: IconName) => ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} size={size} color={color as string} />;

export default function WorkTabs() {
    const c = useColors();
    const { me } = useAuth();
    const unread = me?.unread_notifications || 0;
    const wide = useWindowDimensions().width >= 760;
    return (
        <Tabs screenOptions={{
            tabBarPosition: wide ? 'left' : 'bottom',
            tabBarVariant: wide ? 'material' : 'uikit',
            tabBarLabelPosition: wide ? 'beside-icon' : 'below-icon',
            tabBarActiveTintColor: c.primary, tabBarInactiveTintColor: c.textMuted,
            tabBarStyle: wide ? { backgroundColor: c.surface, borderRightColor: c.border, width: 240 } : { backgroundColor: c.surface, borderTopColor: c.border },
            headerStyle: { backgroundColor: c.surface }, headerTitleStyle: { color: c.text },
            sceneStyle: { backgroundColor: c.background },
        }}>
            <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home') }} />
            <Tabs.Screen name="patients" options={{ title: 'Patients', tabBarIcon: icon('people') }} />
            <Tabs.Screen name="nearby" options={{ title: 'Requests near me', tabBarLabel: wide ? 'Requests near me' : 'Nearby', tabBarIcon: icon('navigate') }} />
            <Tabs.Screen name="bookings" options={{ title: 'Bookings', tabBarIcon: icon('calendar') }} />
            <Tabs.Screen name="me" options={{ title: 'My profile', tabBarLabel: wide ? 'My profile' : 'Profile', tabBarIcon: icon('person-circle'), tabBarBadge: unread ? unread : undefined }} />
        </Tabs>
    );
}
