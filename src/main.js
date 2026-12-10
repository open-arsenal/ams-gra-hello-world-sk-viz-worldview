import * as Cesium from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';
import MVTImageryProvider from './mvt-imagery-provider.js';

import { ecefSpeedKts, bodyLosDirectionEcef, enuLosDirectionEcef } from './coord.js';
import {
    forceIdToColor, drmIntToModel, parseDeadReckoningModel, isStaticEntity,
    parseEntityName, toNumberOrNull, parseEntityTypeLabel, parseTypeDebug,
    countryCodeToAcronym, countryCodeToBracket, domeRadiusForEntityKind,
    parseAirAppearance,
} from './dis.js';
import { interpolatedTrackLLA, drPositionCartesian } from './deadreckoning.js';
import { hasValidCzmlId, isUciSource, parseAngularRates, parsePacketPosition, extractEmbeddedUciPayload } from './packet.js';
import { tickRfPulses, removeRfPulses, applyRfPulseVisibility } from './rfpulse.js';
import { createReportLogRenderer } from './report-log.js';
import {
    altFeetValue, knotsValue, tacticalLabelText,
    formatSecondsAgo, formatDistanceNm, entityIdFromCzml,
} from './formatting.js';
import {
    isDomeEligible,
    isFeedTelemetryStale,
    isTrackStale,
    isTrackReapable,
    resolveFeedConnectionState,
    trackStatusLabel,
} from './lifecycle.js';
import { resolveAppConfig } from './config.js';
import { startOptionalMap } from './map.js';
import {
    SOCKET_RECONNECT_DELAY_MS,
    canConnectSocket,
    scheduleSingleReconnect,
    clearReconnectTimer,
} from './websocket.js';
import {
    MAX_ACTIVE_BEARING_RAYS,
    MAX_UCI_ALERT_POPUPS,
    UCI_ALERT_POPUP_TTL_MS,
    applyUciEwLogMessage,
    applyUciHealthMessage,
    applyUciIrLogMessage,
    classifyGraupelPayload,
    createIrBearingRayLimiter,
    createOfflineUciHealthState,
    expireStaleUciHealthState,
    GRAUPEL_MESSAGE_KINDS,
    isFreshObservationReport,
    parseOperatorNotificationAlert,
    parseNavigationReportWaypoint,
    UCI_HEALTH_LEVELS,
    extractUciId,
} from './uci.js';
import { 
    createFrameDeltaTracker, 
    consumeFrameDelta, 
    smoothingAlpha
} from './timing.js';

// Scratch objects for camera tracking to avoid garbage collection pressure
const scratchTargetPos = new Cesium.Cartesian3();
const scratchDelta = new Cesium.Cartesian3();
const scratchShift = new Cesium.Cartesian3();
const scratchNewPos = new Cesium.Cartesian3();
const scratchUp = new Cesium.Cartesian3();
const scratchFwd = new Cesium.Cartesian3();
const scratchEye = new Cesium.Cartesian3();
const scratchTarget = new Cesium.Cartesian3();
const scratchLookTarget = new Cesium.Cartesian3();
const scratchLookTargetHorizon = new Cesium.Cartesian3();
const scratchDesiredDirection = new Cesium.Cartesian3();
const scratchCameraCenter = new Cesium.Cartesian2();
const scratchCanvasPos = new Cesium.Cartesian2();
const IR_BEARING_RAY_LENGTH_METERS = 150_000;
const IR_BEARING_RAY_MIN_INTERVAL_MS = 1000;
const IR_BEARING_RAY_MIN_ANGLE_RAD = Cesium.Math.toRadians(0.25);
const irBearingRayLimiter = createIrBearingRayLimiter({
    minIntervalMs: IR_BEARING_RAY_MIN_INTERVAL_MS,
    minAngleRad: IR_BEARING_RAY_MIN_ANGLE_RAD,
});
const bearingRayPool = [];
const activeBearingRays = [];
const scratchRayDrPos = new Cesium.Cartesian3();
const scratchRayEnuTransform = new Cesium.Matrix4();
const scratchRayDirEcef = new Cesium.Cartesian3();
const scratchRayOffset = new Cesium.Cartesian3();
const scratchRayEndPoint = new Cesium.Cartesian3();
let ewLogRenderScheduled = false;
let irLogRenderScheduled = false;

// Initialize the Cesium Viewer
const viewer = new Cesium.Viewer('cesiumContainer', {
    baseLayerPicker: false,
    geocoder: false,
    homeButton: false,
    sceneModePicker: false,
    fullscreenButton: false,
    animation: false,
    timeline: false,
    infoBox: false,
    selectionIndicator: false,
    navigationHelpButton: false,
    // Provide a basic offline provider from the start so Cesium doesn't attempt to load Bing Maps or Ion
    baseLayer: new Cesium.ImageryLayer(new Cesium.GridImageryProvider({
        color: Cesium.Color.fromCssColorString('#1f3a5e'),
        glowColor: Cesium.Color.fromCssColorString('#3b6ea5'),
        backgroundColor: Cesium.Color.fromCssColorString('#02060c'),
        cellAlpha: 0.1,
        lineThickness: 1.5
    })),
    terrainProvider: new Cesium.EllipsoidTerrainProvider()
});

viewer.clock.onTick.addEventListener(() => {
    lastRenderTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
});

// Balance visual fidelity and performance.
// Cap render scale at 1.0 so high-DPI displays don't multiply fragment cost.
viewer.useBrowserRecommendedResolution = false;
viewer.resolutionScale = Math.min(window.devicePixelRatio || 1.0, 1.0);

// Reduce render loop pressure for lower GPU/CPU usage.
viewer.targetFrameRate = 30;

// Keep a moderate tile cache size to reduce memory churn.
viewer.scene.globe.tileCacheSize = 1000;

// Clear default Ion access token warning
Cesium.Ion.defaultAccessToken = '';

// Keep the initial grid imagery as a stable fallback layer.

// Runtime-configurable operational defaults.
const appConfig = resolveAppConfig();
console.log('[worldview] Derived UCI mappings:', appConfig.derivedUciMappings);

if (appConfig.derivedUciMappings.missionId) {
    console.log(`[worldview] UCI filtering enabled for MissionID: ${appConfig.derivedUciMappings.missionId}`);
} else {
    console.log('[worldview] UCI MissionID filtering is disabled.');
}

const OWNSHIP_ENTITY_ID = appConfig.ownshipDisEntityId;
const SIM_CENTER_LON = appConfig.simCenterLon;
const SIM_CENTER_LAT = appConfig.simCenterLat;

// Ownship identity is configurable by DIS entity ID while keeping existing
// CZML-ID suffix parsing semantics.
function isOwnshipCzmlId(czmlId) {
    return entityIdFromCzml(czmlId) === OWNSHIP_ENTITY_ID;
}

// Optional map work never gates camera/entity setup or the live WebSocket.
const optionalMap = startOptionalMap(viewer, appConfig, {
    createProvider: (style, options) => MVTImageryProvider.fromUrl(style, options),
    status: document.getElementById('map-status'),
    attribution: document.getElementById('map-attribution'),
});
window.addEventListener('beforeunload', optionalMap.destroy, { once: true });

// ── Connection status badge ──────────────────────────────────────────────────
// Displayed states: CONNECTED / DISCONNECTED / STALE
function updateStatus(state) {
    simUiState.wsState = state;
    const el = document.getElementById('ws-status');
    if (!el) return;

    if (state === 'Live') {
        el.textContent = 'CONNECTED';
        el.className = 'ws-status-connected';
    } else if (state === 'Stale') {
        el.textContent = 'STALE';
        el.className = 'ws-status-disconnected';
    } else {
        el.textContent = 'DISCONNECTED';
        el.className = 'ws-status-disconnected';
    }
}



// ── Dead-reckoned entity manager ─────────────────────────────────────────────
// Receives CZML packets from Graupel via WebSocket.  Each entity's position is
// extrapolated every frame using the ECEF velocity from the DIS PDU, giving
// smooth motion at 60 fps even with 2 Hz DIS updates.

// ── Entity display config ────────────────────────────────────────────────────
const TRAIL_MAX_POINTS = 500;
const TRAIL_WIDTH = 2;

// ── Smooth entity interpolation with trails and labels ───────────────────────
const trackedEntities = {};
const layerVisibility = {
    simulation: true,
    perceived: true,
};
const categoryVisibility = {
    ownship: true,
    moving: true,
    fixed: true,
};
const simUiState = {
    packetCount: 0,
    lastPacketAt: null,
    connectedAt: null,
};
let uciUiState = createOfflineUciHealthState();
let uciEwLogEntries = [];
let uciIrLogEntries = [];

const STALE_POINT_COLOR = Cesium.Color.fromCssColorString('#707070').withAlpha(0.9);
const STALE_OUTLINE_COLOR = Cesium.Color.fromCssColorString('#595959').withAlpha(0.8);
const STALE_LABEL_COLOR = Cesium.Color.fromCssColorString('#8f8f8f');
const STALE_TRAIL_COLOR = Cesium.Color.fromCssColorString('#707070').withAlpha(0.35);
const DOME_COLOR = Cesium.Color.fromCssColorString('#a855f7').withAlpha(0.08);
const DOME_OUTLINE_COLOR = Cesium.Color.fromCssColorString('#a855f7').withAlpha(0.3);
const STALE_DOME_COLOR = Cesium.Color.fromCssColorString('#7a7a7a').withAlpha(0.08);
const STALE_DOME_OUTLINE_COLOR = Cesium.Color.fromCssColorString('#7a7a7a').withAlpha(0.25);

function nowSeconds() {
    return typeof performance !== 'undefined' ? performance.now() / 1000.0 : Date.now() / 1000.0;
}

function staleStatusForTrack(tracked) {
    const arrivalSeconds = tracked?.localArrivalMs != null ? tracked.localArrivalMs / 1000.0 : undefined;
    return trackStatusLabel(arrivalSeconds, nowSeconds(), appConfig.entityStaleSeconds);
}

function trackIsStale(tracked) {
    const arrivalSeconds = tracked?.localArrivalMs != null ? tracked.localArrivalMs / 1000.0 : undefined;
    return isTrackStale(arrivalSeconds, nowSeconds(), appConfig.entityStaleSeconds);
}

function hideHoverCard() {
    const hoverCard = document.getElementById('map-hover-card');
    if (hoverCard) {
        hoverCard.style.display = 'none';
    }
}

// Entities hidden by user clicking in the sidebar.
const hiddenEntityIds = new Set();

