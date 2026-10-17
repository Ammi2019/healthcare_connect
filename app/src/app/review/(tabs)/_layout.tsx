// Tabs of the staff workspace.
//   Administrators: Dashboard, To review, Patients, Users, More (audit log, district codes, staff accounts)
//   Verifiers:      To review, Account
import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router/js-tabs';
import type { ColorValue } from 'react-native';
import { useAuth } from '@/lib/auth';
import { useColors } from '@/ui/theme';

type IconName = keyof typeof Ionicons.glyphMap;
const icon = (name: IconName) => ({ color, size }: { color: ColorValue; size: number }) => <Ionicons name={name} size={size} color={color as string} />;

export default function ReviewTabs() {
    const c = useColors();
    const { user } = useAuth();
    const admin = user?.role === 'admin';
    const adminOnly = (title: string, name: IconName) => (admin ? { title, tabBarIcon: icon(name) } : { title, href: null });
    return (
        <Tabs initialRouteName={admin ? 'overview' : 'index'} screenOptions={{
            tabBarActiveTintColor: c.primary, tabBarInactiveTintColor: c.textMuted,
            tabBarStyle: { backgroundColor: c.surface, borderTopColor: c.border },
            headerStyle: { backgroundColor: c.surface }, headerTitleStyle: { color: c.text },
            sceneStyle: { backgroundColor: c.background },
        }}>
            <Tabs.Screen name="overview" options={adminOnly('Dashboard', 'speedometer')} />
            <Tabs.Screen name="index" options={{ title: 'To review', tabBarIcon: icon('shield-checkmark') }} />
            <Tabs.Screen name="patients" options={adminOnly('Patients', 'folder-open')} />
            <Tabs.Screen name="users" options={adminOnly('Users', 'people')} />
            <Tabs.Screen name="account" options={{ title: admin ? 'More' : 'Account', tabBarIcon: icon(admin ? 'menu' : 'person-circle') }} />
        </Tabs>
    );
}
