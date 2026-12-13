// Patients: everyone you have seen ("My patients"), and a search of the whole patient registry
// by name, patient number, phone or NRC. Search shows identity details only; a patient's file
// opens once you have a booked session with them or start a visit.
import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { View } from 'react-native';
import { PatientCard } from '@/components/PatientCard';
import { api, type RegistryPatient } from '@/lib/api';
import { formError, useApi } from '@/lib/useApi';
import { Button, Empty, Loading, Notice, Screen, Small, TabBar } from '@/ui/components';
import { SearchBox } from '@/ui/staff';
import { space } from '@/ui/theme';

type Mode = 'mine' | 'search';

export default function Patients() {
    const [mode, setMode] = useState<Mode>('mine');
    return (
        <Screen>
            <TabBar value={mode} onChange={setMode} tabs={[{ value: 'mine', label: 'My patients' }, { value: 'search', label: 'Search all patients' }]} />
            {mode === 'mine' ? <MyPatients /> : <RegistrySearch />}
            <View style={{ height: space.md }} />
            <Button title="Register a new patient" kind="secondary" onPress={() => router.push('/work/register')} />
        </Screen>
    );
}

function MyPatients() {
    const [q, setQ] = useState('');
    const [shown, setShown] = useState<RegistryPatient[]>([]);
    const [cursor, setCursor] = useState<string | null>(null);
    const [more, setMore] = useState(false);
    const query = q.trim().length >= 2 ? `?q=${encodeURIComponent(q.trim())}` : '';
    const first = useApi<{ total: number; patients: RegistryPatient[]; next_cursor: string | null }>(`/registry/my-patients${query}`);
    useEffect(() => {
        if (!first.data) return;
        setShown(first.data.patients); setCursor(first.data.next_cursor); setMore(!!first.data.next_cursor);
    }, [first.data]);
    async function loadMore() {
        if (!cursor) return;
        const r = await api<{ patients: RegistryPatient[]; next_cursor: string | null }>(
            `/registry/my-patients?cursor=${encodeURIComponent(cursor)}${query ? '&' + query.slice(1) : ''}`);
        setShown(s => [...s, ...r.patients]); setCursor(r.next_cursor); setMore(!!r.next_cursor);
    }
    if (first.error) return <Notice tone="danger" text={first.error} />;
    if (!first.data) return <Loading />;
    return (
        <>
            <SearchBox value={q} onChange={setQ} placeholder="Filter my patients" />
            <Small>{first.data.total} patient{first.data.total === 1 ? '' : 's'} you have seen. A patient becomes yours when you start a visit with them.</Small>
            <View style={{ height: space.sm }} />
            {shown.length ? shown.map(p => <PatientCard key={p.id} p={p} />)
                : <Empty title={q ? 'No match' : 'No patients yet'} text={q ? undefined : 'Search all patients to find someone, or register a new patient, then start a visit.'} />}
            {more ? <Button title="Show more" kind="ghost" onPress={() => { void loadMore(); }} /> : null}
        </>
    );
}

function RegistrySearch() {
    const [q, setQ] = useState('');
    const [results, setResults] = useState<RegistryPatient[] | null>(null);
    const [kind, setKind] = useState<string>('');
    const [page, setPage] = useState(1);
    const [more, setMore] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Search as you type, after a short pause (fewer requests on slow connections)
    useEffect(() => {
        const term = q.trim();
        if (term.length < 3) { setResults(null); setError(null); return; }
        const t = setTimeout(() => { void run(term, 1); }, 400);
        return () => clearTimeout(t);
    }, [q]);

    async function run(term: string, p: number) {
        setBusy(true); setError(null);
        try {
            const r = await api<{ kind: string; page: number; more: boolean; patients: RegistryPatient[] }>(
                `/registry/search?q=${encodeURIComponent(term)}&page=${p}`);
            setKind(r.kind); setPage(p); setMore(r.more);
            setResults(prev => (p === 1 ? r.patients : [...(prev || []), ...r.patients]));
        } catch (e) { setError(formError(e).message); } finally { setBusy(false); }
    }

    return (
        <>
            <SearchBox value={q} onChange={setQ} autoFocus placeholder="Name, patient number, phone or NRC" />
            <Small>Search only for patients you are caring for. Every search is recorded and the patient can see who opened their file.</Small>
            <View style={{ height: space.sm }} />
            {error ? <Notice tone="danger" text={error} /> : null}
            {busy && !results ? <Loading /> : null}
            {results && results.length === 0 ? <Empty title="No patient found" text="Check the spelling, try the phone number or NRC, or register them as a new patient." /> : null}
            {results && results.length ? <Small>{kind === 'name' ? 'Closest names first' : `Matched by ${kind.replace('_', ' ')}`}</Small> : null}
            {results?.map(p => <PatientCard key={p.id} p={p} />)}
            {more ? <Button title="Show more" kind="ghost" busy={busy} onPress={() => { void run(q.trim(), page + 1); }} /> : null}
        </>
    );
}
