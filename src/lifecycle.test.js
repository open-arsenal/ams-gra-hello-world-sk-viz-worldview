import { describe, expect, it } from 'vitest';

import {
  ENTITY_STALE_AFTER_SECONDS,
  ENTITY_REAP_AFTER_SECONDS,
  elapsedSinceUpdateSeconds,
  isDomeEligible,
  isTrackReapable,
  isTrackStale,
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
});
