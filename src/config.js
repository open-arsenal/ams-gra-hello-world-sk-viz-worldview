import { v5 as uuidv5 } from 'uuid';

/** Runtime configuration keys exposed on `window.__WORLDVIEW_CONFIG__`. */
const RUNTIME_KEYS = {
  wsUrl: 'WORLDVIEW_WS_URL',
  mapStyleFile: 'WORLDVIEW_MAP_STYLE',
  mapSource: 'WORLDVIEW_MAP_SOURCE',
  mapFile: 'WORLDVIEW_MAP_FILE',
  tileUrlTemplate: 'WORLDVIEW_TILE_URL_TEMPLATE',
  ownshipDisEntityId: 'WORLDVIEW_OWNSHIP_DIS_ENTITY_ID',
  simCenterLat: 'WORLDVIEW_SIM_CENTER_LAT',
  simCenterLon: 'WORLDVIEW_SIM_CENTER_LON',
  namespaceUuid: 'WORLDVIEW_NAMESPACE_UUID',
  platformSystemName: 'WORLDVIEW_PLATFORM_SYSTEM_NAME',
  missionName: 'WORLDVIEW_MISSION_NAME',
  entityStaleSeconds: 'WORLDVIEW_ENTITY_STALE_SECONDS',
  entityReapSeconds: 'WORLDVIEW_ENTITY_REAP_SECONDS',
  rayTtlMs: 'WORLDVIEW_RAY_TTL_MS',
  uciHealthStaleSeconds: 'WORLDVIEW_UCI_HEALTH_STALE_SECONDS',
};

/** Build host/protocol-aware defaults for local and deployed environments. */
export function defaultAppConfig(hostname, protocol = 'http:', host) {
  const safeHost = hostname || 'localhost';
  const safeOriginHost = host || safeHost;
  const secureOrigin = protocol === 'https:';
  const wsScheme = secureOrigin ? 'wss' : 'ws';

  return {
    wsUrl: `${wsScheme}://${safeOriginHost}/ws`,
    mapStyleFile: 'world.json',
    mapSource: '/tiledata/world.pmtiles',
    mapFile: '/tiledata/world.pmtiles',
    tileUrlTemplate: null,
    ownshipDisEntityId: 1,
    simCenterLat: 36.0143,
    simCenterLon: -75.6676,
    namespaceUuid: '507e1ce1-1111-4444-8888-507e1ce11111',
    entityStaleSeconds: 5,
    entityReapSeconds: 30,
    rayTtlMs: 500,
    uciHealthStaleSeconds: 15,
  };
}

/** Read runtime overrides injected by the container entrypoint script. */
export function readRuntimeConfig() {
  const cfg = globalThis?.__WORLDVIEW_CONFIG__;
  if (!cfg || typeof cfg !== 'object') return {};
  return cfg;
}

/** Return a trimmed runtime value when present and non-empty. */
export function pickStringValue(runtimeConfig, runtimeKey) {
  const runtimeValue = runtimeConfig?.[runtimeKey];
  if (typeof runtimeValue === 'string' && runtimeValue.trim() !== '') {
    return runtimeValue.trim();
  }

  return null;
}

/** Validate strict style filename settings (no whitespace or path separators). */
function mapSetting(value, fallback, pattern, maxLength) {
  if (value === undefined || value === '') return fallback;
  return typeof value === 'string' && value.length <= maxLength
    && value.trim() === value && pattern.test(value) ? value : null;
}

/**
 * Validate a PMTiles map source accepting either a clean root-relative URL path
 * (e.g. `/tiledata/world.pmtiles`, `/tiledata/regions/us/v4.pmtiles`) or an
 * explicit `http://` / `https://` URL (e.g. S3/GCS hosted `v4.pmtiles`).
 */