function toggleEntityVisibility(czmlId) {
    const tracked = trackedEntities[czmlId];
    if (!tracked) return;
    if (hiddenEntityIds.has(czmlId)) {
        hiddenEntityIds.delete(czmlId);
    } else {
        hiddenEntityIds.add(czmlId);
        // Dismiss tooltip if it's pinned on the entity being hidden.
        if (pinnedTrackedId === czmlId) {
            pinnedTrackedId = null;
            hideHoverCard();
        }
    }
    applySimulationVisibilityToTrack(tracked);
    updateSimulationPanel();
}


function entityCategory(tracked) {
    const czmlId = tracked.entity.id;
    if (isOwnshipCzmlId(czmlId)) return 'ownship';
    if (tracked.isStaticEntity) return 'fixed';
    return 'moving';
}

function applySimulationVisibilityToTrack(tracked) {
    const czmlId = tracked.entity.id;
    const category = entityCategory(tracked);
    const visible = layerVisibility.simulation
        && categoryVisibility[category]
        && !hiddenEntityIds.has(czmlId);
        
    if (tracked.isCurrentlyVisible === visible) return;
    tracked.isCurrentlyVisible = visible;
        
    tracked.entity.show = visible;
    if (tracked.trailEntity) tracked.trailEntity.show = visible;
    if (tracked.domeEntity) tracked.domeEntity.show = visible;
    applyRfPulseVisibility(tracked);
}

function applySimulationVisibilityToAll() {
    Object.values(trackedEntities).forEach(applySimulationVisibilityToTrack);
    for (const entity of activeWaypoints.values()) {
        entity.show = layerVisibility.simulation;
    }
}

function applyTrackStaleStyling(tracked) {
    const stale = trackIsStale(tracked);
    
    if (tracked.isCurrentlyStale === stale) return;
    tracked.isCurrentlyStale = stale;

    if (tracked.entity?.point) {
        tracked.entity.point.color = stale
            ? STALE_POINT_COLOR
            : tracked.basePointColor;
        tracked.entity.point.outlineColor = stale
            ? STALE_OUTLINE_COLOR
            : tracked.baseOutlineColor;
    }

    if (tracked.entity?.label) {
        tracked.entity.label.fillColor = stale
            ? STALE_LABEL_COLOR
            : Cesium.Color.WHITE;
    }

    if (tracked.trailEntity?.polyline) {
        tracked.trailEntity.polyline.material = stale
            ? STALE_TRAIL_COLOR
            : tracked.baseTrailColor;
    }

    if (tracked.domeEntity?.ellipsoid) {
        tracked.domeEntity.ellipsoid.material = new Cesium.ColorMaterialProperty(stale
            ? STALE_DOME_COLOR
            : DOME_COLOR);
        tracked.domeEntity.ellipsoid.outlineColor = new Cesium.ConstantProperty(stale
            ? STALE_DOME_OUTLINE_COLOR
            : DOME_OUTLINE_COLOR);
    }
}

function refreshTrackPresentation() {
    let entitiesChanged = false;
    const now = nowSeconds();

    Object.values(trackedEntities).forEach((tracked) => {
        const arrivalSeconds = tracked.localArrivalMs != null ? tracked.localArrivalMs / 1000.0 : undefined;
        if (isTrackReapable(arrivalSeconds, now, appConfig.entityReapSeconds)) {
            viewer.entities.remove(tracked.entity);
            if (tracked.trailEntity) viewer.entities.remove(tracked.trailEntity);
            if (tracked.domeEntity) viewer.entities.remove(tracked.domeEntity);
            removeRfPulses(tracked, viewer);
            if (pinnedTrackedId === tracked.entity.id) {
                pinnedTrackedId = null;
                hideHoverCard();
            }
            hiddenEntityIds.delete(tracked.entity.id);
            delete trackedEntities[tracked.entity.id];
            entitiesChanged = true;
            return;
        }

        applyTrackStaleStyling(tracked);
        applySimulationVisibilityToTrack(tracked);
    });

    if (entitiesChanged) {
        updateSimulationPanel();
    }
}

function platformStatusClass(healthLevel) {
    return `platform-status-${healthLevel ?? UCI_HEALTH_LEVELS.UNKNOWN}`;
}

function textHealthClass(healthLevel) {
    return `text-health-${healthLevel ?? UCI_HEALTH_LEVELS.UNKNOWN}`;
}

function updatePlatformStatusBadge(health) {
    const badge = document.getElementById('platform-status-badge');
    const value = document.getElementById('platform-status-value');
    if (!badge || !value) return;

    const healthLevel = health?.healthLevel ?? UCI_HEALTH_LEVELS.UNKNOWN;
    const modeNode = getModeBadgeNode(health?.mode);
    value.replaceChildren();
    const stateSpan = document.createElement('span');
    stateSpan.textContent = health?.stateLabel ?? 'Unknown';
    value.appendChild(stateSpan);
    if (modeNode) value.appendChild(modeNode);
    badge.classList.remove(
        platformStatusClass(UCI_HEALTH_LEVELS.GREEN),
        platformStatusClass(UCI_HEALTH_LEVELS.YELLOW),
        platformStatusClass(UCI_HEALTH_LEVELS.RED),
        platformStatusClass(UCI_HEALTH_LEVELS.UNKNOWN),
    );
    badge.classList.add(platformStatusClass(healthLevel));
}

function getModeBadgeNode(mode) {
    if (!mode) return null;
    const lower = mode.toLowerCase().replace(/[^a-z0-9]/g, '');
    const span = document.createElement('span');
    span.className = `mode-badge mode-badge-${lower}`;
    span.textContent = `[${mode}]`;
    return span;
}

function updateDynamicHealthPanel(containerId, itemsMap, emptyMessage) {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (itemsMap.size === 0) {
        container.replaceChildren();
        const emptyState = document.createElement('div');
        emptyState.className = 'uci-empty-state';
        emptyState.textContent = emptyMessage;
        container.appendChild(emptyState);
        return;
    }

    container.replaceChildren();
    const sortedItems = Array.from(itemsMap.values()).sort((a, b) => a.name.localeCompare(b.name));
    
    for (const item of sortedItems) {
        const row = document.createElement('div');
        row.className = 'metric-row';

        const nameSpan = document.createElement('span');
        nameSpan.className = 'metric-name';
        nameSpan.textContent = item.name;

        const valSpan = document.createElement('span');
        valSpan.className = `metric-value ${textHealthClass(item.healthLevel)}`;
        valSpan.textContent = item.stateLabel;

        row.appendChild(nameSpan);
        row.appendChild(valSpan);
        container.appendChild(row);
    }
}

function updateSubsystemHealthPanel() {
    updateDynamicHealthPanel('uci-subsystems-list', uciUiState.subsystems, 'No subsystems reported.');
}

function updateServiceHealthPanel() {
    updateDynamicHealthPanel('uci-services-list', uciUiState.services, 'No services reported.');
}

function renderUciHealthUi() {
    updatePlatformStatusBadge(uciUiState.platform);
    updateSubsystemHealthPanel();
    updateServiceHealthPanel();
}

function resetUciHealthUi() {
    uciUiState = createOfflineUciHealthState();
    renderUciHealthUi();
}

function alertSeverityClass(severityLevel) {
    return `uci-alert-${severityLevel ?? 'unknown'}`;
}

function trimVisibleAlertPopups(container) {
    while (container.children.length > MAX_UCI_ALERT_POPUPS) {
        container.firstElementChild?.remove();
    }
}

function showUciAlertPopup(message) {
    const container = document.getElementById('uci-alert-popups');
    if (!container) return;

    const alert = parseOperatorNotificationAlert(message);
    const popup = document.createElement('div');
    popup.className = `uci-alert-popup ${alertSeverityClass(alert.severityLevel)}`;
    popup.setAttribute('role', 'status');

    const title = document.createElement('div');
    title.className = 'uci-alert-title';
    const modeNode = getModeBadgeNode(alert.mode);
    if (modeNode) title.appendChild(modeNode);
    title.appendChild(document.createTextNode(alert.title));
    popup.appendChild(title);

    const meta = document.createElement('div');
    meta.className = 'uci-alert-meta';
    meta.textContent = `${alert.severityLabel} • ${alert.categoryLabel}`;
    popup.appendChild(meta);

    if (alert.details) {
        const details = document.createElement('div');
        details.className = 'uci-alert-details';
        details.textContent = alert.details;
        popup.appendChild(details);
    }

    container.appendChild(popup);
    trimVisibleAlertPopups(container);

    window.setTimeout(() => {
        popup.classList.add('uci-alert-popup-expiring');
        window.setTimeout(() => popup.remove(), 400);
    }, UCI_ALERT_POPUP_TTL_MS);
}

function createReportLogRow(entry) {
    const row = document.createElement('li');
    row.className = 'uci-ew-log-entry';

    const primary = document.createElement('div');
    primary.className = 'uci-ew-log-primary';
    const modeNode = getModeBadgeNode(entry.mode);
    if (modeNode) primary.appendChild(modeNode);
    primary.appendChild(document.createTextNode(entry.primaryText));

    const details = document.createElement('div');
    details.className = 'uci-ew-log-details';
    details.textContent = entry.detailText;
    row.append(primary, details);
    return row;
}

const renderUciEwLog = createReportLogRenderer(
    document.getElementById('uci-ew-log'), 'No reports received.', createReportLogRow,
);
const renderUciIrLog = createReportLogRenderer(
    document.getElementById('uci-ir-log'), 'No detections received.', createReportLogRow,
);

function scheduleAnimationFrame(callback) {
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(callback);
    } else {
        setTimeout(callback, 16);
    }
}

function scheduleUciEwLogRender() {
    if (ewLogRenderScheduled) return;
    ewLogRenderScheduled = true;
    scheduleAnimationFrame(() => {
        ewLogRenderScheduled = false;
        renderUciEwLog(uciEwLogEntries);
    });
}

function appendUciSignalReportLog(message) {
    const nextEntries = applyUciEwLogMessage(uciEwLogEntries, message);
    if (nextEntries === uciEwLogEntries) return false;
    uciEwLogEntries = nextEntries;
    scheduleUciEwLogRender();
    return true;
}

function scheduleUciIrLogRender() {
    if (irLogRenderScheduled) return;
    irLogRenderScheduled = true;
    scheduleAnimationFrame(() => {
        irLogRenderScheduled = false;
        renderUciIrLog(uciIrLogEntries);
    });
}

function releaseActiveBearingRaySlot(slot) {
    const idx = activeBearingRays.indexOf(slot);
    if (idx !== -1) {
        activeBearingRays.splice(idx, 1);
    }
    if (slot.timerId != null) {
        clearTimeout(slot.timerId);
        slot.timerId = null;
    }
    slot.active = false;
    slot.entity.show = false;
}

function clearAllActiveBearingRays() {
    while (activeBearingRays.length > 0) {
        const oldest = activeBearingRays.shift();
        if (oldest.timerId != null) {
            clearTimeout(oldest.timerId);
            oldest.timerId = null;
        }
        oldest.active = false;
        oldest.entity.show = false;
    }
}

