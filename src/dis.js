// ── DIS protocol helpers: parsing, type labels, DR models, force colors ──────

// Air Platform Appearance bitfield (DIS UID 31)
// Bit 21 = is_frozen — used as "manual override active" (pilot has control).
// Semantically: frozen = autopilot simulation not driving the entity.
export function parseAirAppearance(appearance) {
    if (typeof appearance !== 'number') return { manualOverride: false, powerPlantOn: false };
    return {
        powerPlantOn:   ((appearance >> 22) & 1) !== 0,
        manualOverride: ((appearance >> 21) & 1) !== 0, // is_frozen = pilot override
    };
}

export function forceIdToColor(forceId) {
    switch (forceId) {
        case 0: return [255, 255, 255, 255]; // Other/Unaffiliated = white
        case 1: return [0, 255, 255, 255];   // Friendly = cyan
        case 2: return [255, 0, 0, 255];     // Opposing = red
        case 3: return [255, 255, 0, 255];   // Neutral = yellow
        default: return [255, 255, 255, 255]; // Other = white
    }
}

export function drmIntToModel(drmInt) {
    switch (drmInt) {
        case 1: return { position: 'Static', orientation: false, frame: null };
        case 2: return { position: 'DRM_FPW', orientation: false, frame: 'world' };
        case 3: return { position: 'DRM_FPW', orientation: true, frame: 'world' };
        case 4: return { position: 'DRM_RVW', orientation: true, frame: 'world' };
        case 5: return { position: 'DRM_FVW', orientation: false, frame: 'world' };
        case 6: return { position: 'DRM_FPW', orientation: false, frame: 'body' };
        case 7: return { position: 'DRM_FPW', orientation: true, frame: 'body' };
        case 8: return { position: 'DRM_RVB', orientation: true, frame: 'body' };
        case 9: return { position: 'DRM_FVB', orientation: false, frame: 'body' };
        default: return { position: null, orientation: false, frame: null };
    }
}

// Parse DRM from string labels.
export function parseDeadReckoningModel(packet) {
    const drm = packet?.properties?.drm ?? null;
    if (drm === 'Static') return { position: 'Static', orientation: false, frame: null };
    if (drm === 'DRM_FPW') return { position: 'DRM_FPW', orientation: false, frame: 'world' };
    if (drm === 'DRM_RPW') return { position: 'DRM_FPW', orientation: true, frame: 'world' };
    if (drm === 'DRM_FVW') return { position: 'DRM_FVW', orientation: false, frame: 'world' };
    if (drm === 'DRM_RVW') return { position: 'DRM_RVW', orientation: true, frame: 'world' };
    if (drm === 'DRM_FPB') return { position: 'DRM_FPW', orientation: false, frame: 'body' };
    if (drm === 'DRM_RPB') return { position: 'DRM_FPW', orientation: true, frame: 'body' };
    if (drm === 'DRM_FVB') return { position: 'DRM_FVB', orientation: false, frame: 'body' };
    if (drm === 'DRM_RVB') return { position: 'DRM_RVB', orientation: true, frame: 'body' };
    return { position: null, orientation: false, frame: null };
}

export function isStaticEntity(drmPosition) {
    return drmPosition === 'Static';
}

export function parseEntityName(packet, fallbackId) {
    const raw = packet?.properties?.marking ?? null;
    if (typeof raw === 'string') {
        const cleaned = raw.replace(/\0/g, '').trim();
        if (cleaned.length > 0) return cleaned;
    }
    return fallbackId || '--';
}

export function toNumberOrNull(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    return null;
}

export function disTypeFriendlyLabel(kind, domain, country, category) {
    const key = `${kind}-${domain}-${country}-${category}`;
    const known = {
        '5-1-225-1': 'CulturalFeature/Land/USA/Building',
        '1-2-225-1': 'Platform/Air/USA/Fighter-Attack',
        '1-2-225-84': 'Platform/Air/USA/Civilian-Fixed-Wing',
        '7-1-225-1': 'Radio/Land/USA',
    };
    return known[key] || null;
}

export function parseEntityTypeLabel(packet) {
    const props = packet?.properties || {};
    const kind = props.entity_type_kind ?? null;
    const domain = props.entity_type_domain ?? null;
    const country = props.entity_type_country ?? null;
    const category = props.entity_type_category ?? null;
    const subcategory = props.entity_type_subcategory ?? null;
    const specific = props.entity_type_specific ?? null;

    const friendly = disTypeFriendlyLabel(kind, domain, country, category);
    if (friendly) return friendly;

    const parts = [];
    if (kind !== null) parts.push(`K${kind}`);
    if (domain !== null) parts.push(`D${domain}`);
    if (country !== null) parts.push(`C${country}`);
    if (category !== null) parts.push(`CAT${category}`);
    if (subcategory !== null) parts.push(`SUB${subcategory}`);
    if (specific !== null) parts.push(`SP${specific}`);
    return parts.length > 0 ? parts.join('-') : '--';
}

export function parseTypeDebug(packet) {
    const props = packet?.properties || {};
    return {
        entity_type_kind: props.entity_type_kind ?? null,
        entity_type_domain: props.entity_type_domain ?? null,
        entity_type_country: props.entity_type_country ?? null,
        entity_type_category: props.entity_type_category ?? null,
        entity_type_subcategory: props.entity_type_subcategory ?? null,
        entity_type_specific: props.entity_type_specific ?? null,
        marking: props.marking ?? null,
        drm: props.drm ?? null,
    };
}

// Reference: https://en.wikipedia.org/wiki/ISO_3166-1_alpha-3
// NATO member list reference: https://www.nato.int/en/about-us/organization/nato-member-countries
const DIS_COUNTRY_TO_ISO3166_1_ALPHA3 = {
    0: 'XXX',
    2: 'ALB',
    21: 'BEL',
    33: 'BGR',
    39: 'CAN',
    57: 'DNK',
    70: 'FIN',
    71: 'FRA',
    78: 'DEU',
    82: 'GRC',
    97: 'HUN',
    98: 'ISL',
    106: 'ITA',
    128: 'LUX',
    153: 'NLD',
    163: 'NOR',
    175: 'POL',
    176: 'PRT',
    180: 'ROU',
    198: 'ESP',
    205: 'SWE',
    218: 'TUR',
    224: 'GBR',
    225: 'USA',
    249: 'HRV',
    250: 'EST',
    254: 'LVA',
    255: 'LTU',
    256: 'MKD',
    259: 'MNE',
    262: 'SVN',
    267: 'CZE',
    268: 'SVK',
};

export function countryCodeToAcronym(countryCode) {
    if (countryCode === null || countryCode === undefined) return '--';
    return DIS_COUNTRY_TO_ISO3166_1_ALPHA3[countryCode] || String(countryCode);
}

export function countryCodeToBracket(countryCode) {
    if (countryCode === null || countryCode === undefined) return '[--]';
    return `[${countryCodeToAcronym(countryCode)}]`;
}

export const DOME_RADIUS_M = 2 * 1609.34;
export const DOME_RADIUS_KIND7_M = 20_000;

export function domeRadiusForEntityKind(entityKind) {
    return entityKind === 7 ? DOME_RADIUS_KIND7_M : DOME_RADIUS_M;
}