function resolveMapSource(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (typeof value !== 'string' || value.length > 2048) return null;
  if (value.trim() !== value || /[\u0000-\u001F\u007F\s]/.test(value)) return null;

  if (/^https?:\/\//i.test(value)) {
    try {
      const parsed = new URL(value);
      return (parsed.protocol === 'http:' || parsed.protocol === 'https:')
        && parsed.hostname
        && !parsed.username
        && !parsed.password
        ? value
        : null;
    } catch {
      return null;
    }
  }

  if (value.startsWith('/') && !value.startsWith('//')) {
    if (value.includes('\\') || /%5c/i.test(value)) return null;
    const normalized = value.replace(/%2f/gi, '/');
    if (normalized.startsWith('//')) return null;
    const segments = normalized.split(/[/?#]/);
    if (segments.some(seg => seg.replace(/%2e/gi, '.') === '..')) return null;
    return value;
  }

  return null;
}

/** Resolve runtime config with validation and built-in fallbacks. */
export function resolveAppConfig(options = {}) {
  const runtimeConfig = options.runtimeConfig ?? readRuntimeConfig();
  const hostname = options.hostname ?? globalThis?.location?.hostname ?? 'localhost';
  const protocol = options.protocol ?? globalThis?.location?.protocol ?? 'http:';
  const host = options.host ?? (options.hostname ? options.hostname : globalThis?.location?.host) ?? hostname;
  const defaults = defaultAppConfig(hostname, protocol, host);

  const wsUrl = pickStringValue(
    runtimeConfig,
    RUNTIME_KEYS.wsUrl,
  ) ?? defaults.wsUrl;

  const mapStyleFile = mapSetting(runtimeConfig[RUNTIME_KEYS.mapStyleFile], defaults.mapStyleFile,
    /^[A-Za-z0-9._-]+\.json$/, 64);
  const rawMapSource = runtimeConfig[RUNTIME_KEYS.mapSource] !== undefined
    && runtimeConfig[RUNTIME_KEYS.mapSource] !== ''
    ? runtimeConfig[RUNTIME_KEYS.mapSource]
    : runtimeConfig[RUNTIME_KEYS.mapFile];
  const mapSource = resolveMapSource(rawMapSource, defaults.mapSource);
  const mapErrors = [];
  if (mapStyleFile === null) mapErrors.push('invalid-map-style');
  if (mapSource === null) mapErrors.push('invalid-map-source');

  const tileOverride = pickStringValue(runtimeConfig, RUNTIME_KEYS.tileUrlTemplate);
  // Explicit HTTP tile templates bypass direct PMTiles range loading.
  // An invalid mapSource disables mapping via mapErrors; it never becomes a request path.
  const tileUrlTemplate = tileOverride ?? defaults.tileUrlTemplate;
  const pmtilesUrl = !tileOverride && mapSource ? mapSource : null;

  const ownshipDisEntityId = parseIntegerWithFallback(
    pickStringValue(runtimeConfig, RUNTIME_KEYS.ownshipDisEntityId),
    defaults.ownshipDisEntityId,
    'WORLDVIEW_OWNSHIP_DIS_ENTITY_ID',
  );

  const simCenterLat = parseBoundedNumberWithFallback(
    pickStringValue(runtimeConfig, RUNTIME_KEYS.simCenterLat),
    defaults.simCenterLat,
    -90,
    90,
    'WORLDVIEW_SIM_CENTER_LAT',
  );

  const simCenterLon = parseBoundedNumberWithFallback(
    pickStringValue(runtimeConfig, RUNTIME_KEYS.simCenterLon),
    defaults.simCenterLon,
    -180,
    180,
    'WORLDVIEW_SIM_CENTER_LON',
  );

  const namespaceUuid = pickStringValue(
    runtimeConfig,
    RUNTIME_KEYS.namespaceUuid,
  ) ?? defaults.namespaceUuid;

  const platformSystemName = pickStringValue(
    runtimeConfig,
    RUNTIME_KEYS.platformSystemName,
  );

  const missionName = pickStringValue(
    runtimeConfig,
    RUNTIME_KEYS.missionName,
  );

  const derivedUciMappings = generateDerivedUciMappings({
    namespaceUuid,
    platformSystemName,
    missionName,
  });

  const entityStaleSeconds = parseBoundedNumberWithFallback(
    pickStringValue(runtimeConfig, RUNTIME_KEYS.entityStaleSeconds),
    defaults.entityStaleSeconds,
    1,
    3600,
    'WORLDVIEW_ENTITY_STALE_SECONDS',
  );

  let entityReapSeconds = parseBoundedNumberWithFallback(
    pickStringValue(runtimeConfig, RUNTIME_KEYS.entityReapSeconds),
    defaults.entityReapSeconds,
    1,
    3600,
    'WORLDVIEW_ENTITY_REAP_SECONDS',
  );
  if (entityReapSeconds <= entityStaleSeconds) {
    const fallbackReap = Math.max(defaults.entityReapSeconds, entityStaleSeconds + 1);
    console.warn(
      `[worldview] invalid WORLDVIEW_ENTITY_REAP_SECONDS=${entityReapSeconds} (must be > WORLDVIEW_ENTITY_STALE_SECONDS=${entityStaleSeconds}); using ${fallbackReap}`,
    );
    entityReapSeconds = fallbackReap;
  }

  const rayTtlMs = parseBoundedNumberWithFallback(
    pickStringValue(runtimeConfig, RUNTIME_KEYS.rayTtlMs),
    defaults.rayTtlMs,
    100,
    60000,
    'WORLDVIEW_RAY_TTL_MS',
  );

  const uciHealthStaleSeconds = parseBoundedNumberWithFallback(
    pickStringValue(runtimeConfig, RUNTIME_KEYS.uciHealthStaleSeconds),
    defaults.uciHealthStaleSeconds,
    1,
    3600,
    'WORLDVIEW_UCI_HEALTH_STALE_SECONDS',
  );

  return {
    wsUrl,
    mapStyleFile,
    mapSource,
    mapFile: mapSource,
    mapErrors,
    pmtilesUrl,
    tileUrlTemplate,
    ownshipDisEntityId,
    simCenterLat,
    simCenterLon,
    namespaceUuid,
    platformSystemName,
    missionName,
    derivedUciMappings,
    entityStaleSeconds,
    entityReapSeconds,
    rayTtlMs,
    uciHealthStaleSeconds,
  };
}

/** Parse an integer option or fall back with a warning. */
export function parseIntegerWithFallback(value, fallback, keyName) {
  if (value == null) return fallback;

  const normalized = String(value).trim();
  if (!/^[+-]?\d+$/.test(normalized)) {
    console.warn(`[worldview] invalid ${keyName}=${JSON.stringify(value)}; using default ${fallback}`);
    return fallback;
  }

  const parsed = Number.parseInt(normalized, 10);
  if (Number.isFinite(parsed)) return parsed;

  console.warn(`[worldview] invalid ${keyName}=${JSON.stringify(value)}; using default ${fallback}`);
  return fallback;
}

/** Parse a bounded number option or fall back with a warning. */
export function parseBoundedNumberWithFallback(value, fallback, min, max, keyName) {
  if (value == null) return fallback;
  const parsed = Number(value);
  if (Number.isFinite(parsed) && parsed >= min && parsed <= max) {
    return parsed;
  }
  console.warn(`[worldview] invalid ${keyName}=${JSON.stringify(value)}; using default ${fallback}`);
  return fallback;
}

/** Generate UUIDv5 derivations based on the configured namespace and inputs. */
export function generateDerivedUciMappings(options) {
  const { namespaceUuid, platformSystemName, missionName } = options;
  const mappings = {
    platformSystemId: null,
    missionId: null,
  };

  if (!namespaceUuid) return mappings;

  try {
    if (platformSystemName) {
      mappings.platformSystemId = uuidv5(platformSystemName, namespaceUuid);
    }
    if (missionName) {
      mappings.missionId = uuidv5(missionName, namespaceUuid);
    }
  } catch (error) {
    console.error('[worldview] Error deriving UUID mappings:', error);
  }

  return mappings;
}
