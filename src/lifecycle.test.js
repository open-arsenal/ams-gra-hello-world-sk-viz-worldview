import { describe, expect, it } from 'vitest';

import {
  ENTITY_STALE_AFTER_SECONDS,
  ENTITY_REAP_AFTER_SECONDS,
  elapsedSinceUpdateSeconds,
  isDomeEligible,
  isFeedTelemetryStale,
  isTrackReapable,
  isTrackStale,
  resolveFeedConnectionState,
  trackStatusLabel,
} from './lifecycle.js';

describe('lifecycle helpers', () => {
  it('marks a track stale at and beyond threshold', () => {
    expect(isTrackStale(10, 10 + ENTITY_STALE_AFTER_SECONDS - 0.001)).toBe(false);
    expect(isTrackStale(10, 10 + ENTITY_STALE_AFTER_SECONDS)).toBe(true);
  });

  it('returns status label for live and stale tracks', () => {
    expect(trackStatusLabel(100, 102)).toBe('Live');
    expect(trackStatusLabel(100, 106)).toBe('Stale');
  });

  it('treats invalid timestamps as stale-safe', () => {
    expect(elapsedSinceUpdateSeconds(Number.NaN, 10)).toBe(Number.POSITIVE_INFINITY);
    expect(trackStatusLabel(Number.NaN, 10)).toBe('Stale');
  });

  it('marks a track reapable at and beyond the reap threshold', () => {
    expect(isTrackReapable(10, 10 + ENTITY_REAP_AFTER_SECONDS - 0.001)).toBe(false);
    expect(isTrackReapable(10, 10 + ENTITY_REAP_AFTER_SECONDS)).toBe(true);
  });

  it('supports custom stale and reap thresholds', () => {
    expect(isTrackStale(10, 17.9, 8)).toBe(false);
    expect(isTrackStale(10, 18.0, 8)).toBe(true);
    expect(trackStatusLabel(10, 17.9, 8)).toBe('Live');
    expect(trackStatusLabel(10, 18.0, 8)).toBe('Stale');
    expect(isTrackReapable(10, 54.9, 45)).toBe(false);
    expect(isTrackReapable(10, 55.0, 45)).toBe(true);
  });

  it('reap threshold is strictly longer than stale threshold', () => {
    expect(ENTITY_REAP_AFTER_SECONDS).toBeGreaterThan(ENTITY_STALE_AFTER_SECONDS);
  });

  it('treats invalid timestamps as reapable', () => {
    expect(isTrackReapable(Number.NaN, 10)).toBe(true);
    expect(isTrackReapable(undefined, 10)).toBe(true);
  });

  it('enforces strict dome eligibility tuple', () => {
    expect(isDomeEligible(3, 7, 1)).toBe(true);
    expect(isDomeEligible(2, 7, 1)).toBe(false);
    expect(isDomeEligible(3, 1, 1)).toBe(false);
    expect(isDomeEligible(3, 7, 2)).toBe(false);
  });

  it('marks a connected-but-silent socket stale once the stale threshold elapses', () => {
    expect(isFeedTelemetryStale({
      lastPacketAtMs: null,
      connectedAtMs: 10_000,
      nowMs: 14_999,
      staleAfterSeconds: 5,
    })).toBe(false);

    expect(isFeedTelemetryStale({
      lastPacketAtMs: null,
      connectedAtMs: 10_000,
      nowMs: 15_000,
      staleAfterSeconds: 5,
    })).toBe(true);

    expect(isFeedTelemetryStale({
      lastPacketAtMs: null,
      connectedAtMs: null,
      nowMs: 50_000,
      staleAfterSeconds: 5,
    })).toBe(false);
  });

  it('tracks freshness by last applied packet and preserves stale status until a fresh packet is applied', () => {
    expect(isFeedTelemetryStale({
      lastPacketAtMs: 20_000,
      connectedAtMs: 10_000,
      nowMs: 24_999,
      staleAfterSeconds: 5,
    })).toBe(false);

    expect(isFeedTelemetryStale({
      lastPacketAtMs: 20_000,
      connectedAtMs: 10_000,
      nowMs: 25_000,
      staleAfterSeconds: 5,
    })).toBe(true);

    // Disconnected socket with an old applied packet stays stale while disconnected.
    expect(isFeedTelemetryStale({
      lastPacketAtMs: 20_000,
      connectedAtMs: null,
      nowMs: 30_000,
      staleAfterSeconds: 5,
    })).toBe(true);

    // Fresh reconnect gets one threshold window before going stale if silent.
    expect(isFeedTelemetryStale({
      lastPacketAtMs: 20_000,
      connectedAtMs: 32_000,
      nowMs: 35_000,
      staleAfterSeconds: 5,
    })).toBe(false);
    expect(isFeedTelemetryStale({
      lastPacketAtMs: 20_000,
      connectedAtMs: 32_000,
      nowMs: 37_000,
      staleAfterSeconds: 5,
    })).toBe(true);

    // Invalid nowMs or fallback threshold handles edge inputs safely.
    expect(isFeedTelemetryStale({
      lastPacketAtMs: 10_000,
      connectedAtMs: 10_000,
      nowMs: Number.NaN,
    })).toBe(false);
    expect(isFeedTelemetryStale({
      lastPacketAtMs: 10_000,
      connectedAtMs: 10_000,
      nowMs: 10_000 + ENTITY_STALE_AFTER_SECONDS * 1000,
      staleAfterSeconds: 0,
    })).toBe(true);
  });

  it('transitions Live <-> Stale only for connected socket states', () => {
    expect(resolveFeedConnectionState('Live', true)).toBe('Stale');
    expect(resolveFeedConnectionState('Live', false)).toBe('Live');
    expect(resolveFeedConnectionState('Stale', false)).toBe('Live');
    expect(resolveFeedConnectionState('Stale', true)).toBe('Stale');
    expect(resolveFeedConnectionState('Connecting', true)).toBe('Connecting');
    expect(resolveFeedConnectionState('Reconnecting', false)).toBe('Reconnecting');
  });
});
