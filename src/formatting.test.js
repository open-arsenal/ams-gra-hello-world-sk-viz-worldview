import { describe, expect, it, vi, afterEach } from 'vitest';

import {
  altFeetValue,
  knotsValue,
  tacticalLabelText,
  formatSecondsAgo,
  formatDistanceNm,
  entityIdFromCzml,
} from './formatting.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('formatting helpers', () => {
  it('converts altitude meters to rounded feet string value', () => {
    expect(altFeetValue(1000)).toBe('3,281');
  });

  it('returns placeholder for non-finite altitude values', () => {
    expect(altFeetValue(undefined)).toBe('--');
    expect(altFeetValue(Number.NaN)).toBe('--');
    expect(altFeetValue(Number.POSITIVE_INFINITY)).toBe('--');
    expect(altFeetValue(Number.NEGATIVE_INFINITY)).toBe('--');
  });

  it('converts valid knots values', () => {
    expect(knotsValue(100.5)).toBe('101');
  });

  it('returns placeholder for non-finite knots values', () => {
    expect(knotsValue(Number.NaN)).toBe('--');
  });

  it('normalizes tactical labels to upper case', () => {
    expect(tacticalLabelText('eagle11')).toBe('EAGLE11');
  });

  it('formats elapsed seconds from a timestamp', () => {
    vi.spyOn(Date, 'now').mockReturnValue(30_000);
    expect(formatSecondsAgo(null)).toBe('never');
    expect(formatSecondsAgo(30_000)).toBe('just now'); // 0 seconds
    expect(formatSecondsAgo(29_000)).toBe('1s ago');
    expect(formatSecondsAgo(28_500)).toBe('1s ago');
    expect(formatSecondsAgo(20_000)).toBe('10s ago'); // 10 seconds

    // 1m ago boundary
    expect(formatSecondsAgo(30_000 - 60_000)).toBe('1m ago');
    
    // Xm ago boundary
    expect(formatSecondsAgo(30_000 - 120_000)).toBe('2m ago');
    expect(formatSecondsAgo(30_000 - 65_000)).toBe('1m ago');
  });

  it('formats nautical mile distance with one decimal place', () => {
    expect(formatDistanceNm(3_704)).toBe('2.0');
    expect(formatDistanceNm(Number.POSITIVE_INFINITY)).toBe('--');
  });

  it('parses DIS entity ID numeric suffix from CZML ID', () => {
    expect(entityIdFromCzml('node-air-42')).toBe(42);
    expect(entityIdFromCzml('entity-0042')).toBe(42);
    expect(entityIdFromCzml('entity- 15 ')).toBe(15);
    expect(entityIdFromCzml('15')).toBe(15);
  });

  it('returns sentinel -1 and warns for non-numeric suffixes', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(entityIdFromCzml('entity-alpha')).toBe(-1);
    expect(entityIdFromCzml('entity-')).toBe(-1);
    expect(entityIdFromCzml('entity--')).toBe(-1);
    expect(entityIdFromCzml('entity-11abc')).toBe(-1);
    expect(entityIdFromCzml('entity-+42')).toBe(-1);
    expect(entityIdFromCzml('entity-1e5')).toBe(-1);

    expect(warnSpy).toHaveBeenCalledTimes(6);
  });

  it('returns sentinel -1 and warns for malformed id values', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(entityIdFromCzml('')).toBe(-1);
    expect(entityIdFromCzml('   ')).toBe(-1);
    expect(entityIdFromCzml(undefined)).toBe(-1);

    expect(warnSpy).toHaveBeenCalledTimes(3);
  });
});
