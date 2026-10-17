import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router/js-tabs';
import type { ColorValue } from 'react-native';
import { useColors } from '@/ui/theme';

type IconName = keyof typeof Ionicons.glyphMap;
const icon = (name: IconName) => ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} size={size} color={color as string} />;

export default function ReviewTabs() {
    const c = useColors();
    return (
        <Tabs screenOptions={{
            tabBarActiveTintColor: c.primary, tabBarInactiveTintColor: c.textMuted,
            tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
            headerStyle: { backgroundColor: c.surface }, headerTitleStyle: { color: c.text },
            sceneStyle: { backgroundColor: c.background },
        }}>
            <Tabs.Screen name="index" options={{ title: 'To review', tabBarIcon: icon('shield-checkmark') }} />
            <Tabs.Screen name="account" options={{ title: 'Account', tabBarIcon: icon('person-circle') }} />
        </Tabs>
    );
}
