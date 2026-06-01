import { afterEach, describe, expect, it, vi } from 'vitest';

import { drPositionCartesian, interpolatedTrackLLA } from './deadreckoning.js';

describe('dead reckoning position extrapolation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('keeps world-frame velocity in ECEF axes', () => {
    vi.spyOn(performance, 'now').mockReturnValue(5000);

    const tracked = {
      isStaticEntity: false,
      updateTime: 4,
      localArrivalMs: 4000,
      ecefX: 10,
      ecefY: 20,
      ecefZ: 30,
      vx: 100,
      vy: 0,
      vz: 0,
      ax: 0,
      ay: 0,
      az: 0,
      drmPosition: 'DRM_FPW',
      drmFrame: 'world',
      drmOrientation: false,
      psiRad: Math.PI / 2,
      thetaRad: 0,
      phiRad: 0,
    };

    const cart = drPositionCartesian(tracked);
    expect(cart.x).toBeCloseTo(110, 6);
    expect(cart.y).toBeCloseTo(20, 6);
    expect(cart.z).toBeCloseTo(30, 6);
  });

  it('falls back to static rendering for unsupported body-frame DRM (DRM 6-9)', () => {
    vi.spyOn(performance, 'now').mockReturnValue(5000);

    const tracked = {
      isStaticEntity: false,
      updateTime: 4,
      localArrivalMs: 4000,
      ecefX: 10,
      ecefY: 20,
      ecefZ: 30,
      vx: 100,
      vy: 0,
      vz: 0,
      ax: 10,
      ay: 0,
      az: 0,
      drmPosition: 'DRM_FVB',
      drmFrame: 'body',
      drmOrientation: false,
      psiRad: Math.PI / 2,
      thetaRad: 0,
      phiRad: 0,
    };

    const cart = drPositionCartesian(tracked);
    // Velocity and acceleration should be ignored; position stays exactly where it was.
    expect(cart.x).toBeCloseTo(10, 6);
    expect(cart.y).toBeCloseTo(20, 6);
    expect(cart.z).toBeCloseTo(30, 6);
  });

  it('applies standard kinematic projection including acceleration', () => {
    vi.spyOn(performance, 'now').mockReturnValue(6000); // 1.0s elapsed

    const tracked = {
      isStaticEntity: false,
      updateTime: 5, 
      localArrivalMs: 5000,
      ecefX: 100,
      ecefY: 0,
      ecefZ: 0,
      vx: 10, 
      vy: 0,
      vz: 0,
      ax: 2, // 0.5 * 2 * 1^2 = 1.0
      ay: 4, // 0.5 * 4 * 1^2 = 2.0
      az: 0,
      drmPosition: 'DRM_RVW',
      drmFrame: 'world',
    };

    const cart = drPositionCartesian(tracked);
    
    // x = 100 + (10 * 1.0) + (0.5 * 2 * 1.0) = 111
    // y = 0 + (0 * 1.0) + (0.5 * 4 * 1.0) = 2.0
    // z = 0

    expect(cart.x).toBeCloseTo(111, 3);
    expect(cart.y).toBeCloseTo(2.0, 3);
    expect(cart.z).toBeCloseTo(0, 3);
  });

  it('ignores acceleration for fixed velocity models (FVW)', () => {
    vi.spyOn(performance, 'now').mockReturnValue(6000); // 1.0s elapsed

    const tracked = {
      isStaticEntity: false,
      updateTime: 5, 
      localArrivalMs: 5000,
      ecefX: 100,
      ecefY: 0,
      ecefZ: 0,
      vx: 10, 
      vy: 0,
      vz: 0,
      ax: 2, 
      ay: 4, 
      az: 0,
      drmPosition: 'DRM_FVW',
      drmFrame: 'world',
    };

    const cart = drPositionCartesian(tracked);
    
    // x = 100 + (10 * 1.0) = 110
    // y = 0
    // z = 0

    expect(cart.x).toBeCloseTo(110, 3);
    expect(cart.y).toBeCloseTo(0, 3);
    expect(cart.z).toBeCloseTo(0, 3);
  });

  it('smoothly blends visual position to DR position over fixed window', () => {
    vi.spyOn(performance, 'now').mockReturnValue(5050); // 50ms elapsed (0.05s)
    
    // Elapsed is 0.05. convergeSecs is 0.150.
    // t = 0.05 / 0.15 = 0.333333.
    // s = t^2 * (3 - 2*t) = 0.111111 * (3 - 0.666666) = 0.111111 * 2.333333 = 0.259259

    const tracked = {
      isStaticEntity: false,
      updateTime: 5, 
      localArrivalMs: 5000,
      ecefX: 100,
      ecefY: 0,
      ecefZ: 0,
      vx: 10, 
      vy: 0,
      vz: 0,
      ax: 0,
      ay: 0,
      az: 0,
      drmPosition: 'DRM_FVW',
      drmFrame: 'world',
      convergeX: 80, // visual position was behind by 20m
      convergeY: 10,
      convergeZ: 0,
    };

    const cart = drPositionCartesian(tracked);
    
    // x = 100 + (10 * 0.05) = 100.5
    // ex = convergeX - ecefX = 80 - 100 = -20
    // blended x = 100.5 + (-20) * (1 - s) = 100.5 - 20 * 0.74074 = 100.5 - 14.8148 = 85.6852
    
    // y = 0
    // ey = convergeY - ecefY = 10 - 0 = 10
    // blended y = 0 + 10 * (1 - s) = 10 * 0.74074 = 7.4074

    expect(cart.x).toBeCloseTo(85.6852, 3);
    expect(cart.y).toBeCloseTo(7.4074, 3);
    expect(cart.z).toBeCloseTo(0, 3);
  });

  it('populates and returns the provided scratch result object', () => {
    vi.spyOn(performance, 'now').mockReturnValue(5000);

    const tracked = {
      isStaticEntity: false,
      updateTime: 4,
      localArrivalMs: 4000,
      ecefX: 10,
      ecefY: 20,
      ecefZ: 30,
      vx: 100,
      vy: 0,
      vz: 0,
      ax: 0,
      ay: 0,
      az: 0,
      drmPosition: 'DRM_FPW',
      drmFrame: 'world',
    };

    const scratch = { x: 0, y: 0, z: 0 };
    const returned = drPositionCartesian(tracked, scratch);

    expect(returned).toBe(scratch); // Must return the exact same object reference
    expect(scratch.x).toBeCloseTo(110, 6);
    expect(scratch.y).toBeCloseTo(20, 6);
    expect(scratch.z).toBeCloseTo(30, 6);

    // Edge case: null tracked object with scratch
    const scratch2 = { x: 99, y: 99, z: 99 };
    const returned2 = drPositionCartesian(null, scratch2);
    expect(returned2).toBe(scratch2);
    expect(scratch2.x).toBe(0);
    expect(scratch2.y).toBe(0);
    expect(scratch2.z).toBe(0);

    // Edge case: static entity with scratch
    const staticTracked = {
      isStaticEntity: true,
      staticCartesian: { x: 1, y: 2, z: 3 }
    };
    const scratch3 = { x: 0, y: 0, z: 0 };
    const returned3 = drPositionCartesian(staticTracked, scratch3);
    expect(returned3).toBe(scratch3);
    expect(scratch3.x).toBe(1);
    expect(scratch3.y).toBe(2);
    expect(scratch3.z).toBe(3);
  });
});

