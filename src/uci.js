export const GRAUPEL_MESSAGE_KINDS = Object.freeze({
    CZML: 'czml',
    UCI: 'uci',
    UNKNOWN: 'unknown',
});

export const RECOGNIZED_UCI_ROOTS = Object.freeze([
    'SystemStatus',
    'SubsystemStatus',
    'ServiceStatus',
    'OperatorNotification',
    'SignalReport',
    'ESM_Activity',
    'PO_Activity',
    'ObservationMeasurementReport',
    'NavigationReport',
]);

export const UCI_HEALTH_LEVELS = Object.freeze({
    UNKNOWN: 'unknown',
    GREEN: 'green',
    YELLOW: 'yellow',
    RED: 'red',
});

export const OFFLINE_UCI_PLATFORM_HEALTH = Object.freeze({
    state: null,
    stateLabel: 'Offline',
    healthLevel: UCI_HEALTH_LEVELS.RED,
});

export const MAX_UCI_SUBSYSTEM_ROWS = 50;
export const MAX_UCI_SERVICE_ROWS = 50;
export const MAX_UCI_ALERT_POPUPS = 3;
export const UCI_ALERT_POPUP_TTL_MS = 5000;
export const UCI_HEALTH_STALE_AFTER_MS = 15000;
export const MAX_UCI_EW_LOG_ENTRIES = 100;
export const MAX_UCI_IR_LOG_ENTRIES = 100;
export const MAX_ACTIVE_BEARING_RAYS = 32;
export const MAX_OBSERVATION_REPORT_AGE_MS = 5000;
export const DEFAULT_IR_RAY_MIN_INTERVAL_MS = 1000;
export const DEFAULT_IR_RAY_MIN_ANGLE_RAD = (0.25 * Math.PI) / 180.0;
export const DEFAULT_IR_RAY_MAX_PER_INTERVAL = 8;

const RECOGNIZED_UCI_ROOT_SET = new Set(RECOGNIZED_UCI_ROOTS);

const SYSTEM_STATE_HEALTH = Object.freeze({
    OPERATIONAL: UCI_HEALTH_LEVELS.GREEN,
    UNAVAILABLE: UCI_HEALTH_LEVELS.YELLOW,
    DEGRADED: UCI_HEALTH_LEVELS.YELLOW,
    FAILED: UCI_HEALTH_LEVELS.RED,
    INACTIVE: UCI_HEALTH_LEVELS.UNKNOWN,
});

const SUBSYSTEM_STATE_HEALTH = Object.freeze({
    UNKNOWN: UCI_HEALTH_LEVELS.UNKNOWN,
    NOT_INSTALLED: UCI_HEALTH_LEVELS.RED,
    OFF: UCI_HEALTH_LEVELS.RED,
    PRE_INITIALIZATION: UCI_HEALTH_LEVELS.YELLOW,
    INITIALIZATION: UCI_HEALTH_LEVELS.YELLOW,
    STANDBY: UCI_HEALTH_LEVELS.YELLOW,
    OPERATE: UCI_HEALTH_LEVELS.GREEN,
    OPERATE_RX_ONLY: UCI_HEALTH_LEVELS.GREEN,
    OPERATE_TX_ONLY: UCI_HEALTH_LEVELS.GREEN,
    MAINTENANCE: UCI_HEALTH_LEVELS.YELLOW,
    CALIBRATION: UCI_HEALTH_LEVELS.YELLOW,
    INITIATED_BIT: UCI_HEALTH_LEVELS.YELLOW,
    SHUTDOWN: UCI_HEALTH_LEVELS.RED,
    DEGRADED: UCI_HEALTH_LEVELS.YELLOW,
});

