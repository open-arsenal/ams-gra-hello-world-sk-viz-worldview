import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';

import { ecefSpeedKts, ecefToGeodetic } from './coord.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('coordinate helpers', () => {
  it('converts known ECEF coordinates to geodetic values', () => {
    const sourceLon = -104.8214;
    const sourceLat = 38.8339;
    const sourceAlt = 1234.5;
    const cart = Cesium.Cartesian3.fromDegrees(sourceLon, sourceLat, sourceAlt);

    const geo = ecefToGeodetic(cart.x, cart.y, cart.z);

    expect(geo).not.toBeNull();
    expect(geo.lon).toBeCloseTo(sourceLon, 6);
    expect(geo.lat).toBeCloseTo(sourceLat, 6);
    expect(geo.alt).toBeCloseTo(sourceAlt, 3);
  });

  it('returns null when cartographic conversion cannot be derived', () => {
    vi.spyOn(Cesium.Cartographic, 'fromCartesian').mockReturnValue(undefined);

    expect(ecefToGeodetic(1, 2, 3)).toBeNull();
  });

  it('converts ECEF velocity in meters per second to knots', () => {
    expect(ecefSpeedKts(0, 0, 0)).toBe(0);
    expect(ecefSpeedKts(1, 0, 0)).toBeCloseTo(1.943844, 6);
    expect(ecefSpeedKts(100, 0, 0)).toBeCloseTo(194.3844, 6);
  });
});