describe('interpolatedTrackLLA', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('returns default orientation for null/undefined track', () => {
    const res = interpolatedTrackLLA(null);
    expect(res).toEqual({ lon: 0, lat: 0, alt: 0, psi: 0, theta: 0, phi: 0 });
  });

  it('returns static entity properties directly', () => {
    const tracked = {
      isStaticEntity: true,
      lon: 10,
      lat: 20,
      renderAlt: 30,
      alt: 100,
      psiRad: 1,
      thetaRad: 2,
      phiRad: 3,
    };
    const res = interpolatedTrackLLA(tracked);
    expect(res).toEqual({
      lon: 10,
      lat: 20,
      alt: 30, // uses renderAlt
      psi: 1,
      theta: 2,
      phi: 3,
    });
  });

  it('calculates time progression for non-static entities', () => {
    vi.spyOn(performance, 'now').mockReturnValue(6000); // 1s elapsed
    const tracked = {
      isStaticEntity: false,
      localArrivalMs: 5000,
      lon: 10,
      lat: 20,
      alt: 30,
      psiRad: 0.1,
      thetaRad: 0.2,
      phiRad: 0.3,
      drRps: 0.01, // psi change per sec
      dqRps: 0.02, // theta change per sec
      dpRps: 0.03, // phi change per sec
      drmOrientation: true,
      // Provide valid ECEF for a coordinate (lon:0, lat:0, alt:0) roughly
      ecefX: 6378137,
      ecefY: 0,
      ecefZ: 0,
      vx: 0, vy: 0, vz: 0,
      ax: 0, ay: 0, az: 0,
      drmPosition: 'DRM_FVW',
      drmFrame: 'world',
    };
    const res = interpolatedTrackLLA(tracked);
    expect(res.psi).toBeCloseTo(0.11);
    expect(res.theta).toBeCloseTo(0.22);
    expect(res.phi).toBeCloseTo(0.33);
    expect(res.lon).toBeCloseTo(0, 1);
    expect(res.lat).toBeCloseTo(0, 1);
    expect(res.alt).toBeCloseTo(0, 0);
  });

  it('handles Cesium.Cartographic.fromCartesian failure gracefully', () => {
    vi.spyOn(performance, 'now').mockReturnValue(6000);

    const tracked = {
      isStaticEntity: false,
      localArrivalMs: 5000,
      lon: 15,
      lat: 25,
      alt: 35,
      psiRad: 0,
      thetaRad: 0,
      phiRad: 0,
      drmOrientation: false,
      ecefX: 0, ecefY: 0, ecefZ: 0,
    };

    const res = interpolatedTrackLLA(tracked);
    expect(res.lon).toBe(15);
    expect(res.lat).toBe(25);
    expect(res.alt).toBe(35);
  });
});

