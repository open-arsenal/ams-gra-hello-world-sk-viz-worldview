// ── ECEF ↔ Geodetic conversion and speed utilities ───────────────────────────

import * as Cesium from 'cesium';

/**
 * Converts ECEF cartesian coordinates to geodetic latitude/longitude/altitude.
 * Returns `null` when Cesium cannot derive a cartographic position.
 */
export function ecefToGeodetic(x, y, z) {
    const cart = new Cesium.Cartesian3(x, y, z);
    const carto = Cesium.Cartographic.fromCartesian(cart);
    if (!carto) return null;
    return {
        lat: Cesium.Math.toDegrees(carto.latitude),
        lon: Cesium.Math.toDegrees(carto.longitude),
        alt: carto.height,
    };
}

export function ecefSpeedKts(vx, vy, vz) {
    return Math.sqrt(vx * vx + vy * vy + vz * vz) * 1.943844;
}



export function bodyLosDirectionEcef(azimuth, elevation, tracked, result = new Cesium.Cartesian3()) {
    // BODY LOS uses DIS aircraft body axes: +X forward, +Y right, +Z down.
    // Positive elevation is up, so it is negative body Z before body-to-world rotation.
    const bx = Math.cos(elevation) * Math.cos(azimuth);
    const by = Math.cos(elevation) * Math.sin(azimuth);
    const bz = -Math.sin(elevation);

    const psi = tracked.psiRad ?? 0.0;
    const theta = tracked.thetaRad ?? 0.0;
    const phi = tracked.phiRad ?? 0.0;
    const cPsi = Math.cos(psi), sPsi = Math.sin(psi);
    const cTheta = Math.cos(theta), sTheta = Math.sin(theta);
    const cPhi = Math.cos(phi), sPhi = Math.sin(phi);

    result.x = cPsi * cTheta * bx + (cPsi * sTheta * sPhi - sPsi * cPhi) * by + (cPsi * sTheta * cPhi + sPsi * sPhi) * bz;
    result.y = sPsi * cTheta * bx + (sPsi * sTheta * sPhi + cPsi * cPhi) * by + (sPsi * sTheta * cPhi - cPsi * sPhi) * bz;
    result.z = -sTheta * bx + cTheta * sPhi * by + cTheta * cPhi * bz;
    return Cesium.Cartesian3.normalize(result, result);
}

const scratchDirEnu = new Cesium.Cartesian3();

export function enuLosDirectionEcef(azimuth, elevation, enuTransform, result = new Cesium.Cartesian3()) {
    scratchDirEnu.x = Math.sin(azimuth) * Math.cos(elevation);
    scratchDirEnu.y = Math.cos(azimuth) * Math.cos(elevation);
    scratchDirEnu.z = Math.sin(elevation);
    Cesium.Matrix4.multiplyByPointAsVector(enuTransform, scratchDirEnu, result);
    return Cesium.Cartesian3.normalize(result, result);
}
