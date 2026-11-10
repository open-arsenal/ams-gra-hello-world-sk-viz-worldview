import { v5 as uuidv5 } from 'uuid';

/** Runtime configuration keys exposed on `window.__WORLDVIEW_CONFIG__`. */
const RUNTIME_KEYS = {
  wsUrl: 'WORLDVIEW_WS_URL',
  mapStyleFile: 'WORLDVIEW_MAP_STYLE',
  mapFile: 'WORLDVIEW_MAP_FILE',
  tileUrlTemplate: 'WORLDVIEW_TILE_URL_TEMPLATE',
  glyphUrlTemplate: 'WORLDVIEW_GLYPH_URL_TEMPLATE',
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
  const httpScheme = secureOrigin ? 'https' : 'http';

  return {
    wsUrl: `${wsScheme}://${safeOriginHost}/ws`,
    mapStyleFile: 'world.json',
    mapFile: '/tiledata/world.pmtiles',
    tileUrlTemplate: `${httpScheme}://${safeHost}:21501/world/{z}/{x}/{y}.mvt`,
    glyphUrlTemplate: `${httpScheme}://${safeHost}:21500/fonts/{fontstack}/{range}.pbf`,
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

/** New map settings are exact filenames, not trimmed endpoint overrides. */
function mapSetting(value, fallback, pattern, maxLength) {
  if (value === undefined || value === '') return fallback;
  return typeof value === 'string' && value.length <= maxLength
    && value.trim() === value && pattern.test(value) ? value : null;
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
  const mapFile = mapSetting(runtimeConfig[RUNTIME_KEYS.mapFile], defaults.mapFile,
    /^\/tiledata\/[A-Za-z0-9._-]+\.pmtiles$/, '/tiledata/'.length + 128);
  const mapErrors = [];
  if (mapStyleFile === null) mapErrors.push('invalid-map-style');
  if (mapFile === null) mapErrors.push('invalid-map-file');

  const tileOverride = pickStringValue(runtimeConfig, RUNTIME_KEYS.tileUrlTemplate);
  // An invalid file disables mapping via mapErrors; it never becomes a request path.
  const archiveName = (mapFile ?? defaults.mapFile).slice('/tiledata/'.length, -'.pmtiles'.length);
  const tileBase = new URL(defaults.tileUrlTemplate).origin;
  const tileUrlTemplate = tileOverride ?? `${tileBase}/${archiveName}/{z}/{x}/{y}.mvt`;
  const tileMetadataUrl = !tileOverride && mapFile ? `${tileBase}/${archiveName}/metadata` : null;

  const glyphUrlTemplate = pickStringValue(
    runtimeConfig,
    RUNTIME_KEYS.glyphUrlTemplate,
  ) ?? defaults.glyphUrlTemplate;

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
    mapFile,
    mapErrors,
    tileMetadataUrl,
    tileUrlTemplate,
    glyphUrlTemplate,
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