function acquireBearingRaySlot() {
    for (const slot of bearingRayPool) {
        if (!slot.active) {
            return slot;
        }
    }

    if (bearingRayPool.length < MAX_ACTIVE_BEARING_RAYS) {
        const positions = [new Cesium.Cartesian3(), new Cesium.Cartesian3()];
        const positionsProperty = new Cesium.CallbackProperty(() => positions, false);
        const entity = viewer.entities.add({
            polyline: {
                positions: positionsProperty,
                width: 1,
                material: Cesium.Color.LIGHTGRAY.withAlpha(0.35),
                arcType: Cesium.ArcType.NONE,
            },
            show: false,
        });
        const slot = { entity, positions, active: false, timerId: null };
        bearingRayPool.push(slot);
        return slot;
    }

    const oldest = activeBearingRays[0];
    releaseActiveBearingRaySlot(oldest);
    return oldest;
}

function drawBearingRay(entry) {
    if (!layerVisibility.perceived) return;
    if (!entry || entry.measurements.length === 0) return;
    const nowMs = Date.now();
    if (!isFreshObservationReport(entry, nowMs, appConfig.entityStaleSeconds * 1000)) {
        return;
    }

    const ownshipData = findOwnshipTrackedWithId();
    if (!ownshipData) return;

    let drPos = null;
    let enuTransform = null;

    for (const m of entry.measurements) {
        if (m.azimuth == null) continue;

        const heading = m.azimuth;
        const pitch = m.elevation ?? 0.0;
        if (!irBearingRayLimiter.allow(heading, pitch, nowMs)) continue;

        if (!drPos) {
            drPos = drPositionCartesian(ownshipData.tracked, scratchRayDrPos);
            if (!drPos) return;
        }

        let dirEcef;
        if (m.reference === 'BODY') {
            dirEcef = bodyLosDirectionEcef(heading, pitch, ownshipData.tracked, scratchRayDirEcef);
        } else {
            if (!enuTransform) {
                enuTransform = Cesium.Transforms.eastNorthUpToFixedFrame(
                    drPos,
                    Cesium.Ellipsoid.WGS84,
                    scratchRayEnuTransform,
                );
            }
            dirEcef = enuLosDirectionEcef(heading, pitch, enuTransform, scratchRayDirEcef);
        }
        Cesium.Cartesian3.multiplyByScalar(dirEcef, IR_BEARING_RAY_LENGTH_METERS, scratchRayOffset);
        Cesium.Cartesian3.add(drPos, scratchRayOffset, scratchRayEndPoint);

        const slot = acquireBearingRaySlot();
        Cesium.Cartesian3.clone(drPos, slot.positions[0]);
        Cesium.Cartesian3.clone(scratchRayEndPoint, slot.positions[1]);
        slot.active = true;
        slot.entity.show = layerVisibility.perceived;
        slot.timerId = setTimeout(() => {
            releaseActiveBearingRaySlot(slot);
        }, appConfig.rayTtlMs);
        activeBearingRays.push(slot);
    }
}

function appendUciIrLog(message) {
    const nextEntries = applyUciIrLogMessage(uciIrLogEntries, message);
    if (nextEntries === uciIrLogEntries) return false;
    uciIrLogEntries = nextEntries;
    scheduleUciIrLogRender();

    const lastEntry = uciIrLogEntries[uciIrLogEntries.length - 1];
    if (lastEntry) {
        drawBearingRay(lastEntry);
    }
    return true;
}

function updateVisibilityToggleLabels() {
    const simBtn = document.getElementById('sim-visibility-toggle');
    if (simBtn) {
        simBtn.textContent = layerVisibility.simulation ? 'On' : 'Off';
        simBtn.classList.toggle('panel-toggle-on', layerVisibility.simulation);
        simBtn.classList.toggle('panel-toggle-off', !layerVisibility.simulation);
    }

    const perceivedBtn = document.getElementById('perceived-visibility-toggle');
    if (perceivedBtn) {
        perceivedBtn.textContent = layerVisibility.perceived ? 'On' : 'Off';
        perceivedBtn.classList.toggle('panel-toggle-on', layerVisibility.perceived);
        perceivedBtn.classList.toggle('panel-toggle-off', !layerVisibility.perceived);
    }

    for (const cat of ['ownship', 'moving', 'fixed']) {
        const btn = document.getElementById(`${cat}-group-toggle`);
        if (btn) {
            const on = categoryVisibility[cat];
            btn.textContent = on ? 'On' : 'Off';
            btn.classList.toggle('group-toggle-on', on);
            btn.classList.toggle('group-toggle-off', !on);
        }
    }
}



function updateMissionTime() {
    const missionEl = document.getElementById('mission-time-utc');
    const localEl = document.getElementById('mission-time-local');
    const now = new Date();

    if (missionEl) missionEl.textContent = now.toISOString().slice(11, 19) + 'Z';
    if (localEl) {
        localEl.textContent = now.toLocaleTimeString([], {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        });
    }
}

function updateSimulationPanel() {
    const tracked = Object.entries(trackedEntities).map(([id, entity]) => ({
        ...entity,
        id,
        entityId: entityIdFromCzml(id),
        isOwnship: isOwnshipCzmlId(id),
        isFixed: Boolean(entity.isStaticEntity),
        status: staleStatusForTrack(entity),
    }));

    const packetCountEl = document.getElementById('top-packet-count');
    if (packetCountEl) packetCountEl.textContent = simUiState.packetCount.toLocaleString();

    const isFeedStale = isFeedTelemetryStale({
        lastPacketAtMs: simUiState.lastPacketAt,
        connectedAtMs: simUiState.connectedAt,
        nowMs: Date.now(),
        staleAfterSeconds: appConfig.entityStaleSeconds,
    });

    const nextWsState = resolveFeedConnectionState(simUiState.wsState, isFeedStale);
    if (nextWsState !== simUiState.wsState) {
        updateStatus(nextWsState);
    }

    const lastUpdateEl = document.getElementById('top-last-update');
    if (lastUpdateEl) {
        lastUpdateEl.textContent = formatSecondsAgo(simUiState.lastPacketAt);
        if (isFeedStale) {
            lastUpdateEl.classList.add('text-stale');
        } else {
            lastUpdateEl.classList.remove('text-stale');
        }
    }

    const ownship = tracked.find((e) => e.isOwnship);
    const ownshipNameEl = document.getElementById('ownship-name');
    const ownshipAltEl = document.getElementById('ownship-alt');
    const ownshipVelEl = document.getElementById('ownship-vel');
    const ownshipPosEl = document.getElementById('ownship-pos');
    const ownshipApEl = document.getElementById('ownship-ap');

    if (ownship) {
        const ownshipStale = ownship.status === 'Stale';
        if (ownshipNameEl) {
            ownshipNameEl.textContent = `${ownship.countryBracket} ${ownship.name}`;
            ownshipNameEl.style.color = ownshipStale ? '#888' : (ownship.colorCss || '');
        }
        if (ownshipAltEl) {
            ownshipAltEl.textContent = altFeetValue(ownship.alt);
            ownshipAltEl.style.color = ownshipStale ? '#888' : '';
        }
        if (ownshipVelEl) {
            ownshipVelEl.textContent = knotsValue(ownship.speedKts);
            ownshipVelEl.style.color = ownshipStale ? '#888' : '';
        }
        if (ownshipPosEl) {
            ownshipPosEl.textContent = `${ownship.lat.toFixed(3)}, ${ownship.lon.toFixed(3)}`;
            ownshipPosEl.style.color = ownshipStale ? '#888' : '';
        }
        if (ownshipApEl) {
            const manual = ownship.appearance?.manualOverride;
            ownshipApEl.textContent = manual ? '⚠ MANUAL' : '✓ ENGAGED';
            ownshipApEl.style.color = ownshipStale ? '#888' : (manual ? '#ff4444' : '#44ff44');
        }
    } else {
        if (ownshipNameEl) {
            ownshipNameEl.textContent = '--';
            ownshipNameEl.style.color = '';
        }
        if (ownshipAltEl) {
            ownshipAltEl.textContent = '--';
            ownshipAltEl.style.color = '';
        }
        if (ownshipVelEl) {
            ownshipVelEl.textContent = '--';
            ownshipVelEl.style.color = '';
        }
        if (ownshipPosEl) {
            ownshipPosEl.textContent = '--';
            ownshipPosEl.style.color = '';
        }
        if (ownshipApEl) { ownshipApEl.textContent = '--'; ownshipApEl.style.color = ''; }
    }

    const moving = tracked
        .filter((e) => !e.isOwnship && !e.isFixed)
        .sort((a, b) => a.name.localeCompare(b.name));
    const fixed = tracked
        .filter((e) => !e.isOwnship && e.isFixed)
        .sort((a, b) => a.name.localeCompare(b.name));

    const movingCountEl = document.getElementById('sim-moving-count');
    if (movingCountEl) movingCountEl.textContent = String(moving.length);
    const fixedCountEl = document.getElementById('sim-fixed-count');
    if (fixedCountEl) fixedCountEl.textContent = String(fixed.length);

    const movingRowsEl = document.getElementById('sim-moving-rows');
    const movingEmptyEl = document.getElementById('sim-moving-empty');
    const fixedRowsEl = document.getElementById('sim-fixed-rows');
    const fixedEmptyEl = document.getElementById('sim-fixed-empty');
    if (!movingRowsEl || !movingEmptyEl || !fixedRowsEl || !fixedEmptyEl) return;

    movingRowsEl.replaceChildren();
    for (const e of moving) {
        const hidden = hiddenEntityIds.has(e.id);
        const stale = e.status === 'Stale';
        const color = (hidden || stale) ? '#777' : (e.colorCss || '#9fd6ff');
        const opacity = (hidden || stale) ? '0.5' : '';
        const cursor = stale ? 'not-allowed' : 'pointer';

        const tr = document.createElement('tr');
        tr.dataset.entityId = e.id;
        tr.style.cursor = cursor;
        if (opacity) tr.style.opacity = opacity;

        const td1 = document.createElement('td');
        td1.style.color = color;
        const trackName = document.createElement('span');
        trackName.className = 'track-name';
        const trackDot = document.createElement('span');
        trackDot.className = 'track-dot';
        trackName.appendChild(trackDot);
        trackName.appendChild(document.createTextNode(`${e.countryBracket} ${e.name}`));
        td1.appendChild(trackName);

        const td2 = document.createElement('td');
        td2.textContent = altFeetValue(e.alt);

        const td3 = document.createElement('td');
        td3.textContent = knotsValue(e.speedKts);

        tr.append(td1, td2, td3);
        movingRowsEl.appendChild(tr);
    }
    movingEmptyEl.style.display = moving.length ? 'none' : 'block';

    fixedRowsEl.replaceChildren();
    for (const e of fixed) {
        const hidden = hiddenEntityIds.has(e.id);
        const stale = e.status === 'Stale';
        const color = (hidden || stale) ? '#777' : (e.colorCss || '#9fd6ff');
        const opacity = (hidden || stale) ? '0.5' : '';
        const cursor = stale ? 'not-allowed' : 'pointer';

        const tr = document.createElement('tr');
        tr.dataset.entityId = e.id;
        tr.style.cursor = cursor;
        if (opacity) tr.style.opacity = opacity;

        const td1 = document.createElement('td');
        td1.style.color = color;
        const trackName = document.createElement('span');
        trackName.className = 'track-name';
        const trackDot = document.createElement('span');
        trackDot.className = 'track-dot';
        trackName.appendChild(trackDot);
        trackName.appendChild(document.createTextNode(`${e.countryBracket} ${e.name}`));
        td1.appendChild(trackName);

        const td2 = document.createElement('td');
        td2.textContent = altFeetValue(e.alt);

        tr.append(td1, td2);
        fixedRowsEl.appendChild(tr);
    }
    fixedEmptyEl.style.display = fixed.length ? 'none' : 'block';
}



