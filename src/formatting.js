// ── Display formatting utilities ─────────────────────────────────────────────

export function altFeetValue(alt) {
    if (!Number.isFinite(alt)) return '--';
    return Math.round(alt * 3.28084).toLocaleString();
}

export function knotsValue(knots) {
    if (!Number.isFinite(knots)) return '--';
    return Math.round(knots).toLocaleString();
}

export function escapeHtml(value) {
    return String(value)
        .replaceAll('&', '&amp;')
        .replaceAll('<', '&lt;')
        .replaceAll('>', '&gt;')
        .replaceAll('"', '&quot;')
        .replaceAll("'", '&#39;');
}

export function tacticalLabelText(name) {
    return name.toUpperCase();
}

export function formatSecondsAgo(ts) {
    if (!ts) return 'never';
    const seconds = Math.max(0, Math.floor((Date.now() - ts) / 1000));
    if (seconds < 1) return 'just now';
    if (seconds === 1) return '1s ago';
    if (seconds < 60) return `${seconds}s ago`;
    const mins = Math.floor(seconds / 60);
    if (mins === 1) return '1m ago';
    return `${mins}m ago`;
}

export function formatDistanceNm(meters) {
    if (!Number.isFinite(meters)) return '--';
    return (meters / 1852.0).toFixed(1);
}

/**
 * Parses a DIS entity ID from the last hyphen-delimited CZML ID token.
 *
 * Returns `-1` and emits a warning when the suffix is missing or not a
 * complete integer token.
 */
export function entityIdFromCzml(czmlId) {
    if (typeof czmlId !== 'string') {
        console.warn(`[worldview] invalid CZML entity id=${JSON.stringify(czmlId)}; using sentinel -1`);
        return -1;
    }

    const suffix = czmlId.split('-').pop()?.trim() ?? '';
    if (!/^-?\d+$/.test(suffix)) {
        console.warn(`[worldview] invalid CZML entity id=${JSON.stringify(czmlId)}; using sentinel -1`);
        return -1;
    }

    return Number.parseInt(suffix, 10);
}
