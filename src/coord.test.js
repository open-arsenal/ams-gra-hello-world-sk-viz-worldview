import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Cesium from 'cesium';

import {
  bodyLosDirectionEcef,
  ecefSpeedKts,
  ecefToGeodetic,
  enuLosDirectionEcef,
} from './coord.js';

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

  it('computes normalized body and ENU LOS directions in ECEF using optional scratch vectors', () => {
    const scratch = new Cesium.Cartesian3();
    const bodyDir = bodyLosDirectionEcef(0.0, 0.0, { psiRad: 0.0, thetaRad: 0.0, phiRad: 0.0 }, scratch);
    expect(bodyDir).toBe(scratch);
    expect(bodyDir.x).toBeCloseTo(1.0, 6);
    expect(bodyDir.y).toBeCloseTo(0.0, 6);
    expect(bodyDir.z).toBeCloseTo(0.0, 6);

    const origin = Cesium.Cartesian3.fromDegrees(0.0, 0.0, 0.0);
    const enuTransform = Cesium.Transforms.eastNorthUpToFixedFrame(origin);
    const enuScratch = new Cesium.Cartesian3();
    // Azimuth 0 (North), elevation 0 -> points along +Z in ECEF at (lat=0, lon=0)
    const enuDir = enuLosDirectionEcef(0.0, 0.0, enuTransform, enuScratch);
    expect(enuDir).toBe(enuScratch);
    expect(enuDir.x).toBeCloseTo(0.0, 6);
    expect(enuDir.y).toBeCloseTo(0.0, 6);
    expect(enuDir.z).toBeCloseTo(1.0, 6);
  });
});
