import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router/js-tabs';
import type { ColorValue } from 'react-native';
import { useAuth } from '@/lib/auth';
import { useColors } from '@/ui/theme';

type IconName = keyof typeof Ionicons.glyphMap;
const icon = (name: IconName) => ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} size={size} color={color as string} />;

export default function TabsLayout() {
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
            <Tabs.Screen name="index" options={{ title: 'Find care', tabBarIcon: icon('search') }} />
            <Tabs.Screen name="bookings" options={{ title: 'My bookings', tabBarIcon: icon('calendar') }} />
            <Tabs.Screen name="file" options={{ title: 'My file', tabBarIcon: icon('folder-open') }} />
            <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: icon('person-circle'), tabBarBadge: unread ? unread : undefined }} />
        </Tabs>
    );
}
