// What the automatic reading of a document found (see src/lib/documentScan.js on the server).
// Shown to the health worker (forOwner) so they can fix mistakes, and to the reviewer.
import { View } from 'react-native';
import type { ScanSummary } from '@/lib/api';
import { formatDate } from '@/lib/format';
import { Badge, Small } from '@/ui/components';
import { space } from '@/ui/theme';

const isDate = (v: string | null | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v);
const show = (v: string | null | undefined) => (isDate(v) ? formatDate(v!) : v);

export function ScanResult({ scan, forOwner }: { scan: ScanSummary | null; forOwner?: boolean }) {
    if (!scan) return <View style={{ marginTop: space.sm }}><Small>Reading the document …</Small></View>;
    const title = {
        match: forOwner ? 'Read automatically: matches your profile' : 'Scan: matches the profile',
        mismatch: forOwner ? 'Read automatically: something does not match' : 'Scan: does not match',
        unreadable: forOwner ? 'Could not be read automatically' : 'Scan: could not read it',
        error: 'Automatic reading failed',
    }[scan.outcome];
    const tone = scan.outcome === 'match' ? 'success' : scan.outcome === 'mismatch' ? 'warning' : 'neutral';
    return (
        <View style={{ marginTop: space.sm, gap: 2 }}>
            <Badge tone={tone} text={title} />
            {scan.checks.map(c => (
                <Small key={c.field} muted={c.ok}>
                    {c.ok ? '✓' : '✗'} {c.label}
                    {!c.ok && c.expected && !forOwner ? `: expected ${show(c.expected)}` : ''}
                    {c.found ? `${!c.ok && c.expected && !forOwner ? ',' : ':'} read ${show(c.found)}` : !c.ok ? ' not found on the document' : ''}
                </Small>
            ))}
            {scan.hint ? <Small>{scan.hint}</Small> : null}
            {forOwner && scan.outcome === 'mismatch' ? (
                <Small muted={false}>If you made a mistake, upload the document again with the right details. If the document is correct, a verifier will check it.</Small>
            ) : null}
            {forOwner && scan.outcome === 'unreadable' ? (
                <Small muted={false}>A verifier will check it by eye. A clearer photo or the PDF from the council portal can be read automatically.</Small>
            ) : null}
        </View>
    );
}
