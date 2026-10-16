// The page someone outside the platform opens from a share link. No sign-in: the link is the key.
// Each opening uses up one view, so the file is fetched once and kept on screen.
import { useEffect, useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { api, ApiError, type PatientFile } from '@/lib/api';
import { formatDate, formatDateTime, placeText } from '@/lib/format';
import { VisitRecord } from '@/components/VisitRecord';
import { Card, Heading, Loading, Notice, Row, Screen, Title } from '@/ui/components';

type Shared = { shared_with: { name: string; organisation: string | null }; views_left: number; link_expires_at: string; notice: string; file: PatientFile };

export default function SharedFile() {
    const { token } = useLocalSearchParams<{ token: string }>();
    const [data, setData] = useState<Shared | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        api<Shared>(`/shared/${token}`, { auth: false })
            .then(setData)
            .catch(e => setError(e instanceof ApiError ? e.message : 'This link could not be opened.'));
    }, [token]);

    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const p = data.file.patient;
    return (
        <Screen>
            <Notice tone="warning" text={data.notice} />
            <Notice text={`Shared with ${data.shared_with.name}${data.shared_with.organisation ? ` (${data.shared_with.organisation})` : ''}. ${data.views_left} view(s) left; link works until ${formatDateTime(data.link_expires_at)}.`} />
            <Title>{p.full_name}</Title>
            <Card>
                <Row label="Patient number" value={p.patient_number} />
                <Row label="Date of birth" value={p.date_of_birth ? formatDate(p.date_of_birth) : '—'} />
                <Row label="Sex" value={p.sex} />
                <Row label="Lives in" value={placeText(p)} />
                {data.file.standing_history?.allergies ? <Row label="Allergies" value={data.file.standing_history.allergies} /> : null}
                {data.file.standing_history?.chronic_conditions ? <Row label="Long-term conditions" value={data.file.standing_history.chronic_conditions} /> : null}
                {data.file.standing_history?.current_medicines ? <Row label="Current medicines" value={data.file.standing_history.current_medicines} /> : null}
            </Card>
            <Heading>Visits ({data.file.encounters.length})</Heading>
            {data.file.encounters.map(e => <Card key={e.id}><VisitRecord e={e} /></Card>)}
        </Screen>
    );
}
