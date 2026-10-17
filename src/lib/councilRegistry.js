// Checking a registration with the health worker's council.
//
// As of October 2026 neither the Health Professions Council of Zambia (HPCZ) nor the Nursing
// and Midwifery Council of Zambia (NMCZ) publishes a public verification API. HPCZ runs a
// practitioner portal (portal.hpcz.org.zm) for registration and licence renewal, and NMCZ
// publishes registers as documents on its website. So, out of the box:
//
//   * an automatic check returns "not_connected", with the council's portal for a manual check;
//   * a verifier or administrator records what the council confirmed (portal, phone, email,
//     letter or in person) with a reference, and that record is what an approval relies on.
//
// When a council gives the platform API access, set in .env:
//   HPCZ_REGISTRY_URL=https://...   HPCZ_REGISTRY_KEY=...
//   NMCZ_REGISTRY_URL=https://...   NMCZ_REGISTRY_KEY=...
// and adapt `askCouncil` below to the council's real request and reply format. The format used
// here (GET ?registration_number=&licence_number=, Bearer key, JSON reply with status / name /
// valid_until) is a placeholder of ours, not a published council format.

const PORTALS = {
    HPCZ: { name: 'Health Professions Council of Zambia', portal: 'https://portal.hpcz.org.zm', website: 'https://www.hpcz.org.zm' },
    NMCZ: { name: 'Nursing and Midwifery Council of Zambia', portal: 'https://www.gnc.org.zm', website: 'https://www.gnc.org.zm' },
};

function connection(regulator) {
    const url = process.env[`${regulator}_REGISTRY_URL`];
    const key = process.env[`${regulator}_REGISTRY_KEY`];
    return url ? { url, key } : null;
}

async function askCouncil({ url, key }, query) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(query)) if (v) u.searchParams.set(k, v);
    const res = await fetch(u, {
        headers: { Accept: 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
        signal: AbortSignal.timeout(15000),
    });
    if (res.status === 404) return { status: 'not_found' };
    if (!res.ok) throw new Error(`The council register answered ${res.status}`);
    return res.json();
}

const STATUS = { active: 'valid', valid: 'valid', not_found: 'not_found', expired: 'expired', suspended: 'suspended', inactive: 'expired' };

/**
 * Ask the council's register about a registration.
 * @param {{regulator: 'HPCZ'|'NMCZ', registration_number?: string|null, licence_number?: string|null, full_name: string}} who
 * @returns {Promise<{outcome: string, details: object}>}
 */
async function checkRegistration(who) {
    const council = PORTALS[who.regulator] || null;
    const conn = connection(who.regulator);
    if (!conn) {
        return {
            outcome: 'not_connected',
            details: {
                council: who.regulator,
                message: `${council ? council.name : who.regulator} does not offer automatic checks to this platform yet. ` +
                    'Check the registration with the council and record the result.',
                portal: council?.portal || null,
            },
        };
    }
    try {
        const reply = await askCouncil(conn, { registration_number: who.registration_number, licence_number: who.licence_number });
        const outcome = STATUS[String(reply.status || '').toLowerCase()] || 'error';
        return {
            outcome,
            details: { council: who.regulator, register_name: reply.name || null, valid_until: reply.valid_until || null, status: reply.status || null },
        };
    } catch (err) {
        return { outcome: 'error', details: { council: who.regulator, message: `Could not reach the council register: ${err.message}`, portal: council?.portal || null } };
    }
}

module.exports = { checkRegistration, PORTALS };
