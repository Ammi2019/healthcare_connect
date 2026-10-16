import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router/js-tabs';
import type { ColorValue } from 'react-native';
import { useAuth } from '@/lib/auth';
import { useColors } from '@/ui/theme';

type IconName = keyof typeof Ionicons.glyphMap;
const icon = (name: IconName) => ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} size={size} color={color as string} />;

export default function WorkTabs() {
    const c = useColors();
    const { me } = useAuth();
    const unread = me?.unread_notifications || 0;
    return (
        <Tabs screenOptions={{
            tabBarActiveTintColor: c.primary, tabBarInactiveTintColor: c.textMuted,
            tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
            headerStyle: { backgroundColor: c.surface }, headerTitleStyle: { color: c.text },
            sceneStyle: { backgroundColor: c.background },
        }}>
            <Tabs.Screen name="index" options={{ title: 'Home', tabBarIcon: icon('home') }} />
            <Tabs.Screen name="bookings" options={{ title: 'Bookings', tabBarIcon: icon('calendar') }} />
            <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: icon('person-circle'), tabBarBadge: unread ? unread : undefined }} />
        </Tabs>
    );
}
