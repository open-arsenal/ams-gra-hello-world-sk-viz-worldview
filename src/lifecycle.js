/** Tracks with no updates past this threshold are shown as stale. */
export const ENTITY_STALE_AFTER_SECONDS = 5;

/**
 * Tracks stale longer than this are removed from the map entirely.
 * Acts as a client-side safety net when graupel disconnects and cannot
 * send explicit delete packets.
 */
export const ENTITY_REAP_AFTER_SECONDS = 30;

/** Return elapsed seconds since the last update. */
export function elapsedSinceUpdateSeconds(updateTimeSeconds, nowSeconds) {
  if (!Number.isFinite(updateTimeSeconds) || !Number.isFinite(nowSeconds)) {
    return Number.POSITIVE_INFINITY;
  }
  return Math.max(0, nowSeconds - updateTimeSeconds);
}

/** Decide whether stale styling should be applied. */
export function isTrackStale(updateTimeSeconds, nowSeconds) {
  return elapsedSinceUpdateSeconds(updateTimeSeconds, nowSeconds) >= ENTITY_STALE_AFTER_SECONDS;
}

/** Decide whether a track should be reaped (removed) from the map. */
export function isTrackReapable(updateTimeSeconds, nowSeconds) {
  return elapsedSinceUpdateSeconds(updateTimeSeconds, nowSeconds) >= ENTITY_REAP_AFTER_SECONDS;
}

/** Return the status label shown in the UI. */
export function trackStatusLabel(updateTimeSeconds, nowSeconds) {
  return isTrackStale(updateTimeSeconds, nowSeconds) ? 'Stale' : 'Live';
}

/** Neutral land radios are eligible for dome overlays. */
export function isDomeEligible(forceId, entityKind, entityDomain) {
  return forceId === 3 && entityKind === 7 && entityDomain === 1;
}
