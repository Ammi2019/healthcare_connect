// Administrator's dashboard: what needs attention, and how the platform is being used.
import { router, type Href } from 'expo-router';
import { Pressable, Text, View } from 'react-native';
import { useApi } from '@/lib/useApi';
import { Heading, Loading, Notice, Screen, Small } from '@/ui/components';
import { font, radius, space, useColors } from '@/ui/theme';

type Overview = {
    users_by_role: Record<string, number> | null; suspended: number; new_users_7d: number; patients: number;
    practitioners_approved: number; practitioners_bookable: number; documents_waiting: number; equipment_waiting: number;
    profiles_waiting: number; licences_expiring_30d: number; bookings_today: number; bookings_waiting: number;
    records_signed_7d: number; active_shares: number; districts_without_code: number; patients_without_district_code: number;
};

function Tile({ label, value, tone, href }: { label: string; value: number; tone?: 'warning'; href?: Href }) {
    const c = useColors();
    const warn = tone === 'warning' && value > 0;
    return (
        <Pressable disabled={!href} onPress={() => href && router.push(href)} accessibilityRole={href ? 'button' : undefined} accessibilityLabel={`${label}: ${value}`}
            style={{ flexBasis: '47%', flexGrow: 1, padding: space.md, borderRadius: radius.lg, borderWidth: 1,
                borderColor: warn ? c.warning : c.border, backgroundColor: warn ? c.warningSoft : c.surface }}>
            <Text style={{ fontSize: 26, fontWeight: '700', color: warn ? c.warning : c.text }}>{value}</Text>
            <Text style={{ fontSize: font.small, color: c.textMuted }}>{label}{href ? ' ›' : ''}</Text>
        </Pressable>
    );
}
const Grid = ({ children }: { children: React.ReactNode }) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>{children}</View>;

export default function AdminOverview() {
    const { data, error, loading, reload } = useApi<{ overview: Overview }>('/admin/overview');
    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const o = data.overview, r = o.users_by_role || {};
    return (
        <Screen refreshing={loading} onRefresh={reload}>
            <Heading>Needs attention</Heading>
            <Grid>
                <Tile label="Documents to review" value={o.documents_waiting} tone="warning" href="/review" />
                <Tile label="Profiles to approve" value={o.profiles_waiting} tone="warning" href="/review" />
                <Tile label="Equipment to check" value={o.equipment_waiting} tone="warning" href="/review" />
                <Tile label="Licences expiring in 30 days" value={o.licences_expiring_30d} tone="warning" />
                <Tile label="Districts without NRC code" value={o.districts_without_code} tone="warning" href="/review/districts" />
                <Tile label="Suspended accounts" value={o.suspended} href="/review/users" />
            </Grid>
            <Heading>People</Heading>
            <Grid>
                <Tile label="Patients" value={o.patients} href="/review/patients" />
                <Tile label="Health workers" value={r.practitioner || 0} href="/review/users" />
                <Tile label="Approved health workers" value={o.practitioners_approved} />
                <Tile label="Can be booked" value={o.practitioners_bookable} />
                <Tile label="Verifiers and admins" value={(r.verifier || 0) + (r.admin || 0)} href="/review/staff" />
                <Tile label="New accounts (7 days)" value={o.new_users_7d} />
            </Grid>
            <Heading>Activity</Heading>
            <Grid>
                <Tile label="Visits today" value={o.bookings_today} />
                <Tile label="Requests waiting for a health worker" value={o.bookings_waiting} />
                <Tile label="Records signed (7 days)" value={o.records_signed_7d} />
                <Tile label="Active share links" value={o.active_shares} href="/review/audit" />
            </Grid>
            {o.patients_without_district_code ? (
                <Small>{o.patients_without_district_code} patient number(s) end in -00 because their district's NRC code is not entered yet.</Small>
            ) : null}
        </Screen>
    );
}