function findOwnshipTrackedWithId() {
    for (const [id, tracked] of Object.entries(trackedEntities)) {
        if (isOwnshipCzmlId(id)) {
            return { id, tracked };
        }
    }
    return null;
}

// Currently pinned entity ID — shared between hover inspector and camera.
let pinnedTrackedId = null;

// Track when the last render frame occurred to detect background tabs.
let lastRenderTimeMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

function setupHoverInspector() {
    const hoverCard = document.getElementById('map-hover-card');
    if (!hoverCard) return;

    function resolvePickedTrackedId(screenPosition, { includeStale = true } = {}) {
        const picked = viewer.scene.pick(screenPosition);
        const pickedEntity = picked?.id;
        const pickedId = typeof pickedEntity?.id === 'string'
            ? pickedEntity.id
            : (typeof pickedEntity === 'string' ? pickedEntity : null);

        if (pickedId && !pickedId.endsWith('-trail') && !pickedId.endsWith('-dome') && !pickedId.includes('-rfpulse-') && trackedEntities[pickedId]) {
            if (includeStale || !trackIsStale(trackedEntities[pickedId])) {
                return pickedId;
            }
        }

        // Fallback: nearby-screen hit test to make hover/click area larger.
        const thresholdPx = 18;
        let nearestId = null;
        let nearestDistSq = thresholdPx * thresholdPx;
        for (const [id, tracked] of Object.entries(trackedEntities)) {
            if (!tracked?.entity?.show) continue;
            if (!includeStale && trackIsStale(tracked)) continue;
            const interp = interpolatedTrackLLA(tracked);
            const world = Cesium.Cartesian3.fromDegrees(interp.lon, interp.lat, interp.alt, Cesium.Ellipsoid.WGS84, scratchTargetPos);
            const canvasPos = viewer.scene.cartesianToCanvasCoordinates(world, scratchCanvasPos);
            if (!canvasPos) continue;
            const dx = canvasPos.x - screenPosition.x;
            const dy = canvasPos.y - screenPosition.y;
            const distSq = dx * dx + dy * dy;
            if (distSq <= nearestDistSq) {
                nearestDistSq = distSq;
                nearestId = id;
            }
        }
        return nearestId;
    }

    function getTrackedScreenPosition(tracked) {
        const interp = interpolatedTrackLLA(tracked);
        const world = Cesium.Cartesian3.fromDegrees(interp.lon, interp.lat, interp.alt, Cesium.Ellipsoid.WGS84, scratchTargetPos);
        return viewer.scene.cartesianToCanvasCoordinates(world, scratchCanvasPos);
    }

    function showHoverCard(trackedId, screenPosition, pinned = false) {
        const tracked = trackedEntities[trackedId];
        if (!tracked) {
            hideHoverCard();
            return;
        }

        const interp = interpolatedTrackLLA(tracked);
        const ownshipData = findOwnshipTrackedWithId();
        let distanceNm = '--';
        if (ownshipData && ownshipData.id !== trackedId) {
            const ownshipInterp = interpolatedTrackLLA(ownshipData.tracked);
            const p1 = Cesium.Cartesian3.fromDegrees(interp.lon, interp.lat, interp.alt, Cesium.Ellipsoid.WGS84, scratchTargetPos);
            const p2 = Cesium.Cartesian3.fromDegrees(ownshipInterp.lon, ownshipInterp.lat, ownshipInterp.alt, Cesium.Ellipsoid.WGS84, scratchTarget);
            distanceNm = formatDistanceNm(Cesium.Cartesian3.distance(p1, p2));
        }

        const stale = trackIsStale(tracked);
        const status = stale ? 'Stale' : 'Live';
        const affiliationColor = stale ? '#7d7d7d' : (tracked.colorCss || '#9fd6ff');
        hoverCard.style.borderColor = affiliationColor;
        hoverCard.style.boxShadow = `0 0 16px rgba(0, 0, 0, 0.45), 0 0 10px ${affiliationColor}`;

        hoverCard.replaceChildren();

        const titleDiv = document.createElement('div');
        titleDiv.className = 'hover-title';
        titleDiv.style.color = stale ? '#a7a7a7' : (tracked.colorCss || '#e3efff');
        titleDiv.textContent = `${tracked.countryBracket} ${tracked.name}${pinned ? ' • PINNED' : ''}`;
        
        const gridDiv = document.createElement('div');
        gridDiv.className = 'hover-grid';
        if (stale) gridDiv.style.opacity = '0.65';

        const addRow = (k, v, vColor) => {
            const kDiv = document.createElement('div');
            kDiv.className = 'k';
            kDiv.textContent = k;
            const vDiv = document.createElement('div');
            vDiv.className = 'v';
            vDiv.textContent = v;
            if (vColor) vDiv.style.color = vColor;
            gridDiv.append(kDiv, vDiv);
        };

        addRow('Status', status);
        addRow('Type', tracked.entityTypeLabel || '--');
        addRow('Country', countryCodeToAcronym(tracked.countryCode));
        addRow('Alt (HAE)', `${altFeetValue(interp.alt)} ft`);
        addRow('Vel', `${knotsValue(tracked.speedKts)} kts`);
        addRow('Lat', interp.lat.toFixed(4));
        addRow('Lon', interp.lon.toFixed(4));
        addRow('Dist Ownship', `${distanceNm} nm`);

        if (tracked.appearance && !tracked.isStaticEntity) {
            addRow('Autopilot', tracked.appearance.manualOverride ? '⚠ MANUAL' : '✓ ENGAGED', tracked.appearance.manualOverride ? '#ff4444' : '#44ff44');
        }

        hoverCard.append(titleDiv, gridDiv);

        const margin = 16;
        const x = Math.min(window.innerWidth - 280, Math.max(margin, screenPosition.x + 14));
        const y = Math.min(window.innerHeight - 180, Math.max(margin, screenPosition.y + 14));
        hoverCard.style.left = `${x}px`;
        hoverCard.style.top = `${y}px`;
        hoverCard.style.display = 'block';
    }

    const handler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    handler.setInputAction((movement) => {
        if (!layerVisibility.simulation) {
            pinnedTrackedId = null;
            hideHoverCard();
            return;
        }

        if (pinnedTrackedId) {
            const pinnedTracked = trackedEntities[pinnedTrackedId];
            const pinnedPos = pinnedTracked ? getTrackedScreenPosition(pinnedTracked) : null;
            if (!pinnedTracked || !pinnedTracked.entity?.show || !pinnedPos) {
                pinnedTrackedId = null;
                hideHoverCard();
                return;
            }
            showHoverCard(pinnedTrackedId, pinnedPos, true);
            return;
        }

        const trackedId = resolvePickedTrackedId(movement.endPosition, { includeStale: true });
        if (!trackedId) {
            hideHoverCard();
            return;
        }

        showHoverCard(trackedId, movement.endPosition, false);
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    handler.setInputAction((click) => {
        if (!layerVisibility.simulation) return;
        const trackedId = resolvePickedTrackedId(click.position, { includeStale: false });
        if (trackedId) {
            pinnedTrackedId = trackedId;
            const pinnedTracked = trackedEntities[trackedId];
            const pinnedPos = pinnedTracked ? getTrackedScreenPosition(pinnedTracked) : null;
            if (pinnedPos) showHoverCard(trackedId, pinnedPos, true);
        } else {
            pinnedTrackedId = null;
            hideHoverCard();
        }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    handler.setInputAction(() => {
        pinnedTrackedId = null;
        hideHoverCard();
    }, Cesium.ScreenSpaceEventType.RIGHT_CLICK);

    viewer.clock.onTick.addEventListener(() => {
        if (!pinnedTrackedId || !layerVisibility.simulation) return;
        const pinnedTracked = trackedEntities[pinnedTrackedId];
        const pinnedPos = pinnedTracked ? getTrackedScreenPosition(pinnedTracked) : null;
        if (!pinnedTracked || !pinnedTracked.entity?.show || !pinnedPos) {
            pinnedTrackedId = null;
            hideHoverCard();
            return;
        }
        showHoverCard(pinnedTrackedId, pinnedPos, true);
    });
}

setupHoverInspector();

function setupPanelCollapseToggle(panelId, buttonId) {
    const panel = document.getElementById(panelId);
    const button = document.getElementById(buttonId);
    if (!panel || !button) return;

    const sync = () => {
        const collapsed = panel.classList.contains('side-panel-collapsed');
        button.textContent = collapsed ? '+' : '−';
        button.setAttribute('aria-label', `${collapsed ? 'Expand' : 'Collapse'} ${panelId.replace('-', ' ')} panel`);
    };

    button.addEventListener('click', () => {
        panel.classList.toggle('side-panel-collapsed');
        sync();
    });

    sync();
}

setupPanelCollapseToggle('sim-panel', 'sim-panel-collapse');
setupPanelCollapseToggle('perceived-panel', 'perceived-panel-collapse');

// Click-to-hide delegation on sidebar entity lists.
for (const tableId of ['sim-moving-rows', 'sim-fixed-rows']) {
    const el = document.getElementById(tableId);
    if (el) {
        el.addEventListener('click', (e) => {
            const row = e.target.closest('tr[data-entity-id]');
            if (row) toggleEntityVisibility(row.dataset.entityId);
        });
    }
}

const simVisibilityToggle = document.getElementById('sim-visibility-toggle');
if (simVisibilityToggle) {
    simVisibilityToggle.addEventListener('click', () => {
        layerVisibility.simulation = !layerVisibility.simulation;
        if (!layerVisibility.simulation) {
            pinnedTrackedId = null;
            hideHoverCard();
        }
        applySimulationVisibilityToAll();
        updateVisibilityToggleLabels();
    });
}

const perceivedVisibilityToggle = document.getElementById('perceived-visibility-toggle');
if (perceivedVisibilityToggle) {
    perceivedVisibilityToggle.addEventListener('click', () => {
        layerVisibility.perceived = !layerVisibility.perceived;
        if (!layerVisibility.perceived) {
            clearAllActiveBearingRays();
        }
        updateVisibilityToggleLabels();
    });
}

for (const cat of ['ownship', 'moving', 'fixed']) {
    const btn = document.getElementById(`${cat}-group-toggle`);
    if (btn) {
        btn.addEventListener('click', () => {
            categoryVisibility[cat] = !categoryVisibility[cat];
            applySimulationVisibilityToAll();
            updateVisibilityToggleLabels();
        });
    }
}

updateVisibilityToggleLabels();

setInterval(() => {
    updateMissionTime();
    refreshTrackPresentation();
    updateSimulationPanel();
    const expiredUciState = expireStaleUciHealthState(
        uciUiState,
        Date.now(),
        appConfig.uciHealthStaleSeconds * 1000,
    );
    if (expiredUciState !== uciUiState) {
        uciUiState = expiredUciState;
        renderUciHealthUi();
    }
}, 1000);
updateMissionTime();
updateSimulationPanel();
resetUciHealthUi();
renderUciEwLog(uciEwLogEntries);

function applyEntityPacket(packet) {
    const arr = Array.isArray(packet) ? packet : [packet];
    let entitiesChanged = false;
    let applied = false;
    const wallNow = performance.now() / 1000.0;

    for (const p of arr) {
        if (!hasValidCzmlId(p)) continue;
        if (p.id === 'document') continue;
        if (isUciSource(p)) {
            const extracted = extractEmbeddedUciPayload(p);
            if (extracted && handleUciMessage(extracted.messageType, extracted.message)) {
                applied = true;
            }
            continue;
        }

        let packetTimeSeconds = wallNow;
        const disTimestamp = toNumberOrNull(p.properties?.dis_timestamp);
        const hasDisTimestamp = disTimestamp != null;
        if (hasDisTimestamp) {
            packetTimeSeconds = (disTimestamp >>> 1) * (3600.0 / 2147483647.0);
        }

        if (p.delete) {
            const tracked = trackedEntities[p.id];
            if (tracked) {
                viewer.entities.remove(tracked.entity);
                if (tracked.trailEntity) viewer.entities.remove(tracked.trailEntity);
                if (tracked.domeEntity) viewer.entities.remove(tracked.domeEntity);
                removeRfPulses(tracked, viewer);
                if (pinnedTrackedId === p.id) {
                    pinnedTrackedId = null;
                    hideHoverCard();
                }
                hiddenEntityIds.delete(p.id);
                delete trackedEntities[p.id];
                entitiesChanged = true;
            }
            continue;
        }

        const existingTracked = trackedEntities[p.id];
        if (existingTracked && hasDisTimestamp && existingTracked.hasDisTimestamp) {
            let dt = packetTimeSeconds - existingTracked.updateTime;
            if (dt < -1800) dt += 3600;
            else if (dt > 1800) dt -= 3600;

            if (dt <= 0) {
                continue;
            }
        }

        // Parse position from ECEF cartesian or cartographic coordinates.
        const parsedPosition = parsePacketPosition(p);
        if (!parsedPosition) {
            console.log(`[worldview] dropped packet for ${p.id || 'unknown'}: invalid or non-convertible position payload`);
            continue;
        }
        
        const {
            lon,
            lat,
            alt,
            ecefX,
            ecefY,
            ecefZ,
        } = parsedPosition;

        const forceId = toNumberOrNull(p.properties?.force_id) ?? 0;
        const entityTypeLabel = parseEntityTypeLabel(p);
        const countryCode = p.properties?.entity_type_country ?? null;
        const countryBracket = countryCodeToBracket(countryCode);
        const name = parseEntityName(p, p.id);
        const typeDebug = parseTypeDebug(p);
        const entityKind = toNumberOrNull(typeDebug.entity_type_kind);
        const entityDomain = toNumberOrNull(typeDebug.entity_type_domain);
        const appearance = parseAirAppearance(toNumberOrNull(p.properties?.appearance));

        // Parse DR model from numeric or string representation.
        const rawDrm = p.properties?.drm ?? null;
        let drmPosition, drmOrientation, drmFrame;
        if (typeof rawDrm === 'number') {
            const m = drmIntToModel(rawDrm);
            drmPosition = m.position;
            drmOrientation = m.orientation;
            drmFrame = m.frame;
        } else {
            const m = parseDeadReckoningModel(p);
            drmPosition = m.position;
            drmOrientation = m.orientation;
            drmFrame = m.frame;
        }

        // Parse ECEF velocity and acceleration.
        const vx = toNumberOrNull(p.properties?.vx) ?? 0.0;
        const vy = toNumberOrNull(p.properties?.vy) ?? 0.0;
        const vz = toNumberOrNull(p.properties?.vz) ?? 0.0;
        const ax = toNumberOrNull(p.properties?.ax) ?? 0.0;
        const ay = toNumberOrNull(p.properties?.ay) ?? 0.0;
        const az = toNumberOrNull(p.properties?.az) ?? 0.0;

        // DIS orientation
        const psiRad = toNumberOrNull(p.properties?.psi) ?? toNumberOrNull(p.properties?.psi_rad) ?? 0.0;
        const thetaRad = toNumberOrNull(p.properties?.theta) ?? toNumberOrNull(p.properties?.theta_rad) ?? 0.0;
        const phiRad = toNumberOrNull(p.properties?.phi) ?? toNumberOrNull(p.properties?.phi_rad) ?? 0.0;
        // Body-axis angular velocity
        const { dpRps, dqRps, drRps } = parseAngularRates(p.properties);

        const staticEntity = isStaticEntity(drmPosition);
        // Clamp fixed entities to the ellipsoid surface so they don't float
        // when there's no terrain mesh (EllipsoidTerrainProvider).
        const renderAlt = staticEntity ? 0 : alt;
        let staticCartesian = null;
        if (staticEntity) {
            staticCartesian = Cesium.Cartesian3.fromDegrees(lon, lat, renderAlt);
        }

        // Resolve force color from packet data or force_id mapping.
        const rgba = p.point?.color?.rgba ?? forceIdToColor(forceId);
        const outRgba = p.point?.outlineColor?.rgba ?? [rgba[0], rgba[1], rgba[2], 128];
        const pixelSize = p.point?.pixelSize ?? 12;
        const outlineWidth = p.point?.outlineWidth ?? 2;

        let tracked = trackedEntities[p.id];
        if (!tracked) {
            const entityColor = new Cesium.Color(rgba[0]/255, rgba[1]/255, rgba[2]/255, rgba[3]/255);
            const trailColor = new Cesium.Color(rgba[0]/255, rgba[1]/255, rgba[2]/255, 0.4);
            // Position callback: visually interpolate physics state
            const positionProperty = new Cesium.CallbackProperty((time, result) => {
                const t = trackedEntities[p.id];
                if (!t) return Cesium.Cartesian3.fromDegrees(lon, lat, renderAlt, Cesium.Ellipsoid.WGS84, result);
                
                return drPositionCartesian(t, result);
            }, false);

            // Label text callback: bracket + tactical callsign
            const labelText = new Cesium.CallbackProperty(() => {
                const t = trackedEntities[p.id];
                if (!t) return '';
                return t.displayText;
            }, false);

            // Main entity: point + label
            const entity = viewer.entities.add({
                id: p.id,
                position: positionProperty,
                point: {
                    color: entityColor,
                    pixelSize: pixelSize,
                    outlineColor: new Cesium.Color(outRgba[0]/255, outRgba[1]/255, outRgba[2]/255, outRgba[3]/255),
                    outlineWidth: outlineWidth,
                },
                label: {
                    text: labelText,
                    font: 'bold 18px "Consolas", "Menlo", monospace',
                    fillColor: Cesium.Color.WHITE,
                    outlineColor: Cesium.Color.BLACK,
                    outlineWidth: 3,
                    style: Cesium.LabelStyle.FILL_AND_OUTLINE,
                    verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
                    pixelOffset: new Cesium.Cartesian2(0, -20),
                    disableDepthTestDistance: Number.POSITIVE_INFINITY,
                    // Reduce label work at long range.
                    distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0.0, 250000.0),
                    scaleByDistance: new Cesium.NearFarScalar(1000.0, 1.15, 250000.0, 0.8),
                }
            });

            // Trail entity: polyline from rolling position history
            const trailPositions = [new Cesium.Cartesian3(ecefX, ecefY, ecefZ)];
            const trailProperty = new Cesium.CallbackProperty(() => {
                const t = trackedEntities[p.id];
                if (!t || !t.trailPositions) return trailPositions;
                
                // If static, simply return the history array.
                if (t.isStaticEntity || t.trailPositions.length === 0) {
                    return t.trailPositions;
                }
                
                // Dynamically connect the history to the current 60FPS moving position
                // so it never looks disconnected from the tail of the plane.
                if (!t.renderTrailPositions) {
                    t.renderTrailPositions = t.trailPositions.slice();
                    t.scratchTrailTail = new Cesium.Cartesian3();
                } else {
                    // Sync our persistent render array with the true packet history.
                    // This avoids allocating a new array every frame with .slice()
                    t.renderTrailPositions.length = t.trailPositions.length;
                    for (let i = 0; i < t.trailPositions.length; i++) {
                        t.renderTrailPositions[i] = t.trailPositions[i];
                    }
                }
                
                // Compute current position into the scratch variable
                drPositionCartesian(t, t.scratchTrailTail);
                const last = t.trailPositions[t.trailPositions.length - 1];
                
                // Prevent zero-length or ultra-short segments which cause polyline 
                // rendering artifacts (twisting/vanishing) in Cesium.
                if (Cesium.Cartesian3.distance(last, t.scratchTrailTail) > 1.0) {
                    t.renderTrailPositions.push(t.scratchTrailTail);
                }
                
                return t.renderTrailPositions;
            }, false);

            const trailEntity = viewer.entities.add({
                id: p.id + '-trail',
                polyline: {
                    positions: trailProperty,
                    width: TRAIL_WIDTH,
                    material: trailColor,
                    clampToGround: false,
                }
            });

            // Half-dome for neutral DIS radio emitters (force=3, kind=7, domain=1).
            let domeEntity = null;
            if (isDomeEligible(forceId, entityKind, entityDomain)) {
                const domeRadiusM = domeRadiusForEntityKind(entityKind);
                domeEntity = viewer.entities.add({
                    id: p.id + '-dome',
                    position: positionProperty,
                    ellipsoid: {
                        radii: new Cesium.Cartesian3(domeRadiusM, domeRadiusM, domeRadiusM),
                        minimumClock: 0,
                        maximumClock: Cesium.Math.TWO_PI,
                        minimumCone: 0,
                        maximumCone: Cesium.Math.PI_OVER_TWO, // upper hemisphere only
                        material: DOME_COLOR,
                        outline: true,
                        outlineColor: new Cesium.ConstantProperty(DOME_OUTLINE_COLOR),
                        outlineWidth: 1,
                        slicePartitions: 24,
                        stackPartitions: 12,
                    }
                });
            }

            tracked = {
                entity, trailEntity, trailPositions, domeEntity,
                name,
                displayText: `${countryBracket} ${tacticalLabelText(name)}`,
                forceId,
                entityKind,
                entityDomain,
                isStaticEntity: staticEntity,
                drmPosition,
                drmOrientation,
                drmFrame,
                // ECEF state for DR extrapolation
                ecefX, ecefY, ecefZ,
                staticCartesian,
                vx, vy, vz,
                ax, ay, az,
                psiRad, thetaRad, phiRad,
                dpRps, dqRps, drRps,
                entityTypeLabel,
                appearance,
                countryCode,
                countryBracket,
                typeDebug,
                colorCss: `rgb(${rgba[0]}, ${rgba[1]}, ${rgba[2]})`,
                basePointColor: entityColor,
                baseOutlineColor: new Cesium.Color(outRgba[0]/255, outRgba[1]/255, outRgba[2]/255, outRgba[3]/255),
                baseTrailColor: trailColor,
                lat, lon, alt,
                renderAlt,
                speedKts: staticEntity ? 0 : ecefSpeedKts(vx, vy, vz),
                updateTime: packetTimeSeconds,
                localArrivalMs: typeof performance !== 'undefined' ? performance.now() : Date.now(),
                hasDisTimestamp,
                // RF pulse state for static entities (ground transmitters).
                rfPulses: staticEntity ? [] : null,
                rfEmitting: staticEntity,
                rfLastSpawnTime: 0,
            };
            trackedEntities[p.id] = tracked;
            applyTrackStaleStyling(tracked);
            applySimulationVisibilityToTrack(tracked);
            entitiesChanged = true;
        } else {
            // Update tracked entity with new PDU data

            // Capture current visual position for convergence smoothing.
            // We do this so we can gracefully blend from where the entity visually
            // is right now to where the new physics path says it should be, while
            // stripping out any backward-facing error caused by network delays.
            if (!tracked.isStaticEntity && tracked.updateTime !== packetTimeSeconds) {
                let overrideDt = undefined;
                const elapsedMs = tracked.localArrivalMs 
                    ? Math.max(0.0, ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - tracked.localArrivalMs))
                    : 0.0;
                let physicsDt = packetTimeSeconds - tracked.updateTime;
                if (hasDisTimestamp && tracked.hasDisTimestamp) {
                    if (physicsDt < -1800) physicsDt += 3600;
                    else if (physicsDt > 1800) physicsDt -= 3600;
                }
                
                // Limit background-tab spikes by capping the visual elapsed time to 
                // the actual physics time between packets.
                if (physicsDt > 0 && elapsedMs / 1000.0 > physicsDt * 1.5) {
                    overrideDt = physicsDt;
                }
                
                const timeSinceLastRenderMs = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - lastRenderTimeMs;
                const isBackgroundTab = timeSinceLastRenderMs > 500;

                const visualNow = drPositionCartesian(tracked, scratchTargetPos, overrideDt);

                const dx = ecefX - visualNow.x;
                const dy = ecefY - visualNow.y;
                const dz = ecefZ - visualNow.z;
                const teleported = (dx * dx + dy * dy + dz * dz) > 4000000.0; // 2km squared

                if (teleported && tracked.trailPositions && tracked.trailPositions.length > 0) {
                    tracked.trailPositions = [new Cesium.Cartesian3(ecefX, ecefY, ecefZ)];
                    if (tracked.renderTrailPositions) {
                        tracked.renderTrailPositions = [];
                    }
                }

                // If the tab is asleep, the visual dead reckoning is too far off to smoothly converge
                // from or to add to the trail history. Just snap to the new true position.
                // Also snap if teleported to prevent streaks.
                if (!isBackgroundTab && !teleported) {
                    tracked.convergeX = visualNow.x;
                    tracked.convergeY = visualNow.y;
                    tracked.convergeZ = visualNow.z;
                    
                    // Sample the visual track upon packet arrival to build the historic trail
                    if (tracked.trailPositions) {
                        tracked.trailPositions.push(Cesium.Cartesian3.clone(visualNow));
                        if (tracked.trailPositions.length > TRAIL_MAX_POINTS) {
                            tracked.trailPositions.shift();
                        }
                    }
                } else {
                    tracked.convergeX = undefined;
                    tracked.convergeY = undefined;
                    tracked.convergeZ = undefined;
                }
            }

            tracked.lat = lat;
            tracked.lon = lon;
            tracked.alt = alt;
            tracked.renderAlt = renderAlt;
            const wasStaticEntity = tracked.isStaticEntity;
            tracked.forceId = forceId;
            tracked.entityKind = entityKind;
            tracked.entityDomain = entityDomain;
            tracked.isStaticEntity = staticEntity;
            tracked.localArrivalMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
            tracked.drmPosition = drmPosition;
            tracked.drmOrientation = drmOrientation;
            tracked.drmFrame = drmFrame;
            tracked.ecefX = ecefX; tracked.ecefY = ecefY; tracked.ecefZ = ecefZ;
            tracked.staticCartesian = staticCartesian;
            tracked.vx = vx; tracked.vy = vy; tracked.vz = vz;
            tracked.ax = ax; tracked.ay = ay; tracked.az = az;
            tracked.psiRad = psiRad; tracked.thetaRad = thetaRad; tracked.phiRad = phiRad;
            tracked.dpRps = dpRps; tracked.dqRps = dqRps; tracked.drRps = drRps;
            tracked.name = name;
            tracked.entityTypeLabel = entityTypeLabel;
            tracked.appearance = appearance;
            tracked.countryCode = countryCode;
            tracked.countryBracket = countryBracket;
            tracked.displayText = `${countryBracket} ${tacticalLabelText(name)}`;
            tracked.typeDebug = typeDebug;
            tracked.colorCss = `rgb(${rgba[0]}, ${rgba[1]}, ${rgba[2]})`;
            
            // Update colors without allocating new Cesium.Color instances if possible
            if (tracked.basePointColor) {
                tracked.basePointColor.red = rgba[0]/255;
                tracked.basePointColor.green = rgba[1]/255;
                tracked.basePointColor.blue = rgba[2]/255;
                tracked.basePointColor.alpha = rgba[3]/255;
            } else {
                tracked.basePointColor = new Cesium.Color(rgba[0]/255, rgba[1]/255, rgba[2]/255, rgba[3]/255);
            }
            
            if (tracked.baseOutlineColor) {
                tracked.baseOutlineColor.red = outRgba[0]/255;
                tracked.baseOutlineColor.green = outRgba[1]/255;
                tracked.baseOutlineColor.blue = outRgba[2]/255;
                tracked.baseOutlineColor.alpha = outRgba[3]/255;
            } else {
                tracked.baseOutlineColor = new Cesium.Color(outRgba[0]/255, outRgba[1]/255, outRgba[2]/255, outRgba[3]/255);
            }
            
            if (tracked.baseTrailColor) {
                tracked.baseTrailColor.red = rgba[0]/255;
                tracked.baseTrailColor.green = rgba[1]/255;
                tracked.baseTrailColor.blue = rgba[2]/255;
            } else {
                tracked.baseTrailColor = new Cesium.Color(rgba[0]/255, rgba[1]/255, rgba[2]/255, 0.4);
            }
            
            // Ensure entity visually updates if its base color changed and it isn't stale
            if (!tracked.isCurrentlyStale && tracked.entity?.point) {
                // Use setValue to avoid implicitly allocating new ConstantProperty and ColorMaterialProperty wrappers
                if (tracked.entity.point.color) {
                    tracked.entity.point.color.setValue(tracked.basePointColor);
                } else {
                    tracked.entity.point.color = tracked.basePointColor;
                }
                
                if (tracked.entity.point.outlineColor) {
                    tracked.entity.point.outlineColor.setValue(tracked.baseOutlineColor);
                } else {
                    tracked.entity.point.outlineColor = tracked.baseOutlineColor;
                }
                
                if (tracked.trailEntity?.polyline?.material) {
                    if (tracked.trailEntity.polyline.material.color) {
                        tracked.trailEntity.polyline.material.color.setValue(tracked.baseTrailColor);
                    } else {
                        tracked.trailEntity.polyline.material = tracked.baseTrailColor;
                    }
                }
            }

            tracked.updateTime = packetTimeSeconds;
            tracked.hasDisTimestamp = hasDisTimestamp;

            const domeEligible = isDomeEligible(forceId, entityKind, entityDomain);
            if (domeEligible && !tracked.domeEntity) {
                const domeRadiusM = domeRadiusForEntityKind(entityKind);
                tracked.domeEntity = viewer.entities.add({
                    id: p.id + '-dome',
                    position: tracked.entity.position,
                    ellipsoid: {
                        radii: new Cesium.Cartesian3(domeRadiusM, domeRadiusM, domeRadiusM),
                        minimumClock: 0,
                        maximumClock: Cesium.Math.TWO_PI,
                        minimumCone: 0,
                        maximumCone: Cesium.Math.PI_OVER_TWO,
                        material: DOME_COLOR,
                        outline: true,
                        outlineColor: new Cesium.ConstantProperty(DOME_OUTLINE_COLOR),
                        outlineWidth: 1,
                        slicePartitions: 24,
                        stackPartitions: 12,
                    },
                    show: layerVisibility.simulation && categoryVisibility[entityCategory(tracked)] && !hiddenEntityIds.has(p.id)
                });
            } else if (!domeEligible && tracked.domeEntity) {
                viewer.entities.remove(tracked.domeEntity);
                tracked.domeEntity = null;
            }

            if (domeEligible && tracked.domeEntity?.ellipsoid) {
                const domeRadiusM = domeRadiusForEntityKind(entityKind);
                const currentRadii = tracked.domeEntity.ellipsoid.radii.getValue(viewer.clock.currentTime);
                if (!currentRadii || currentRadii.x !== domeRadiusM) {
                    tracked.domeEntity.ellipsoid.radii = new Cesium.Cartesian3(domeRadiusM, domeRadiusM, domeRadiusM);
                }
            }

            tracked.speedKts = staticEntity ? 0 : ecefSpeedKts(vx, vy, vz);

            // Keep RF pulse state in sync if DRM classification changes after
            // the first packet (e.g. initial packet lacked drm metadata).
            if (staticEntity && !Array.isArray(tracked.rfPulses)) {
                tracked.rfPulses = [];
                tracked.rfEmitting = true;
                tracked.rfLastSpawnTime = 0;
            } else if (!staticEntity && Array.isArray(tracked.rfPulses)) {
                removeRfPulses(tracked, viewer);
                tracked.rfPulses = null;
                tracked.rfEmitting = false;
                tracked.rfLastSpawnTime = 0;
            } else if (staticEntity && wasStaticEntity) {
                tracked.rfEmitting = true;
            }

            applyTrackStaleStyling(tracked);
            applySimulationVisibilityToTrack(tracked);
            entitiesChanged = true;
        }
    }

    return { applied: applied || entitiesChanged, entitiesChanged };
}

// ── WebSocket client with automatic reconnect ────────────────────────────────
const WS_URL = appConfig.wsUrl;
let ws = null;
let reconnectTimerId = null;
let connectInFlight = false;

const activeWaypoints = new Map(); // systemId -> Cesium.Entity
const WAYPOINT_SVG = `data:image/svg+xml;charset=utf-8,` + encodeURIComponent(`
<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
  <polygon points="12,2 22,12 12,22 2,12" fill="#ff00ff" stroke="white" stroke-width="2"/>
</svg>
`);

function updateWaypointEntity(wpData) {
    const { systemId, waypoint } = wpData;
    let entity = activeWaypoints.get(systemId);

    if (!waypoint) {
        if (entity) {
            viewer.entities.remove(entity);
            activeWaypoints.delete(systemId);
        }
        return;
    }

    const position = Cesium.Cartesian3.fromRadians(waypoint.lonRad, waypoint.latRad, waypoint.altMeters);

    if (entity) {
        entity.position = position;
    } else {
        entity = viewer.entities.add({
            id: `waypoint-${systemId}`,
            position: position,
            show: layerVisibility.simulation,
            billboard: {
                image: WAYPOINT_SVG,
                verticalOrigin: Cesium.VerticalOrigin.CENTER,
                horizontalOrigin: Cesium.HorizontalOrigin.CENTER,
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
            }
        });
        activeWaypoints.set(systemId, entity);
    }
}

// Hide unconfigured UI components
if (appConfig.derivedUciMappings.platformSystemId) {
    const el = document.getElementById('platform-status-badge');
    if (el) el.style.display = 'flex';
}

function handleUciMessage(messageType, message) {
    if (appConfig.derivedUciMappings.missionId) {
        const msgMissionId = extractUciId(message?.MessageHeader?.MissionID);
        if (msgMissionId !== appConfig.derivedUciMappings.missionId) {
            return false;
        }
    }

    const nextUciUiState = applyUciHealthMessage(uciUiState, messageType, message, appConfig);
    if (nextUciUiState !== uciUiState) {
        uciUiState = nextUciUiState;
        renderUciHealthUi();
        return true;
    }

    if (messageType === 'OperatorNotification') {
        showUciAlertPopup(message);
        return true;
    }

    if (messageType === 'SignalReport') {
        return appendUciSignalReportLog(message);
    }

    if (messageType === 'NavigationReport') {
        const wpData = parseNavigationReportWaypoint(message);
        if (!wpData) {
            return false;
        }
        updateWaypointEntity(wpData);
        return true;
    }

    if (messageType === 'ObservationMeasurementReport') {
        return appendUciIrLog(message);
    }

    console.debug(`[graupel] received UCI ${messageType}; rendering not yet implemented`);
    return false;
}

function applyGraupelPayload(payload) {
    const classified = classifyGraupelPayload(payload);

    if (classified.kind === GRAUPEL_MESSAGE_KINDS.CZML) {
        return applyEntityPacket(classified.payload);
    }

    if (classified.kind === GRAUPEL_MESSAGE_KINDS.UCI) {
        return {
            applied: handleUciMessage(classified.messageType, classified.message),
            entitiesChanged: false,
        };
    }

    console.warn('[graupel] ignored unsupported WebSocket payload:', payload);
    return { applied: false, entitiesChanged: false };
}

function queueReconnect() {
    updateStatus('Reconnecting');
    reconnectTimerId = scheduleSingleReconnect({
        existingTimerId: reconnectTimerId,
        delayMs: SOCKET_RECONNECT_DELAY_MS,
        onReconnect: () => {
            reconnectTimerId = null;
            connectWebSocket();
        },
    });
}

function connectWebSocket() {
    if (!canConnectSocket(ws, connectInFlight)) {
        return;
    }

    reconnectTimerId = clearReconnectTimer(reconnectTimerId);
    connectInFlight = true;
    updateStatus('Connecting');

    let socket;
    try {
        socket = new WebSocket(WS_URL);
    } catch (err) {
        connectInFlight = false;
        console.warn('[graupel] WebSocket creation failed:', err);
        queueReconnect();
        return;
    }

    ws = socket;

    socket.onopen = () => {
        if (socket !== ws) return;

        connectInFlight = false;
        simUiState.connectedAt = Date.now();
        console.log('[graupel] WebSocket connected to', WS_URL);
        updateStatus('Live');
    };

    socket.onmessage = (event) => {
        if (socket !== ws) return;

        try {
            const payload = JSON.parse(event.data);
            const result = applyGraupelPayload(payload);
            if (result.applied) {
                simUiState.packetCount += 1;
                simUiState.lastPacketAt = Date.now();
                if (result.entitiesChanged || simUiState.wsState === 'Stale') {
                    updateSimulationPanel();
                }
            }
        } catch (err) {
            console.warn('[graupel] message handling error:', err);
        }
    };

    socket.onclose = () => {
        if (socket !== ws) return;

        ws = null;
        connectInFlight = false;
        simUiState.connectedAt = null;
        resetUciHealthUi();
        console.log(`[graupel] WebSocket closed, reconnecting in ${SOCKET_RECONNECT_DELAY_MS / 1000}s…`);
        queueReconnect();
    };

    socket.onerror = (err) => {
        if (socket !== ws) return;

        console.warn('[graupel] WebSocket error:', err);
        socket.close();
    };
}

// ── Camera setup and view mode toggle ────────────────────────────────────────
const center = Cesium.Cartesian3.fromDegrees(SIM_CENTER_LON, SIM_CENTER_LAT, 0.0);
const orbitTransform = Cesium.Transforms.eastNorthUpToFixedFrame(center);
const orbitDistance = 100000.0;
const orbitAngleRadians = Cesium.Math.toRadians(20.0);
const orbitHeight = orbitDistance * Math.sin(orbitAngleRadians);
const orbitGroundDistance = orbitDistance * Math.cos(orbitAngleRadians);
const orbitOffset = new Cesium.Cartesian3(0.0, -orbitGroundDistance, orbitHeight);

let viewMode = 'orbit';

const CHASE_ZOOM_MIN = 0.1;   // closest zoom (very tight)
const CHASE_ZOOM_MAX = 10.0;  // farthest zoom (wide shot)
const CHASE_ZOOM_STEP = 1.15; // multiplier per wheel tick

const CHASE_DEFAULT_ZOOM = 3.0; // default: wider view

const chaseCameraState = {
    initialized: false,
    eye: new Cesium.Cartesian3(),
    direction: new Cesium.Cartesian3(1, 0, 0),
    up: new Cesium.Cartesian3(0, 0, 1),
    filteredBoresight: new Cesium.Cartesian3(1, 0, 0),
    zoom: CHASE_DEFAULT_ZOOM,
};

function findOwnshipTrack() {
    for (const [id, tracked] of Object.entries(trackedEntities)) {
        if (isOwnshipCzmlId(id)) return tracked;
    }
    return null;
}

/**
 * Computes the entity's forward direction in ECEF from DIS Euler angles.
 * 
 * DIS IEEE 1278.1 defines entity orientation as ZYX Euler rotations in
 * the geocentric (ECEF) frame:
 *   1. psi   — rotate about ECEF Z (from X toward Y)
 *   2. theta — rotate about new Y  (pitch down from horizontal)
 *   3. phi   — rotate about new X  (roll, unused here)
 *
 * The body X-axis (forward) in ECEF is the first column of R = Rz(psi)·Ry(theta):
 *   [ cos(psi)·cos(theta),  sin(psi)·cos(theta),  -sin(theta) ]
 *
 * We project this onto the local tangent plane for the chase camera heading.
 *
 * @param {number} psiRad - Entity's heading (yaw) in radians.
 * @param {number} thetaRad - Entity's pitch in radians.
 * @param {Cesium.Cartesian3} [result] - Optional scratch object to store the result.
 * @returns {Cesium.Cartesian3} The forward vector in ECEF coordinates.
 */
function entityForwardECEF(psiRad, thetaRad, result) {
    const cosPsi = Math.cos(psiRad), sinPsi = Math.sin(psiRad);
    const cosTheta = Math.cos(thetaRad);
    const sinTheta = Math.sin(thetaRad);
    if (result) {
        result.x = cosPsi * cosTheta;
        result.y = sinPsi * cosTheta;
        result.z = -sinTheta;
        return result;
    }
    return new Cesium.Cartesian3(
        cosPsi * cosTheta,
        sinPsi * cosTheta,
        -sinTheta,
    );
}

const scratchProjShift = new Cesium.Cartesian3();
const scratchProjected = new Cesium.Cartesian3();

// Project an ECEF vector onto the local tangent plane (remove the radial/up
// component) and normalize.  Returns the horizontal heading direction.
function projectToTangentPlane(ecefVec, up, result) {
    const dot = Cesium.Cartesian3.dot(ecefVec, up);
    const projected = Cesium.Cartesian3.subtract(
        ecefVec,
        Cesium.Cartesian3.multiplyByScalar(up, dot, scratchProjShift),
        scratchProjected
    );
    if (Cesium.Cartesian3.magnitudeSquared(projected) < 1e-10) {
        return null; // straight up/down — no horizontal heading
    }
    Cesium.Cartesian3.normalize(projected, projected);
    if (result) {
        return Cesium.Cartesian3.clone(projected, result);
    }
    return Cesium.Cartesian3.clone(projected); // return a clone so it's safely owned by caller
}

function setViewModeButtonAlert(isAlert) {
    const viewModeButton = document.getElementById('viewModeButton');
    if (!viewModeButton) return;
    viewModeButton.style.borderColor = isAlert ? '#ff4444' : '';
    viewModeButton.style.color = isAlert ? '#ff4444' : '';
}

/**
 * Sets the view mode of the main Cesium viewer.
 * @param {'orbit'|'chase'|'free'} mode - The view mode to set.
 */
function setViewMode(mode) {
    viewMode = mode;
    const viewModeButton = document.getElementById('viewModeButton');
    if (viewModeButton) {
        if (mode === 'orbit') viewModeButton.innerText = 'View: Orbit';
        else if (mode === 'chase') viewModeButton.innerText = 'View: Chase';
        else viewModeButton.innerText = 'View: Free';
    }
    // Clear stale warning styling when switching modes; warning is applied
    // only in chase mode when ownship is unavailable.
    setViewModeButtonAlert(false);

    if (mode === 'orbit') {
        viewer.camera.lookAtTransform(orbitTransform, orbitOffset);
        return;
    }

    chaseCameraState.initialized = false;
    chaseCameraState.zoom = CHASE_DEFAULT_ZOOM;
    viewer.camera.lookAtTransform(Cesium.Matrix4.IDENTITY);
    viewer.trackedEntity = undefined;

    if (mode === 'free') {
        viewer.camera.setView({
            destination: Cesium.Cartesian3.fromDegrees(SIM_CENTER_LON, SIM_CENTER_LAT, orbitDistance),
            orientation: {
                heading: 0.0,
                pitch: Cesium.Math.toRadians(-90.0),
                roll: 0.0,
            }
        });
    }
}

viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(SIM_CENTER_LON, SIM_CENTER_LAT, orbitDistance),
    orientation: {
        heading: Cesium.Math.toRadians(0.0),
        pitch: Cesium.Math.toRadians(-20.0),
        roll: 0.0
    },
    duration: 0,
    complete: () => {
        setViewMode('orbit');

        // 1 revolution / 2 minutes
        const rotationRate = Cesium.Math.TWO_PI / 120.0;
        const frameDeltaTracker = createFrameDeltaTracker(performance.now());

viewer.clock.onTick.addEventListener(() => {
            const dt = consumeFrameDelta(frameDeltaTracker, performance.now());
            tickRfPulses(viewer, trackedEntities);

            if (viewMode === 'orbit') {
                const amountToRotate = rotationRate * dt;
                viewer.camera.rotateRight(amountToRotate);
                return;
            }

            if (viewMode === 'free') {
                // In free mode, if a tooltip is pinned, smoothly pan the
                // camera to keep the pinned entity centred.
                if (pinnedTrackedId) {
                    const pinned = trackedEntities[pinnedTrackedId];
                    if (pinned) {
                        const interp = interpolatedTrackLLA(pinned);
                        // Project target onto the ellipsoid surface to match
                        // what pickEllipsoid returns (always altitude 0).
                        // This prevents the altitude difference from slowly
                        // pushing the camera upward each frame.
                        const targetPos = Cesium.Cartesian3.fromDegrees(interp.lon, interp.lat, 0.0, Cesium.Ellipsoid.WGS84, scratchTargetPos);

                        // Compute desired eye position: same range/heading/pitch as
                        // the camera's current offset, but re-centred on the target.
                        const cameraPos = viewer.camera.positionWC;
                        
                        scratchCameraCenter.x = viewer.canvas.clientWidth / 2;
                        scratchCameraCenter.y = viewer.canvas.clientHeight / 2;
                        
                        const currentTarget = viewer.camera.pickEllipsoid(
                            scratchCameraCenter,
                            Cesium.Ellipsoid.WGS84,
                            scratchTarget
                        );

                        if (currentTarget) {
                            Cesium.Cartesian3.subtract(targetPos, currentTarget, scratchDelta);
                            const alpha = smoothingAlpha(dt, 0.3); // smooth tracking
                            Cesium.Cartesian3.multiplyByScalar(scratchDelta, alpha, scratchShift);
                            Cesium.Cartesian3.add(cameraPos, scratchShift, scratchNewPos);
                            viewer.camera.setView({
                                destination: scratchNewPos,
                                orientation: {
                                    heading: viewer.camera.heading,
                                    pitch: viewer.camera.pitch,
                                    roll: viewer.camera.roll,
                                }
                            });
                        }
                    }
                }
                return;
            }

            if (viewMode !== 'chase') {
                return;
            }

            const ownship = findOwnshipTrack();
            if (!ownship) {
                setViewModeButtonAlert(true);
                return;
            }
            setViewModeButtonAlert(false);

            const interp = interpolatedTrackLLA(ownship);
            const ownshipPos = Cesium.Cartesian3.fromDegrees(interp.lon, interp.lat, interp.alt + 12.0, Cesium.Ellipsoid.WGS84, scratchTargetPos);
            const desiredUp = Cesium.Ellipsoid.WGS84.geodeticSurfaceNormal(ownshipPos, scratchUp);

            // Derive heading from DIS Euler angles (ECEF-frame psi/theta),
            // projected onto the local tangent plane.
            const fwd = entityForwardECEF(interp.psi, interp.theta, scratchDesiredDirection);
            
            let boresightHorizontal = projectToTangentPlane(fwd, desiredUp, scratchFwd);
            if (!boresightHorizontal) {
                if (chaseCameraState.initialized) {
                    boresightHorizontal = Cesium.Cartesian3.clone(chaseCameraState.filteredBoresight, scratchFwd);
                } else {
                    scratchFwd.x = 1; scratchFwd.y = 0; scratchFwd.z = 0;
                    boresightHorizontal = scratchFwd;
                }
            }

            const alphaHeading = smoothingAlpha(dt, 1.40); // separate LPF for heading
            const alphaCamera = smoothingAlpha(dt, 0.95);  // stronger overall smoothing

            if (!chaseCameraState.initialized) {
                Cesium.Cartesian3.clone(boresightHorizontal, chaseCameraState.filteredBoresight);
            } else {
                Cesium.Cartesian3.lerp(
                    chaseCameraState.filteredBoresight,
                    boresightHorizontal,
                    alphaHeading,
                    chaseCameraState.filteredBoresight
                );
                Cesium.Cartesian3.normalize(chaseCameraState.filteredBoresight, chaseCameraState.filteredBoresight);
            }

            // Third-person chase camera: farther back, slightly lower pitch (more horizon aligned).
            const chaseDistanceM = 650.0 * chaseCameraState.zoom;
            const chaseHeightM = 120.0 * chaseCameraState.zoom;
            
            Cesium.Cartesian3.multiplyByScalar(chaseCameraState.filteredBoresight, chaseDistanceM, scratchShift);
            Cesium.Cartesian3.subtract(ownshipPos, scratchShift, scratchEye);
            Cesium.Cartesian3.multiplyByScalar(desiredUp, chaseHeightM, scratchShift);
            const desiredEye = Cesium.Cartesian3.add(scratchEye, scratchShift, scratchEye);

            const lookAheadM = 1800.0 * chaseCameraState.zoom;
            Cesium.Cartesian3.multiplyByScalar(chaseCameraState.filteredBoresight, lookAheadM, scratchShift);
            const lookTarget = Cesium.Cartesian3.add(ownshipPos, scratchShift, scratchLookTarget);
            
            Cesium.Cartesian3.multiplyByScalar(desiredUp, 12.0, scratchShift);
            const lookTargetHorizon = Cesium.Cartesian3.add(lookTarget, scratchShift, scratchLookTargetHorizon);
            
            const desiredDirection = Cesium.Cartesian3.subtract(lookTargetHorizon, desiredEye, scratchDesiredDirection);
            Cesium.Cartesian3.normalize(desiredDirection, desiredDirection);

            if (!chaseCameraState.initialized) {
                Cesium.Cartesian3.clone(desiredEye, chaseCameraState.eye);
                Cesium.Cartesian3.clone(desiredDirection, chaseCameraState.direction);
                Cesium.Cartesian3.clone(desiredUp, chaseCameraState.up);
                chaseCameraState.initialized = true;
            } else {
                Cesium.Cartesian3.lerp(chaseCameraState.eye, desiredEye, alphaCamera, chaseCameraState.eye);
                Cesium.Cartesian3.lerp(chaseCameraState.direction, desiredDirection, alphaCamera, chaseCameraState.direction);
                Cesium.Cartesian3.lerp(chaseCameraState.up, desiredUp, alphaCamera, chaseCameraState.up);
                Cesium.Cartesian3.normalize(chaseCameraState.direction, chaseCameraState.direction);
                Cesium.Cartesian3.normalize(chaseCameraState.up, chaseCameraState.up);
            }

            viewer.camera.setView({
                destination: chaseCameraState.eye,
                orientation: {
                    direction: chaseCameraState.direction,
                    up: chaseCameraState.up,
                }
            });
        });

        const viewModeButton = document.getElementById('viewModeButton');
        if (viewModeButton) {
            viewModeButton.addEventListener('click', () => {
                const nextMode = viewMode === 'orbit'
                    ? 'chase'
                    : (viewMode === 'chase' ? 'free' : 'orbit');
                setViewMode(nextMode);
            });
        }

        // Mouse wheel zoom in chase mode — scale chase distance/height.
        // Disable Cesium's default wheel handler in chase mode so it doesn't
        // fight with our zoom.
        viewer.scene.canvas.addEventListener('wheel', (e) => {
            if (viewMode !== 'chase') return;
            e.preventDefault();
            const direction = e.deltaY > 0 ? CHASE_ZOOM_STEP : 1.0 / CHASE_ZOOM_STEP;
            chaseCameraState.zoom = Math.max(CHASE_ZOOM_MIN, Math.min(CHASE_ZOOM_MAX, chaseCameraState.zoom * direction));
        }, { passive: false });

        const fullscreenButton = document.getElementById('fullscreenButton');
        function syncFullscreenIcon() {
            if (!fullscreenButton) return;
            const isFull = Boolean(document.fullscreenElement);
            fullscreenButton.textContent = isFull ? '🡼' : '⛶';
        }
        if (fullscreenButton) {
            fullscreenButton.addEventListener('click', async () => {
                try {
                    if (document.fullscreenElement) {
                        await document.exitFullscreen();
                    } else {
                        await document.documentElement.requestFullscreen();
                    }
                } catch (err) {
                    console.warn('Fullscreen toggle failed:', err);
                }
                syncFullscreenIcon();
            });
            document.addEventListener('fullscreenchange', syncFullscreenIcon);
            syncFullscreenIcon();
        }

        // Ensure pending reconnect timers and sockets are cleaned up when the
        // page is unloaded.
        window.addEventListener('beforeunload', () => {
            reconnectTimerId = clearReconnectTimer(reconnectTimerId);
            if (ws) {
                ws.close();
                ws = null;
            }
            connectInFlight = false;
        });

        // Start WebSocket connection now that the viewer is fully initialised
        connectWebSocket();
    }
});