const SERVICE_STATE_HEALTH = Object.freeze({
    UNKNOWN: UCI_HEALTH_LEVELS.UNKNOWN,
    NORMAL: UCI_HEALTH_LEVELS.GREEN,
    OFF: UCI_HEALTH_LEVELS.RED,
    INITIALIZATION: UCI_HEALTH_LEVELS.YELLOW,
    STANDBY: UCI_HEALTH_LEVELS.YELLOW,
    OPERATE: UCI_HEALTH_LEVELS.GREEN,
    OPERATE_RX_ONLY: UCI_HEALTH_LEVELS.GREEN,
    OPERATE_TX_ONLY: UCI_HEALTH_LEVELS.GREEN,
    MAINTENANCE: UCI_HEALTH_LEVELS.YELLOW,
    SHUTDOWN: UCI_HEALTH_LEVELS.RED,
    DEGRADED: UCI_HEALTH_LEVELS.YELLOW,
});

/** Return true when a root key is one of the UCI messages Worldview accepts. */
export function isRecognizedUciRoot(rootKey) {
    return RECOGNIZED_UCI_ROOT_SET.has(rootKey);
}

/** Classify a parsed Graupel WebSocket payload for CZML or UCI routing. */
export function classifyGraupelPayload(payload) {
    if (Array.isArray(payload)) {
        return { kind: GRAUPEL_MESSAGE_KINDS.CZML, payload };
    }

    if (!payload || typeof payload !== 'object') {
        return { kind: GRAUPEL_MESSAGE_KINDS.UNKNOWN, payload };
    }

    if (Object.prototype.hasOwnProperty.call(payload, 'id')) {
        return { kind: GRAUPEL_MESSAGE_KINDS.CZML, payload };
    }

    const uciRoots = Object.keys(payload).filter(isRecognizedUciRoot);
    if (uciRoots.length === 1) {
        const messageType = uciRoots[0];
        return {
            kind: GRAUPEL_MESSAGE_KINDS.UCI,
            messageType,
            message: payload[messageType],
            payload,
        };
    }

    return { kind: GRAUPEL_MESSAGE_KINDS.UNKNOWN, payload };
}


function normalizedUciEnum(value) {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim().toUpperCase()
        : null;
}

function displayLabelForUciEnum(value, fallback = 'Unknown') {
    const normalized = normalizedUciEnum(value);
    if (!normalized) return fallback;

    return normalized
        .toLowerCase()
        .split('_')
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
}

function healthLevelForState(mapping, state) {
    const normalized = normalizedUciEnum(state);
    return mapping[normalized] ?? UCI_HEALTH_LEVELS.UNKNOWN;
}

function stringOrNull(value) {
    return typeof value === 'string' && value.trim() !== ''
        ? value.trim()
        : null;
}

