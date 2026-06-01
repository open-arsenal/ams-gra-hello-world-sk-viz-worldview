import { afterEach, describe, expect, it, vi } from 'vitest';

import * as coord from './coord.js';
import { hasValidCzmlId, isUciSource, parseAngularRates, parsePacketPosition, extractEmbeddedUciPayload } from './packet.js';

describe('packet parsing helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('isUciSource', () => {
    it('returns true when source is uci', () => {
      expect(isUciSource({ properties: { source: 'uci' } })).toBe(true);
    });

    it('returns false when source is not uci', () => {
      expect(isUciSource({ properties: { source: 'dis' } })).toBe(false);
      expect(isUciSource({ properties: {} })).toBe(false);
      expect(isUciSource({})).toBe(false);
      expect(isUciSource(null)).toBe(false);
    });
  });

  describe('extractEmbeddedUciPayload', () => {
    it('returns null if packet is not a uci source', () => {
      expect(extractEmbeddedUciPayload({ properties: { source: 'dis' } })).toBeNull();
    });

    it('returns null if message_type is missing', () => {
      expect(extractEmbeddedUciPayload({ properties: { source: 'uci', uci: { Foo: {} } } })).toBeNull();
    });

    it('returns null if message is missing for message_type', () => {
      expect(extractEmbeddedUciPayload({ properties: { source: 'uci', message_type: 'Foo', uci: { Bar: {} } } })).toBeNull();
    });

    it('returns messageType and message when present', () => {
      const result = extractEmbeddedUciPayload({
        properties: {
          source: 'uci',
          message_type: 'SystemStatus',
          uci: {
            SystemStatus: { MessageData: { SystemState: 'OPERATIONAL' } }
          }
        }
      });
      expect(result).toEqual({
        messageType: 'SystemStatus',
        message: { MessageData: { SystemState: 'OPERATIONAL' } }
      });
    });
  });

  describe('hasValidCzmlId', () => {
    it('returns true for valid string ids', () => {
      expect(hasValidCzmlId({ id: 'document' })).toBe(true);
      expect(hasValidCzmlId({ id: 'entity-1' })).toBe(true);
    });

    it('returns false for missing, null, or non-string ids', () => {
      expect(hasValidCzmlId(null)).toBe(false);
      expect(hasValidCzmlId(undefined)).toBe(false);
      expect(hasValidCzmlId({})).toBe(false);
      expect(hasValidCzmlId({ id: null })).toBe(false);
      expect(hasValidCzmlId({ id: undefined })).toBe(false);
      expect(hasValidCzmlId({ id: 123 })).toBe(false);
      expect(hasValidCzmlId({ id: { foo: 'bar' } })).toBe(false);
      expect(hasValidCzmlId({ id: '' })).toBe(false);
    });
  });

  it('prefers bare dr key for yaw rate', () => {
    const rates = parseAngularRates({
      dp: 1,
      dq_rps: 2,
      dr: 3,
      dr_rate: 4,
      dr_rps: 5,
    });

    expect(rates).toEqual({ dpRps: 1, dqRps: 2, drRps: 3 });
  });

  it('falls back to dr_rate then dr_rps when dr is absent', () => {
    expect(parseAngularRates({ dr_rate: 4, dr_rps: 5 }).drRps).toBe(4);
    expect(parseAngularRates({ dr_rps: 5 }).drRps).toBe(5);
  });

  it('rejects malformed cartographicDegrees payloads', () => {
    expect(parsePacketPosition({ position: { cartographicDegrees: 'bad' } })).toBeNull();
    expect(parsePacketPosition({ position: { cartographicDegrees: [1, 2] } })).toBeNull();
    expect(parsePacketPosition({ position: { cartographicDegrees: [1, Number.NaN, 3] } })).toBeNull();
  });

  it('rejects out-of-range cartographicDegrees latitude/longitude values', () => {
    expect(parsePacketPosition({ position: { cartographicDegrees: [10, 91, 100] } })).toBeNull();
    expect(parsePacketPosition({ position: { cartographicDegrees: [10, -91, 100] } })).toBeNull();
    expect(parsePacketPosition({ position: { cartographicDegrees: [181, 10, 100] } })).toBeNull();
    expect(parsePacketPosition({ position: { cartographicDegrees: [-181, 10, 100] } })).toBeNull();
  });

  it('accepts boundary cartographicDegrees latitude/longitude values', () => {
    expect(parsePacketPosition({ position: { cartographicDegrees: [180, 90, 100] } })).not.toBeNull();
    expect(parsePacketPosition({ position: { cartographicDegrees: [-180, -90, 100] } })).not.toBeNull();
  });

  it('rejects malformed cartesian payloads', () => {
    expect(parsePacketPosition({ position: { cartesian: [1, 2] } })).toBeNull();
    expect(parsePacketPosition({ position: { cartesian: [1, Number.NaN, 3] } })).toBeNull();
    expect(parsePacketPosition({ position: { cartesian: [1, Number.POSITIVE_INFINITY, 3] } })).toBeNull();
    expect(parsePacketPosition({ position: { cartesian: [1, 'bad', 3] } })).toBeNull();
  });

  it('parses valid cartographicDegrees payloads', () => {
    const parsed = parsePacketPosition({ position: { cartographicDegrees: [10, 20, 300] } });
    expect(parsed).not.toBeNull();
    expect(parsed.lon).toBe(10);
    expect(parsed.lat).toBe(20);
    expect(parsed.alt).toBe(300);
    expect(Number.isFinite(parsed.ecefX)).toBe(true);
    expect(Number.isFinite(parsed.ecefY)).toBe(true);
    expect(Number.isFinite(parsed.ecefZ)).toBe(true);
  });

  it('parses valid cartesian payloads', () => {
    const parsed = parsePacketPosition({ position: { cartesian: [6378137, 0, 0] } });
    expect(parsed).not.toBeNull();
    expect(parsed.ecefX).toBe(6378137);
    expect(parsed.ecefY).toBe(0);
    expect(parsed.ecefZ).toBe(0);
    expect(Number.isFinite(parsed.lon)).toBe(true);
    expect(Number.isFinite(parsed.lat)).toBe(true);
    expect(Number.isFinite(parsed.alt)).toBe(true);
  });

  it('rejects packet when both cartesian and cartographicDegrees are present', () => {
    const parsed = parsePacketPosition({
      position: {
        cartesian: [6378137, 0, 0],
        cartographicDegrees: [10, 20, 300],
      },
    });

    expect(parsed).toBeNull();
  });

  it('rejects cartesian payload when ECEF to geodetic conversion fails', () => {
    vi.spyOn(coord, 'ecefToGeodetic').mockReturnValue(null);

    const parsed = parsePacketPosition({
      position: {
        cartesian: [6378137, 0, 0],
      },
    });

    expect(parsed).toBeNull();
  });
});
