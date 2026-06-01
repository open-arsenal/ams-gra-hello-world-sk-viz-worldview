/** Minimum positive frame delta used when elapsed wall time is invalid. */
export const MIN_FRAME_DELTA_SECONDS = 0.001;

/** Create mutable frame timing state for render-loop updates. */
export function createFrameDeltaTracker(nowMs, minDeltaSeconds = MIN_FRAME_DELTA_SECONDS) {
    const safeMinDeltaSeconds = Number.isFinite(minDeltaSeconds) && minDeltaSeconds > 0
        ? minDeltaSeconds
        : MIN_FRAME_DELTA_SECONDS;

    return {
        lastNowMs: Number.isFinite(nowMs) ? nowMs : 0,
        minDeltaSeconds: safeMinDeltaSeconds,
    };
}

/** Return elapsed frame time in seconds, clamped to a safe minimum. */
export function consumeFrameDelta(tracker, nowMs) {
    const safeNowMs = Number.isFinite(nowMs) ? nowMs : tracker.lastNowMs;
    const elapsedMs = safeNowMs - tracker.lastNowMs;
    tracker.lastNowMs = safeNowMs;

    if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
        return tracker.minDeltaSeconds;
    }

    return Math.max(tracker.minDeltaSeconds, elapsedMs / 1000.0);
}

/** Compute exponential smoothing alpha for a frame step. */
export function smoothingAlpha(dtSeconds, tauSeconds) {
    if (!Number.isFinite(dtSeconds) || dtSeconds <= 0) {
        return 0;
    }

    if (!Number.isFinite(tauSeconds) || tauSeconds <= 0) {
        return 1;
    }

    const alpha = 1.0 - Math.exp(-dtSeconds / tauSeconds);
    if (!Number.isFinite(alpha)) {
        return 1;
    }

    return Math.max(0, Math.min(1, alpha));
}
