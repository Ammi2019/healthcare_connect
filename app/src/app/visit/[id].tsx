import { useLocalSearchParams } from 'expo-router';
import { type PatientFile } from '@/lib/api';
import { useApi } from '@/lib/useApi';
import { VisitRecord } from '@/components/VisitRecord';
import { Loading, Notice, Screen } from '@/ui/components';

export default function VisitScreen() {
    const { id } = useLocalSearchParams<{ id: string }>();
    const { data, error } = useApi<{ file: PatientFile }>('/my-file');
    if (error) return <Screen><Notice tone="danger" text={error} /></Screen>;
    if (!data) return <Loading />;
    const e = data.file.encounters.find(x => x.id === id);
    if (!e) return <Screen><Notice tone="warning" text="This visit record was not found." /></Screen>;
    return <Screen><VisitRecord e={e} /></Screen>;
}
