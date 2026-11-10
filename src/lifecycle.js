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
export function isTrackStale(
  updateTimeSeconds,
  nowSeconds,
  staleAfterSeconds = ENTITY_STALE_AFTER_SECONDS,
) {
  const threshold = Number.isFinite(staleAfterSeconds) && staleAfterSeconds > 0
    ? staleAfterSeconds
    : ENTITY_STALE_AFTER_SECONDS;
  return elapsedSinceUpdateSeconds(updateTimeSeconds, nowSeconds) >= threshold;
}

/** Decide whether a track should be reaped (removed) from the map. */
export function isTrackReapable(
  updateTimeSeconds,
  nowSeconds,
  reapAfterSeconds = ENTITY_REAP_AFTER_SECONDS,
) {
  const threshold = Number.isFinite(reapAfterSeconds) && reapAfterSeconds > 0
    ? reapAfterSeconds
    : ENTITY_REAP_AFTER_SECONDS;
  return elapsedSinceUpdateSeconds(updateTimeSeconds, nowSeconds) >= threshold;
}

/** Return the status label shown in the UI. */
export function trackStatusLabel(
  updateTimeSeconds,
  nowSeconds,
  staleAfterSeconds = ENTITY_STALE_AFTER_SECONDS,
) {
  return isTrackStale(updateTimeSeconds, nowSeconds, staleAfterSeconds) ? 'Stale' : 'Live';
}

/** Neutral land radios are eligible for dome overlays. */
export function isDomeEligible(forceId, entityKind, entityDomain) {
  return forceId === 3 && entityKind === 7 && entityDomain === 1;
}
