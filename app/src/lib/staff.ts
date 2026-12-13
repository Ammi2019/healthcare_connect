// Small helpers shared by the staff screens.
import { useEffect, useState } from 'react';
import { loadProtected } from './protectedFile';

// Which screen fixes each step of the readiness list
export function stepTarget(step: string): string | null {
    if (step.includes('practising_licence') || step.includes('national_id')) return '/work/documents';
    if (step === 'sign_pledge') return '/work/pledge';
    if (step === 'add_equipment') return '/work/equipment';
    if (step === 'add_photo' || step === 'photo_review') return '/work/profile';
    if (step === 'add_email') return '/work/me';
    return null;
}

/** My own profile photo (approved or waiting for review), as a local address <Image> can show. */
export function useMyPhoto(has: boolean | undefined) {
    const [uri, setUri] = useState<string | null>(null);
    useEffect(() => {
        if (!has) { setUri(null); return; }
        loadProtected('/practitioner/photo', 'my-photo.jpg').then(setUri).catch(() => setUri(null));
    }, [has]);
    return uri;
}


/** " · NMCZ/RN/12345" (the council's name only when the number does not already start with it). */
export function councilLine(regulator: string | null, number: string | null): string {
    if (!regulator) return '';
    if (!number) return ` · ${regulator}`;
    return number.toUpperCase().startsWith(regulator) ? ` · ${number}` : ` · ${regulator} ${number}`;
}
