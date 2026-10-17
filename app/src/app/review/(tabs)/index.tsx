// The review queue, grouped by health worker: documents, equipment and profiles waiting.
import { router } from 'expo-router';
import { View } from 'react-native';
import { formatDateTime } from '@/lib/format';
import { useApi } from '@/lib/useApi';
import { Badge, Body, Card, Empty, Loading, Notice, Screen, Small } from '@/ui/components';
import { space } from '@/ui/theme';

type Queue = {
    counts: { credentials: number; equipment: number; profiles: number; photos?: number };
    photos?: { practitioner_id: string; full_name: string; cadre_code: string; photo_updated_at: string }[];
    credentials: { id: string; label: string; practitioner_id: string; full_name: string; cadre_code: string; created_at: string; scan_outcome: string | null; status: string }[];
    equipment: { id: number; item: string; practitioner_id: string; full_name: string; cadre_code: string; updated_at: string }[];
    profiles: { practitioner_id: string; full_name: string; cadre_code: string; regulator: string; created_at: string }[];
};
type Person = { id: string; name: string; cadre: string; since: string; docs: Queue['credentials']; equipment: number; profile: boolean; photo: boolean };

const CADRE = (code: string) => code.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());

export default function ReviewQueue() {
    const { data, error, loading, reload } = useApi<Queue>('/verification/queue');
    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;

    const people = new Map<string, Person>();
    const get = (id: string, name: string, cadre: string, since: string) => {
        if (!people.has(id)) people.set(id, { id, name, cadre, since, docs: [], equipment: 0, profile: false, photo: false });
        const p = people.get(id)!;
        if (since < p.since) p.since = since;
        return p;
    };
    for (const c of data.credentials) get(c.practitioner_id, c.full_name, c.cadre_code, c.created_at).docs.push(c);
    for (const e of data.equipment) get(e.practitioner_id, e.full_name, e.cadre_code, e.updated_at).equipment++;
    for (const p of data.profiles) get(p.practitioner_id, p.full_name, p.cadre_code, p.created_at).profile = true;
    for (const p of data.photos || []) get(p.practitioner_id, p.full_name, p.cadre_code, p.photo_updated_at).photo = true;
    const list = [...people.values()].sort((a, b) => a.since.localeCompare(b.since));   // waiting longest first

    return (
        <Screen refreshing={loading} onRefresh={reload}>
            <Small>{data.counts.credentials} document(s), {data.counts.equipment} equipment item(s), {data.counts.profiles} profile(s){data.counts.photos ? ` and ${data.counts.photos} new photo(s)` : ''} waiting.</Small>
            {list.length === 0 ? <Empty title="Nothing to review" text="New applications and documents will appear here." /> : null}
            {list.map(p => {
                const flagged = p.docs.filter(d => d.scan_outcome && d.scan_outcome !== 'match').length;
                return (
                    <Card key={p.id} onPress={() => router.push(`/review/practitioner/${p.id}`)} accessibilityLabel={`Review ${p.name}`}>
                        <Body style={{ fontWeight: '600' }}>{p.name}</Body>
                        <Small>{CADRE(p.cadre)} · waiting since {formatDateTime(p.since)}</Small>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.sm }}>
                            {p.docs.length ? <Badge tone="info" text={`${p.docs.length} document(s)`} /> : null}
                            {flagged ? <Badge tone="warning" text={`${flagged} scan warning(s)`} /> : null}
                            {p.equipment ? <Badge tone="info" text={`${p.equipment} equipment`} /> : null}
                            {p.profile ? <Badge tone="neutral" text="Profile" /> : null}
                            {p.photo ? <Badge tone="warning" text="New photo" /> : null}
                        </View>
                    </Card>
                );
            })}
        </Screen>
    );
}