function numberOrNull(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function extractUciId(idValue) {
    if (typeof idValue === 'string') return stringOrNull(idValue);
    if (!idValue || typeof idValue !== 'object') return null;

    return stringOrNull(idValue.UUID)
        ?? stringOrNull(idValue.DescriptiveLabel)
        ?? stringOrNull(idValue.ID)
        ?? null;
}

function compactId(id) {
    if (!id) return 'unknown';
    return id.length > 12 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id;
}

function formatScalar(value, unit = '') {
    const number = numberOrNull(value);
    if (number !== null) {
        const formatted = Number.isInteger(number)
            ? String(number)
            : String(Number(number.toFixed(3)));
        return `${formatted}${unit}`;
    }

    const text = stringOrNull(value);
    return text ? `${text}${unit}` : null;
}

function pushMetric(metrics, label, value, unit = '') {
    const formatted = formatScalar(value, unit);
    if (formatted) metrics.push(`${label} ${formatted}`);
}

function normalizeSignalList(signalValue) {
    if (Array.isArray(signalValue)) return signalValue;
    return signalValue && typeof signalValue === 'object' ? [signalValue] : [];
}

function extractSignalParametricSummary(signal) {
    const metrics = [];
    const parametrics = signal?.Parametrics;
    const frequency = parametrics?.Frequency;
    const pri = parametrics?.PRI;
    const pulseWidth = parametrics?.PulseWidth;

    pushMetric(metrics, 'Freq avg', frequency?.FrequencyAverage, ' Hz');
    pushMetric(metrics, 'Freq last', frequency?.FrequencyLast, ' Hz');
    pushMetric(metrics, 'Freq min', frequency?.FrequencyMin, ' Hz');
    pushMetric(metrics, 'Freq max', frequency?.FrequencyMax, ' Hz');
    pushMetric(metrics, 'PRI avg', pri?.PRI_Average, ' s');
    pushMetric(metrics, 'PRI last', pri?.PRI_Last, ' s');
    pushMetric(metrics, 'PW avg', pulseWidth?.PulseWidthAverage, ' s');
    pushMetric(metrics, 'PRF', parametrics?.PulseRepetitionFrequency, ' Hz');
    pushMetric(metrics, 'SNR', parametrics?.SignalNoiseRatio, ' dB');

    const modulation = Array.isArray(signal?.Modulation)
        ? signal.Modulation.map(displayLabelForUciEnum).join(', ')
        : null;
    if (modulation) metrics.push(`Mod ${modulation}`);

    return metrics;
}

/** Extract display health from a UCI SystemStatus message body. */
export function parseSystemStatusHealth(message, config = {}) {
    const messageData = message?.MessageData;
    const systemId = messageData?.SystemID;
    const uuid = typeof systemId?.UUID === 'string' && systemId.UUID.trim() !== ''
        ? systemId.UUID.trim()
        : null;
    const state = normalizedUciEnum(messageData?.SystemState);

    let mappedName = uuid ?? 'Unknown platform';
    if (config?.derivedUciMappings && uuid && uuid === config.derivedUciMappings.platformSystemId) {
        mappedName = 'Platform';
    }

    const headerMode = normalizedUciEnum(message?.MessageHeader?.Mode) || 'UNKNOWN';

    return {
        id: uuid ?? 'unknown-platform',
        name: mappedName,
        mode: headerMode,
        state,
        stateLabel: displayLabelForUciEnum(state),
        healthLevel: healthLevelForState(SYSTEM_STATE_HEALTH, state),
    };
}

/** Extract display health from a UCI SubsystemStatus message body. */
export function parseSubsystemStatusHealth(message) {
    const messageData = message?.MessageData;
    const subsystemId = messageData?.SubsystemID;
    const uuid = typeof subsystemId?.UUID === 'string' && subsystemId.UUID.trim() !== ''
        ? subsystemId.UUID.trim()
        : null;
    const descLabel = typeof subsystemId?.DescriptiveLabel === 'string' && subsystemId.DescriptiveLabel.trim() !== ''
        ? subsystemId.DescriptiveLabel.trim()
        : null;
    const state = normalizedUciEnum(messageData?.SubsystemState);

    const name = descLabel ?? (uuid ? `Subsystem ${compactId(uuid)}` : 'Unknown subsystem');

    const headerMode = normalizedUciEnum(message?.MessageHeader?.Mode) || 'UNKNOWN';

    return {
        id: uuid ?? 'unknown-subsystem',
        name,
        mode: headerMode,
        state,
        stateLabel: displayLabelForUciEnum(state),
        healthLevel: healthLevelForState(SUBSYSTEM_STATE_HEALTH, state),
    };
}

/** Extract display health from a UCI ServiceStatus message body. */
export function parseServiceStatusHealth(message) {
    const messageData = message?.MessageData;
    const serviceId = messageData?.ServiceID;
    const uuid = typeof serviceId?.UUID === 'string' && serviceId.UUID.trim() !== ''
        ? serviceId.UUID.trim()
        : null;
    const descLabel = typeof serviceId?.DescriptiveLabel === 'string' && serviceId.DescriptiveLabel.trim() !== ''
        ? serviceId.DescriptiveLabel.trim()
        : null;
    const state = normalizedUciEnum(messageData?.ServiceState);

    const name = descLabel ?? (uuid ? `Service ${compactId(uuid)}` : 'Unknown service');

    const headerMode = normalizedUciEnum(message?.MessageHeader?.Mode) || 'UNKNOWN';

    return {
        id: uuid ?? 'unknown-service',
        name,
        mode: headerMode,
        state,
        stateLabel: displayLabelForUciEnum(state),
        healthLevel: healthLevelForState(SERVICE_STATE_HEALTH, state),
    };
}

/** Create the default UCI health state used before data arrives or after disconnect. */
export function createOfflineUciHealthState() {
    return {
        platform: OFFLINE_UCI_PLATFORM_HEALTH,
        platformUpdatedAtMs: null,
        subsystems: new Map(),
        subsystemUpdatedAtMs: new Map(),
        services: new Map(),
        serviceUpdatedAtMs: new Map(),
    };
}

/** Extract a transient alert summary from a UCI OperatorNotification body. */
export function parseOperatorNotificationAlert(message) {
    const messageData = message?.MessageData;
    const severity = normalizedUciEnum(messageData?.Severity);
    const category = normalizedUciEnum(messageData?.Category);
    const title = stringOrNull(messageData?.Title) ?? 'Operator notification';
    const details = stringOrNull(messageData?.Details);

    const headerMode = normalizedUciEnum(message?.MessageHeader?.Mode) || 'UNKNOWN';

    return {
        id: extractUciId(messageData?.OperatorNotificationID) ?? 'unknown-operator-notification',
        mode: headerMode,
        title,
        details,
        category,
        categoryLabel: displayLabelForUciEnum(category),
        severity,
        severityLabel: displayLabelForUciEnum(severity),
        severityLevel: ['INFORMATIONAL', 'ADVISORY', 'CAUTION', 'WARNING'].includes(severity)
            ? severity.toLowerCase()
            : 'unknown',
        occurrenceTimestamp: stringOrNull(messageData?.OccurrenceTimestamp),
    };
}

/** Extract waypoint data from a UCI NavigationReport body. */
export function parseNavigationReportWaypoint(message) {
    const messageData = message?.MessageData;
    const systemId = extractUciId(messageData?.SystemID);
    const waypoint = messageData?.CurrentWaypoint;

    if (!systemId) return null;

    if (!waypoint || typeof waypoint.Latitude !== 'number' || typeof waypoint.Longitude !== 'number') {
        return { systemId, waypoint: null };
    }

    return {
        systemId,
        waypoint: {
            latRad: waypoint.Latitude,
            lonRad: waypoint.Longitude,
            altMeters: waypoint.Altitude ?? 0,
        },
    };
}

/** Extract a displayable EW log summary from a UCI SignalReport body. */
export function parseSignalReportLogEntry(message) {
    const messageData = message?.MessageData;
    const reportId = extractUciId(messageData?.SignalReportID);
    const headerMode = normalizedUciEnum(message?.MessageHeader?.Mode) || 'UNKNOWN';
    const signals = normalizeSignalList(messageData?.Signal).map((signal, index) => {
        const state = normalizedUciEnum(signal?.SignalState);
        const signalId = extractUciId(signal?.SignalID);
        return {
            id: signalId ?? `signal-${index + 1}`,
            idLabel: compactId(signalId),
            state,
            stateLabel: displayLabelForUciEnum(state),
            initialDetectionTimestamp: stringOrNull(signal?.InitialDetectionTimestamp),
            latestDetectionTimestamp: stringOrNull(signal?.LatestDetectionTimestamp),
            localTrackIdentifier: extractUciId(signal?.LocalTrackIdentifier),
            parametrics: extractSignalParametricSummary(signal),
        };
    });
    const firstSignal = signals[0];
    const timestamp = firstSignal?.latestDetectionTimestamp
        ?? firstSignal?.initialDetectionTimestamp
        ?? stringOrNull(message?.MessageHeader?.Timestamp)
        ?? null;
    const signalCountLabel = `${signals.length} signal${signals.length === 1 ? '' : 's'}`;
    const primaryText = firstSignal
        ? `${firstSignal.stateLabel} signal ${firstSignal.idLabel}`
        : `Signal report ${compactId(reportId)}`;
    const detailParts = [
        `Report ${compactId(reportId)}`,
        signalCountLabel,
        timestamp ? `Time ${timestamp}` : null,
        firstSignal?.parametrics?.length ? firstSignal.parametrics.join(' • ') : null,
    ].filter(Boolean);

    return {
        id: reportId ?? 'unknown-signal-report',
        mode: headerMode,
        reportId,
        reportLabel: compactId(reportId),
        timestamp,
        signalCount: signals.length,
        signals,
        primaryText,
        detailText: detailParts.join(' • '),
    };
}

/** Append a SignalReport to bounded EW log state, deduplicating by reportId. */
export function applyUciEwLogMessage(entries, message) {
    const parsed = parseSignalReportLogEntry(message);
    const base = Array.isArray(entries) ? entries : [];
    if (parsed.reportId && base.some((item) => item.reportId === parsed.reportId)) {
        return base;
    }
    return [...base, parsed].slice(-MAX_UCI_EW_LOG_ENTRIES);
}

/** Extract a displayable IR log summary from a UCI ObservationMeasurementReport body. */
export function parseObservationMeasurementReportLogEntry(message) {
    const messageData = message?.MessageData;
    const systemId = extractUciId(message?.MessageHeader?.SystemID);
    const reportId = extractUciId(messageData?.ObservationMeasurementReportID);
    const timestamp = stringOrNull(message?.MessageHeader?.Timestamp) ?? null;
    const headerMode = normalizedUciEnum(message?.MessageHeader?.Mode) || 'UNKNOWN';

    const measurements = [];
    const observations = Array.isArray(messageData?.ObservationMeasurement)
        ? messageData.ObservationMeasurement
        : (messageData?.ObservationMeasurement ? [messageData.ObservationMeasurement] : []);

    for (const obs of observations) {
        const measList = Array.isArray(obs?.Measurements) ? obs.Measurements : (obs?.Measurements ? [obs.Measurements] : []);
        for (const m of measList) {
            const losAzEl = m?.MeasurementKinematics?.LOS_AzEl;
            const los = losAzEl?.Measurement?.LineOfSight;
            if (los) {
                measurements.push({
                    measurementId: extractUciId(m?.MeasurementID),
                    azimuth: numberOrNull(los.Azimuth),
                    elevation: numberOrNull(los.Elevation),
                    reference: normalizedUciEnum(losAzEl?.Reference),
                });
            }
        }
    }

    const primaryText = `IR Detection ${compactId(reportId)}`;
    const details = [];
    if (systemId) details.push(`Sensor ${compactId(systemId)}`);
    details.push(`${measurements.length} measurement${measurements.length === 1 ? '' : 's'}`);
    if (timestamp) details.push(`Time ${timestamp}`);
    if (measurements.length > 0 && measurements[0].azimuth != null) {
        const azDeg = (measurements[0].azimuth * 180 / Math.PI).toFixed(1);
        const elStr = measurements[0].elevation != null ? ` / El ${(measurements[0].elevation * 180 / Math.PI).toFixed(1)}°` : '';
        details.push(`Az ${azDeg}°${elStr}`);
    }

    return {
        id: reportId ?? 'unknown-obs-report',
        mode: headerMode,
        systemId,
        reportId,
        timestamp,
        measurements,
        primaryText,
        detailText: details.join(' • '),
    };
}

/** Append an ObservationMeasurementReport to bounded IR log state, deduplicating by reportId. */
export function applyUciIrLogMessage(entries, message) {
    const parsed = parseObservationMeasurementReportLogEntry(message);
    const base = Array.isArray(entries) ? entries : [];
    if (parsed.reportId && base.some((item) => item.reportId === parsed.reportId)) {
        return base;
    }
    return [...base, parsed].slice(-MAX_UCI_IR_LOG_ENTRIES);
}

/** Return true when an ObservationMeasurementReport is fresh enough for live bearing-ray animation. */
export function isFreshObservationReport(
    entry,
    nowMs = Date.now(),
    maxAgeMs = MAX_OBSERVATION_REPORT_AGE_MS,
) {
    if (!entry || !Array.isArray(entry.measurements) || entry.measurements.length === 0) {
        return false;
    }
    if (!entry.timestamp) {
        return true;
    }
    const parsedMs = Date.parse(entry.timestamp);
    if (!Number.isFinite(parsedMs) || !Number.isFinite(nowMs)) {
        return true;
    }
    const thresholdMs = Number.isFinite(maxAgeMs) && maxAgeMs > 0
        ? maxAgeMs
        : MAX_OBSERVATION_REPORT_AGE_MS;
    return nowMs - parsedMs <= thresholdMs;
}

/** Create a stateful rate limiter for IR bearing-ray rendering across angular sectors and bursts. */
export function createIrBearingRayLimiter({
    minIntervalMs = DEFAULT_IR_RAY_MIN_INTERVAL_MS,
    minAngleRad = DEFAULT_IR_RAY_MIN_ANGLE_RAD,
    maxRaysPerInterval = DEFAULT_IR_RAY_MAX_PER_INTERVAL,
} = {}) {
    const sectorLastRenderedMs = new Map();
    const recentRenderTimestampsMs = [];
    const twoPi = 2.0 * Math.PI;
    const intervalMs = Number.isFinite(minIntervalMs) && minIntervalMs > 0
        ? minIntervalMs
        : DEFAULT_IR_RAY_MIN_INTERVAL_MS;
    const stepRad = Number.isFinite(minAngleRad) && minAngleRad > 0
        ? minAngleRad
        : DEFAULT_IR_RAY_MIN_ANGLE_RAD;
    const maxPerInterval = Number.isFinite(maxRaysPerInterval) && maxRaysPerInterval >= 1
        ? Math.floor(maxRaysPerInterval)
        : DEFAULT_IR_RAY_MAX_PER_INTERVAL;
    const fullTurnBuckets = Math.max(1, Math.round(twoPi / stepRad));

    return {
        allow(azimuth, elevation, nowMs) {
            if (!Number.isFinite(azimuth) || !Number.isFinite(elevation) || !Number.isFinite(nowMs)) {
                return false;
            }

            while (
                recentRenderTimestampsMs.length > 0
                && nowMs - recentRenderTimestampsMs[0] >= intervalMs
            ) {
                recentRenderTimestampsMs.shift();
            }
            if (recentRenderTimestampsMs.length >= maxPerInterval) {
                return false;
            }

            const normAz = ((azimuth % twoPi) + twoPi) % twoPi;
            const azBucket = Math.round(normAz / stepRad) % fullTurnBuckets;
            const elBucket = Math.round(elevation / stepRad);
            const sectorKey = `${azBucket}:${elBucket}`;
            const prevSectorMs = sectorLastRenderedMs.get(sectorKey);
            if (prevSectorMs != null && nowMs - prevSectorMs < intervalMs) {
                return false;
            }

            sectorLastRenderedMs.delete(sectorKey);
            sectorLastRenderedMs.set(sectorKey, nowMs);
            if (sectorLastRenderedMs.size > 256) {
                const oldestKey = sectorLastRenderedMs.keys().next().value;
                sectorLastRenderedMs.delete(oldestKey);
            }
            recentRenderTimestampsMs.push(nowMs);
            return true;
        },
        reset() {
            sectorLastRenderedMs.clear();
            recentRenderTimestampsMs.length = 0;
        },
    };
}

/** Apply a UCI health message to immutable display state. */
export function applyUciHealthMessage(state, messageType, message, config = {}, nowMs = Date.now()) {
    if (messageType === 'SystemStatus') {
        const platform = parseSystemStatusHealth(message, config);
        
        // Strictly match the configured platform UUID. If dynamic mappings are omitted
        // or the incoming UUID does not match, ignore the message to prevent rogue rendering.
        const expectedPlatformId = config?.derivedUciMappings?.platformSystemId ?? null;
        if (platform.id !== expectedPlatformId) {
            return state;
        }
        
        return {
            ...state,
            platform,
            platformUpdatedAtMs: nowMs,
        };
    }

    if (messageType === 'SubsystemStatus') {
        const subsystem = parseSubsystemStatusHealth(message);

        const subsystems = new Map(state?.subsystems ?? []);
        const subsystemUpdatedAtMs = new Map(state?.subsystemUpdatedAtMs ?? []);
        subsystems.delete(subsystem.id);
        subsystemUpdatedAtMs.delete(subsystem.id);
        subsystems.set(subsystem.id, subsystem);
        subsystemUpdatedAtMs.set(subsystem.id, nowMs);
        while (subsystems.size > MAX_UCI_SUBSYSTEM_ROWS) {
            const oldestId = subsystems.keys().next().value;
            subsystems.delete(oldestId);
            subsystemUpdatedAtMs.delete(oldestId);
        }
        return {
            ...state,
            subsystems,
            subsystemUpdatedAtMs,
        };
    }

    if (messageType === 'ServiceStatus') {
        const service = parseServiceStatusHealth(message);

        const services = new Map(state?.services ?? []);
        const serviceUpdatedAtMs = new Map(state?.serviceUpdatedAtMs ?? []);
        services.delete(service.id);
        serviceUpdatedAtMs.delete(service.id);
        services.set(service.id, service);
        serviceUpdatedAtMs.set(service.id, nowMs);
        while (services.size > MAX_UCI_SERVICE_ROWS) {
            const oldestId = services.keys().next().value;
            services.delete(oldestId);
            serviceUpdatedAtMs.delete(oldestId);
        }
        return {
            ...state,
            services,
            serviceUpdatedAtMs,
        };
    }

    return state;
}

/** Transition UCI platform, subsystem, and service health rows to Stale when producers stop reporting. */
export function expireStaleUciHealthState(
    state,
    nowMs = Date.now(),
    staleAfterMs = UCI_HEALTH_STALE_AFTER_MS,
) {
    if (!state || !Number.isFinite(nowMs) || !Number.isFinite(staleAfterMs) || staleAfterMs <= 0) {
        return state;
    }

    let changed = false;
    let nextPlatform = state.platform;
    if (
        state.platformUpdatedAtMs != null
        && nowMs - state.platformUpdatedAtMs >= staleAfterMs
        && state.platform?.stateLabel !== 'Stale'
        && state.platform?.stateLabel !== 'Offline'
    ) {
        nextPlatform = {
            ...state.platform,
            state: 'STALE',
            stateLabel: 'Stale',
            healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
        };
        changed = true;
    }

    let nextSubsystems = state.subsystems;
    if (state.subsystems instanceof Map && state.subsystemUpdatedAtMs instanceof Map) {
        for (const [id, item] of state.subsystems.entries()) {
            const updatedAt = state.subsystemUpdatedAtMs.get(id);
            if (updatedAt != null && nowMs - updatedAt >= staleAfterMs && item.stateLabel !== 'Stale') {
                if (nextSubsystems === state.subsystems) {
                    nextSubsystems = new Map(state.subsystems);
                }
                nextSubsystems.set(id, {
                    ...item,
                    state: 'STALE',
                    stateLabel: 'Stale',
                    healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
                });
                changed = true;
            }
        }
    }

    let nextServices = state.services;
    if (state.services instanceof Map && state.serviceUpdatedAtMs instanceof Map) {
        for (const [id, item] of state.services.entries()) {
            const updatedAt = state.serviceUpdatedAtMs.get(id);
            if (updatedAt != null && nowMs - updatedAt >= staleAfterMs && item.stateLabel !== 'Stale') {
                if (nextServices === state.services) {
                    nextServices = new Map(state.services);
                }
                nextServices.set(id, {
                    ...item,
                    state: 'STALE',
                    stateLabel: 'Stale',
                    healthLevel: UCI_HEALTH_LEVELS.UNKNOWN,
                });
                changed = true;
            }
        }
    }

    if (!changed) return state;

    return {
        ...state,
        platform: nextPlatform,
        subsystems: nextSubsystems,
        services: nextServices,
    };
}
