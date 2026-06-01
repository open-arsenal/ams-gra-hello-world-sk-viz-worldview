import * as Cesium from 'cesium';

import * as coord from './coord.js';
import { toNumberOrNull } from './dis.js';

/** Check if a CZML packet has a valid string ID. */
export function hasValidCzmlId(packet) {
    if (!packet) return false;
    return !!packet.id && typeof packet.id === 'string';
}

/** Check if a CZML packet is sourced from perceived UCI data. */
export function isUciSource(packet) {
    return packet?.properties?.source === 'uci';
}

/** Extract an embedded UCI payload from a perceived UCI CZML packet. */
export function extractEmbeddedUciPayload(packet) {
    if (!isUciSource(packet)) return null;

    const messageType = packet.properties?.message_type;
    const message = packet.properties?.uci?.[messageType];

    if (typeof messageType !== 'string' || !message) return null;

    return { messageType, message };
}

/** Parse body-axis angular rates from supported packet keys. */
export function parseAngularRates(properties) {
    return {
        dpRps: toNumberOrNull(properties?.dp) ?? toNumberOrNull(properties?.dp_rps) ?? 0.0,
        dqRps: toNumberOrNull(properties?.dq) ?? toNumberOrNull(properties?.dq_rps) ?? 0.0,
        drRps: toNumberOrNull(properties?.dr) ?? toNumberOrNull(properties?.dr_rate) ?? toNumberOrNull(properties?.dr_rps) ?? 0.0,
    };
}

/** Parse ECEF or cartographic packet position into a normalized shape. */
export function parsePacketPosition(packet) {
    const position = packet?.position;
    if (!position) return null;

    if (Object.prototype.hasOwnProperty.call(position, 'cartesian') && Object.prototype.hasOwnProperty.call(position, 'cartographicDegrees')) {
        return null;
    }

    if (Object.prototype.hasOwnProperty.call(position, 'cartesian')) {
        const cartesian = position.cartesian;
        if (!Array.isArray(cartesian) || cartesian.length < 3) return null;

        const ecefX = toNumberOrNull(cartesian[0]);
        const ecefY = toNumberOrNull(cartesian[1]);
        const ecefZ = toNumberOrNull(cartesian[2]);
        if (ecefX === null || ecefY === null || ecefZ === null) return null;

        const geo = coord.ecefToGeodetic(ecefX, ecefY, ecefZ);
        if (!geo) return null;

        return {
            lon: geo.lon,
            lat: geo.lat,
            alt: geo.alt,
            ecefX,
            ecefY,
            ecefZ,
        };
    }

    const coords = position.cartographicDegrees;
    if (!Array.isArray(coords) || coords.length < 3) return null;

    const lon = toNumberOrNull(coords[0]);
    const lat = toNumberOrNull(coords[1]);
    const alt = toNumberOrNull(coords[2]);
    if (lon === null || lat === null || alt === null) return null;
    if (lat < -90 || lat > 90) return null;
    if (lon < -180 || lon > 180) return null;

    const cart = Cesium.Cartesian3.fromDegrees(lon, lat, alt);
    return {
        lon,
        lat,
        alt,
        ecefX: cart.x,
        ecefY: cart.y,
        ecefZ: cart.z,
    };
}
