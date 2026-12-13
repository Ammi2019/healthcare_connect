// ICD-10 (WHO 2019) and ICD-11 (MMS) code lists, bundled with the app so diagnosis search works
// offline (owner's decision: the code lists are part of the application). Same lists as the
// Clinician Services Mockup. Loaded on first use only.
export type IcdSystem = 'ICD-10' | 'ICD-11';
export type IcdCode = { code: string; title: string; hay: string };

const cache: Partial<Record<IcdSystem, IcdCode[]>> = {};

export function icdList(sys: IcdSystem): IcdCode[] {
    if (!cache[sys]) {
        const raw: [string, string][] = sys === 'ICD-10' ? require('../data/icd10.json') : require('../data/icd11.json');
        cache[sys] = raw.map(([code, title]) => ({ code, title, hay: (code + ' ' + title).toLowerCase() }));
    }
    return cache[sys]!;
}

/** Every word must appear; codes starting with the first word come first. At most 25 results. */
export function icdSearch(sys: IcdSystem, q: string): IcdCode[] {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const list = icdList(sys);
    const exact: IcdCode[] = [], hits: IcdCode[] = [];
    for (let i = 0; i < list.length && exact.length + hits.length < 400; i++) {
        const r = list[i]!;
        if (!words.every(w => r.hay.includes(w))) continue;
        (r.code.toLowerCase().startsWith(words[0]!) ? exact : hits).push(r);
    }
    return exact.concat(hits).slice(0, 25);
}
