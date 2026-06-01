// ── Dead reckoning extrapolation ─────────────────────────────────────────────
//
// Pure ECEF DR uses:
//   P(t) = P₀ + V₀·Δt + ½·A₀·Δt²
//
// Body-frame DR variants first rotate body velocity/acceleration vectors into
// ECEF using the entity's current orientation before applying the same motion
// integration.

import * as Cesium from 'cesium';

/**
 * Extrapolates DIS Euler orientation from body-axis angular rates.
 */
export function extrapolateOrientation(tracked, dt) {
    const psi = (tracked.psiRad || 0.0) + (tracked.drRps || 0.0) * dt;
    const theta = (tracked.thetaRad || 0.0) + (tracked.dqRps || 0.0) * dt;
    const phi = (tracked.phiRad || 0.0) + (tracked.dpRps || 0.0) * dt;
    return { psi, theta, phi };
}

/**
 * Computes current DR position in ECEF Cartesian coordinates, smoothly blending
 * from the previous visual position to eliminate DR jitter while preventing
 * backwards-flying artifacts from delayed packets.
 */
export function drPositionCartesian(tracked, result, overrideDt) {
    if (!tracked) {
        if (result) {
            result.x = 0; result.y = 0; result.z = 0;
            return result;
        }
        return new Cesium.Cartesian3(0, 0, 0);
    }

    if (tracked.isStaticEntity) {
        if (tracked.staticCartesian) {
            if (result) {
                return Cesium.Cartesian3.clone(tracked.staticCartesian, result);
            }
            return Cesium.Cartesian3.clone(tracked.staticCartesian);
        }
        return Cesium.Cartesian3.fromDegrees(
            tracked.lon,
            tracked.lat,
            tracked.renderAlt ?? 0.0,
            Cesium.Ellipsoid.WGS84,
            result
        );
    }

    let elapsed;
    if (overrideDt !== undefined) {
        elapsed = overrideDt;
    } else {
        elapsed = tracked.localArrivalMs 
            ? Math.max(0.0, ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tracked.localArrivalMs) / 1000.0) 
            : 0.0;
    }
    const dt = Math.min(elapsed, 10.0);

    let vx = tracked.vx || 0.0;
    let vy = tracked.vy || 0.0;
    let vz = tracked.vz || 0.0;
    
    let ax = tracked.ax || 0.0;
    let ay = tracked.ay || 0.0;
    let az = tracked.az || 0.0;

    if (tracked.drmFrame === 'body') {
        // Body-frame dead reckoning (DRM 6-9) requires evaluating the full R1/R2 matrix
        // exponentials described in IEEE 1278.1 E.7.3.2.
        // It is currently unsupported by Worldview. If a body-frame DRM is received,
        // we fall back to zero velocity/acceleration (static rendering) rather than
        // projecting incorrect trajectories that spiral.
        vx = 0.0; vy = 0.0; vz = 0.0;
        ax = 0.0; ay = 0.0; az = 0.0;
    }

    let x = tracked.ecefX + vx * dt;
    let y = tracked.ecefY + vy * dt;
    let z = tracked.ecefZ + vz * dt;

    if (tracked.drmPosition === 'DRM_RVW' || tracked.drmPosition === 'DRM_RVB') {
        x += 0.5 * ax * dt * dt;
        y += 0.5 * ay * dt * dt;
        z += 0.5 * az * dt * dt;
    }

    let finalX = x, finalY = y, finalZ = z;
    let ex = 0, ey = 0, ez = 0;
    let convergeSecs = 0;
    let s = 1.0;

    if (tracked.convergeX !== undefined) {
        // Calculate the static position error at t=0 (Visual Position - New True Position)
        ex = tracked.convergeX - tracked.ecefX;
        ey = tracked.convergeY - tracked.ecefY;
        ez = tracked.convergeZ - tracked.ecefZ;

        // Apply a fast, fixed smoothing window to absorb minor network/physics jitter
        convergeSecs = 0.150;

        if (elapsed < convergeSecs) {
            const t = elapsed / convergeSecs;
            s = t * t * (3 - 2 * t);

            finalX = x + ex * (1 - s);
            finalY = y + ey * (1 - s);
            finalZ = z + ez * (1 - s);
        }
    }

    if (result) {
        result.x = finalX;
        result.y = finalY;
        result.z = finalZ;
        return result;
    }
    return new Cesium.Cartesian3(finalX, finalY, finalZ);
}

const scratchCartesian = new Cesium.Cartesian3();
const scratchCartographic = new Cesium.Cartographic();

/**
 * Computes geodetic position plus extrapolated orientation for HUD/camera use.
 */
export function interpolatedTrackLLA(tracked) {
    if (!tracked) return { lon: 0, lat: 0, alt: 0, psi: 0, theta: 0, phi: 0 };

    const basePsi = tracked.psiRad || 0.0;
    const baseTheta = tracked.thetaRad || 0.0;
    const basePhi = tracked.phiRad || 0.0;

    if (tracked.isStaticEntity) {
        return {
            lon: tracked.lon,
            lat: tracked.lat,
            alt: tracked.renderAlt ?? tracked.alt,
            psi: basePsi,
            theta: baseTheta,
            phi: basePhi,
        };
    }

    const elapsed = tracked.localArrivalMs 
        ? Math.max(0.0, ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tracked.localArrivalMs) / 1000.0) 
        : 0.0;
    const dt = Math.min(elapsed, 10.0);

    const orient = tracked.drmOrientation
        ? extrapolateOrientation(tracked, dt)
        : { psi: basePsi, theta: baseTheta, phi: basePhi };

    const cart = drPositionCartesian(tracked, scratchCartesian);
    const carto = Cesium.Cartographic.fromCartesian(cart, Cesium.Ellipsoid.WGS84, scratchCartographic);
    if (!carto) {
        return { lon: tracked.lon, lat: tracked.lat, alt: tracked.alt, ...orient };
    }
    return {
        lon: Cesium.Math.toDegrees(carto.longitude),
        lat: Cesium.Math.toDegrees(carto.latitude),
        alt: carto.height,
        ...orient,
    };
}
