// Where the patient lives: province -> district -> town, each from a dropdown.
// The district decides the patient number's ending (its NRC code, e.g. -64 for Chingola).
// There is no official national list of towns, so the town list grows as people add theirs:
// if a town is missing, "My town is not listed" lets the patient type it, and it is then
// offered to the next person in that district.
import { useEffect, useMemo } from 'react';
import { useApi } from '@/lib/useApi';
import { Field, Notice } from '@/ui/components';
import { Select } from '@/ui/Select';

export type Location = { province_id: string | null; district_id: string | null; town_id: string | null; town_name: string };
export const emptyLocation: Location = { province_id: null, district_id: null, town_id: null, town_name: '' };
const OTHER = 'other';

type Province = { id: number; name: string; districts: { id: number; name: string; nrc_code: string | null }[] };
type Town = { id: number; name: string };

/** True when enough is chosen to register. */
export function locationComplete(l: Location) {
    return !!l.district_id && (!!l.town_id && l.town_id !== OTHER || l.town_name.trim().length >= 2);
}

/** The fields the API expects: district_id plus town_id, or town_name for a new town. */
export function locationBody(l: Location): Record<string, string> {
    if (!l.district_id) return {};
    return l.town_id && l.town_id !== OTHER
        ? { district_id: l.district_id, town_id: l.town_id }
        : { district_id: l.district_id, town_name: l.town_name.trim() };
}

export function LocationPicker({ value, onChange, errors }: {
    value: Location; onChange: (l: Location) => void; errors?: Record<string, string>;
}) {
    const places = useApi<{ provinces: Province[] }>('/reference/locations');
    const towns = useApi<{ towns: Town[] }>(value.district_id ? `/reference/districts/${value.district_id}/towns` : null);

    const provinces = places.data?.provinces || [];
    const province = provinces.find(p => String(p.id) === value.province_id);
    const districtOptions = useMemo(() => (province?.districts || []).map(d => ({ value: String(d.id), label: d.name })), [province]);
    const townOptions = useMemo(() => [
        ...(towns.data?.towns || []).map(t => ({ value: String(t.id), label: t.name })),
        { value: OTHER, label: 'My town is not listed', hint: 'Type its name instead' },
    ], [towns.data]);

    // Nothing listed yet for this district: go straight to typing the town
    const noTowns = !!value.district_id && !!towns.data && towns.data.towns.length === 0;
    useEffect(() => {
        if (noTowns && value.town_id !== OTHER) onChange({ ...value, town_id: OTHER });
    }, [noTowns]); // eslint-disable-line react-hooks/exhaustive-deps

    if (places.error) return <Notice tone="danger" text={`Could not load the list of places. ${places.error}`} />;

    return (
        <>
            <Select label="Province" value={value.province_id} placeholder={places.data ? 'Choose your province' : 'Loading …'}
                disabled={!places.data}
                options={provinces.map(p => ({ value: String(p.id), label: p.name }))}
                onChange={v => onChange({ ...emptyLocation, province_id: v })} />
            <Select label="District" value={value.district_id} placeholder={province ? 'Choose your district' : 'Choose a province first'}
                disabled={!province} options={districtOptions} error={errors?.district_id}
                onChange={v => onChange({ ...value, district_id: v, town_id: null, town_name: '' })} />
            {value.district_id && !noTowns ? (
                <Select label="Town or area" value={value.town_id} placeholder={towns.data ? 'Choose your town' : 'Loading …'}
                    disabled={!towns.data} options={townOptions} searchable error={value.town_id === OTHER ? undefined : errors?.town_id}
                    onChange={v => onChange({ ...value, town_id: v, town_name: '' })} />
            ) : null}
            {value.town_id === OTHER ? (
                <Field label={noTowns ? 'Town or area' : 'Name of your town or area'} value={value.town_name}
                    onChangeText={t => onChange({ ...value, town_name: t })} placeholder="e.g. Nchanga"
                    hint={noTowns ? 'No towns are listed for this district yet. Type yours and it will be added.' : 'It will be added to the list for this district.'}
                    error={errors?.town_name || errors?.town_id} />
            ) : null}
        </>
    );
}
