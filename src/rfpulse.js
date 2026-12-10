// ── RF pulse animation for ground transmitters ──────────────────────────────

import * as Cesium from 'cesium';

const RF_PULSE_INTERVAL_S = 1.0;
const RF_PULSE_LIFETIME_S = 3.0;
const RF_PULSE_MAX_RADIUS_M = 5000;

/** Update pulse outline alpha without creating new Color objects. */
function setPulseOutlineColorAlpha(pulse, alpha) {
    const color = pulse?.color;
    if (!color) return;
    color.alpha = alpha;
    // Cesium copies the Color into the property; mutating the source alone is invisible.
    pulse.entity.ellipse.outlineColor.setValue(color);
}

function createRfPulse(tracked, viewer) {
    const renderAlt = tracked.renderAlt ?? tracked.alt;
    const position = Cesium.Cartesian3.fromDegrees(tracked.lon, tracked.lat, renderAlt);
    const color = new Cesium.Color(1.0, 1.0, 1.0, 0.8);

    const pulse = {
        birthTime: performance.now() / 1000.0,
        color,
        entity: viewer.entities.add({
            id: tracked.entity.id + '-rfpulse-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
            position: position,
            ellipse: {
                semiMajorAxis: 1.0,
                semiMinorAxis: 1.0,
                fill: false,
                outline: true,
                outlineColor: new Cesium.ConstantProperty(color),
                outlineWidth: 3,
                height: renderAlt,
                numberOfVerticalLines: 0,
            },
            show: tracked.entity.show,
        }),
    };
    return pulse;
}

export function tickRfPulses(viewer, trackedEntities) {
    const now = performance.now() / 1000.0;

    for (const tracked of Object.values(trackedEntities)) {
        if (!tracked.rfPulses) continue;

        if (tracked.rfEmitting && tracked.entity.show) {
            const lastSpawn = tracked.rfLastSpawnTime || 0;
            if (now - lastSpawn >= RF_PULSE_INTERVAL_S) {
                tracked.rfPulses.push(createRfPulse(tracked, viewer));
                tracked.rfLastSpawnTime = now;
            }
        }

        const alive = [];
        for (const pulse of tracked.rfPulses) {
            const age = now - pulse.birthTime;
            if (age > RF_PULSE_LIFETIME_S) {
                viewer.entities.remove(pulse.entity);
                continue;
            }
            const t = age / RF_PULSE_LIFETIME_S;
            const radius = Math.max(RF_PULSE_MAX_RADIUS_M * t, 1.0);
            const alpha = 0.8 * (1.0 - t * t);

            pulse.entity.ellipse.semiMajorAxis = radius;
            pulse.entity.ellipse.semiMinorAxis = radius;
            setPulseOutlineColorAlpha(pulse, alpha);
            pulse.entity.show = tracked.entity.show;
            alive.push(pulse);
        }
        tracked.rfPulses = alive;
    }
}

export function removeRfPulses(tracked, viewer) {
    if (!tracked.rfPulses) return;
    for (const pulse of tracked.rfPulses) {
        viewer.entities.remove(pulse.entity);
    }
    tracked.rfPulses = [];
}

export function applyRfPulseVisibility(tracked) {
    if (!tracked.rfPulses) return;
    for (const pulse of tracked.rfPulses) {
        pulse.entity.show = tracked.entity.show;
    }
}
