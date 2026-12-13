// Past visits, newest first. Each visit shows its date, the health worker's name and their
// designation (cadre), for everyone who can open the file: the patient, the health workers they
// allow, administrators and share-link recipients. Tap a visit to read the full record card.
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { type Encounter } from '@/lib/api';
import { formatDateTime, formatStamp } from '@/lib/format';
import { cardForAge, cardTitle, diagnosisText } from '@/lib/recordCard';
import { VisitRecord } from '@/components/VisitRecord';
import { Badge, Body, Card, Small } from '@/ui/components';
import { space, useColors } from '@/ui/theme';

export function VisitList({ encounters, actions, emptyText = 'No visit records yet.' }: {
    encounters: Encounter[];
    actions?: (e: Encounter) => ReactNode;   // extra buttons under an open visit (e.g. for its author)
    emptyText?: string;
}) {
    const [open, setOpen] = useState<string | null>(encounters[0]?.id ?? null);
    if (!encounters.length) return <Small>{emptyText}</Small>;
    return (
        <View>
            {encounters.map(e => <VisitRow key={e.id} e={e} open={open === e.id} onToggle={() => setOpen(o => (o === e.id ? null : e.id))} actions={actions} />)}
        </View>
    );
}

function VisitRow({ e, open, onToggle, actions }: { e: Encounter; open: boolean; onToggle: () => void; actions?: (e: Encounter) => ReactNode }) {
    const c = useColors();
    const primary = e.diagnoses.find(d => d.is_primary) || e.diagnoses[0];
    const kind = e.module_code && e.module_code !== 'opd' ? e.module_name : cardTitle(cardForAge(e.age_at_visit));
    return (
        <Card>
            <Pressable onPress={onToggle} accessibilityRole="button" accessibilityState={{ expanded: open }}
                accessibilityLabel={`Assessment on ${formatStamp(e.encounter_at)} with ${e.practitioner_name}, ${e.cadre_name}`}>
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.sm }}>
                    <View style={{ flex: 1 }}>
                        <Body style={{ fontWeight: '700' }}>{formatStamp(e.encounter_at)}</Body>
                        <Body>{e.practitioner_name}</Body>
                        <Small muted={false}>{e.cadre_name}</Small>
                    </View>
                    <Small>{open ? '▲' : '▼'}</Small>
                </View>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginTop: space.sm }}>
                    <Badge tone="info" text={kind} />
                    {e.signed_at ? <Badge tone="success" text="Signed" /> : <Badge tone="warning" text="Draft" />}
                    {e.amendments.length ? <Badge tone="neutral" text={`${e.amendments.length} correction(s)`} /> : null}
                </View>
                {!open && (e.presenting_complaint || primary) ? (
                    <Small>{[e.presenting_complaint, primary ? diagnosisText(primary) : null].filter(Boolean).join(' · ')}</Small>
                ) : null}
            </Pressable>
            {open ? (
                <View style={{ marginTop: space.md, paddingTop: space.sm, borderTopWidth: 1, borderTopColor: c.border }}>
                    <VisitRecord e={e} bare />
                    {actions ? <View style={{ marginTop: space.md, gap: space.sm }}>{actions(e)}</View> : null}
                </View>
            ) : null}
        </Card>
    );
}
