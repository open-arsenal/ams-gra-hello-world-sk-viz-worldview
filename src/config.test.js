import { describe, expect, it, vi, afterEach } from 'vitest';

import {
  defaultAppConfig,
  parseBoundedNumberWithFallback,
  parseIntegerWithFallback,
  resolveAppConfig,
} from './config.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('config defaults', () => {
  it('derives hostname-based defaults for HTTP origins', () => {
    const defaults = defaultAppConfig('demo-host', 'http:');
    expect(defaults.wsUrl).toBe('ws://demo-host/ws');
    expect(defaults.tileUrlTemplate).toBe('http://demo-host:21501/world/{z}/{x}/{y}.mvt');
    expect(defaults.glyphUrlTemplate).toBe('http://demo-host:21500/fonts/{fontstack}/{range}.pbf');
    expect(defaults.ownshipDisEntityId).toBe(1);
    expect(defaults.simCenterLat).toBeTypeOf('number');
    expect(defaults.simCenterLon).toBeTypeOf('number');
  });

  it('derives hostname-based defaults for HTTPS origins', () => {
    const defaults = defaultAppConfig('secure-host', 'https:');
    expect(defaults.wsUrl).toBe('wss://secure-host/ws');
    expect(defaults.tileUrlTemplate).toBe('https://secure-host:21501/world/{z}/{x}/{y}.mvt');
    expect(defaults.glyphUrlTemplate).toBe('https://secure-host:21500/fonts/{fontstack}/{range}.pbf');
    expect(defaults.ownshipDisEntityId).toBe(1);
    expect(defaults.simCenterLat).toBeTypeOf('number');
    expect(defaults.simCenterLon).toBeTypeOf('number');
  });

  it('preserves origin port in same-origin /ws WebSocket defaults', () => {
    const httpDefaults = defaultAppConfig('demo-host', 'http:', 'demo-host:21500');
    expect(httpDefaults.wsUrl).toBe('ws://demo-host:21500/ws');

    const httpsConfig = resolveAppConfig({
      runtimeConfig: {},
      hostname: 'secure-host',
      host: 'secure-host:8443',
      protocol: 'https:',
    });
    expect(httpsConfig.wsUrl).toBe('wss://secure-host:8443/ws');
  });

  it('uses built-in defaults when no overrides exist', () => {
    const config = resolveAppConfig({
      runtimeConfig: {},
      hostname: 'fallback-host',
      protocol: 'http:',
    });
    
    const expected = defaultAppConfig('fallback-host', 'http:');

    expect(config.wsUrl).toBe(expected.wsUrl);
    expect(config.tileUrlTemplate).toBe(expected.tileUrlTemplate);
    expect(config.glyphUrlTemplate).toBe(expected.glyphUrlTemplate);
    expect(config.ownshipDisEntityId).toBe(expected.ownshipDisEntityId);
    expect(config.simCenterLat).toBe(expected.simCenterLat);
    expect(config.simCenterLon).toBe(expected.simCenterLon);
    expect(config.entityStaleSeconds).toBe(5);
    expect(config.entityReapSeconds).toBe(30);
    expect(config.rayTtlMs).toBe(500);
    expect(config.uciHealthStaleSeconds).toBe(15);
  });

  it('uses secure built-in defaults when origin protocol is HTTPS', () => {
    const config = resolveAppConfig({
      runtimeConfig: {},
      hostname: 'secure-fallback-host',
      protocol: 'https:',
    });

    const expected = defaultAppConfig('secure-fallback-host', 'https:');

    expect(config.wsUrl).toBe(expected.wsUrl);
    expect(config.tileUrlTemplate).toBe(expected.tileUrlTemplate);
    expect(config.glyphUrlTemplate).toBe(expected.glyphUrlTemplate);
  });
});

describe('config override precedence', () => {
  it('applies runtime-injected endpoint and numeric overrides', () => {
    const config = resolveAppConfig({
      hostname: 'host-a',
      runtimeConfig: {
        WORLDVIEW_WS_URL: 'ws://runtime:9000',
        WORLDVIEW_TILE_URL_TEMPLATE: 'http://runtime:3100/v4/{z}/{x}/{y}.mvt',
        WORLDVIEW_GLYPH_URL_TEMPLATE: 'http://runtime:3200/fonts/{fontstack}/{range}.pbf',
        WORLDVIEW_OWNSHIP_DIS_ENTITY_ID: '42',
        WORLDVIEW_SIM_CENTER_LAT: '40.0',
        WORLDVIEW_SIM_CENTER_LON: '-105.0',
        WORLDVIEW_NAMESPACE_UUID: '123e4567-e89b-12d3-a456-426614174000',
        WORLDVIEW_PLATFORM_SYSTEM_NAME: 'Platform A',
        WORLDVIEW_MISSION_NAME: 'Scenario1',
      },
    });

    expect(config.wsUrl).toBe('ws://runtime:9000');
    expect(config.tileUrlTemplate).toBe('http://runtime:3100/v4/{z}/{x}/{y}.mvt');
    expect(config.glyphUrlTemplate).toBe('http://runtime:3200/fonts/{fontstack}/{range}.pbf');
    expect(config.ownshipDisEntityId).toBe(42);
    expect(config.simCenterLat).toBe(40.0);
    expect(config.simCenterLon).toBe(-105.0);
    expect(config.namespaceUuid).toBe('123e4567-e89b-12d3-a456-426614174000');
    expect(config.platformSystemName).toBe('Platform A');
    expect(config.missionName).toBe('Scenario1');
    
    expect(config.derivedUciMappings.platformSystemId).toBeDefined();
    expect(typeof config.derivedUciMappings.platformSystemId).toBe('string');
    expect(config.derivedUciMappings.missionId).toBeDefined();
    expect(typeof config.derivedUciMappings.missionId).toBe('string');
  });

  it('leaves missionName null when WORLDVIEW_MISSION_NAME is omitted or empty', () => {
    const emptyConfig = resolveAppConfig({ runtimeConfig: { WORLDVIEW_MISSION_NAME: '   ' } });
    const unsetConfig = resolveAppConfig({ runtimeConfig: {} });
    expect(emptyConfig.missionName).toBeNull();
    expect(unsetConfig.missionName).toBeNull();
  });

  it('applies custom stale, reap, ray TTL, and UCI health staleness timeouts and enforces reap > stale', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const customConfig = resolveAppConfig({
      runtimeConfig: {
        WORLDVIEW_ENTITY_STALE_SECONDS: '8',
        WORLDVIEW_ENTITY_REAP_SECONDS: '45',
        WORLDVIEW_RAY_TTL_MS: '750',
        WORLDVIEW_UCI_HEALTH_STALE_SECONDS: '20',
      },
    });
    expect(customConfig.entityStaleSeconds).toBe(8);
    expect(customConfig.entityReapSeconds).toBe(45);
    expect(customConfig.rayTtlMs).toBe(750);
    expect(customConfig.uciHealthStaleSeconds).toBe(20);
    expect(warnSpy).not.toHaveBeenCalled();

    const invertedConfig = resolveAppConfig({
      runtimeConfig: {
        WORLDVIEW_ENTITY_STALE_SECONDS: '40',
        WORLDVIEW_ENTITY_REAP_SECONDS: '30',
      },
    });
    expect(invertedConfig.entityStaleSeconds).toBe(40);
    expect(invertedConfig.entityReapSeconds).toBe(41);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});

describe('config validation fallback', () => {
  it('rejects invalid ownship and center overrides', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const config = resolveAppConfig({
      runtimeConfig: {
        WORLDVIEW_OWNSHIP_DIS_ENTITY_ID: 'not-an-int',
        WORLDVIEW_SIM_CENTER_LAT: '120',
        WORLDVIEW_SIM_CENTER_LON: 'east',
      },
      hostname: 'safe-host',
    });
    
    const expected = defaultAppConfig('safe-host', 'http:');

    expect(config.ownshipDisEntityId).toBe(expected.ownshipDisEntityId);
    expect(config.simCenterLat).toBe(expected.simCenterLat);
    expect(config.simCenterLon).toBe(expected.simCenterLon);
    expect(warnSpy).toHaveBeenCalledTimes(3);
  });

  it('rejects blank endpoint values and keeps defaults', () => {
    const config = resolveAppConfig({
      runtimeConfig: {
        WORLDVIEW_TILE_URL_TEMPLATE: '   ',
        WORLDVIEW_GLYPH_URL_TEMPLATE: '',
        WORLDVIEW_WS_URL: '  ',
      },
      hostname: 'demo',
    });

    expect(config.wsUrl).toBe('ws://demo/ws');
    expect(config.tileUrlTemplate).toBe('http://demo:21501/world/{z}/{x}/{y}.mvt');
    expect(config.glyphUrlTemplate).toBe('http://demo:21500/fonts/{fontstack}/{range}.pbf');
  });

  it('exposes parser helpers for bounded numbers and strict integers', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});

    expect(parseIntegerWithFallback('27', 11, 'KEY')).toBe(27);
    expect(parseIntegerWithFallback('+27', 11, 'KEY')).toBe(27);
    expect(parseIntegerWithFallback('11abc', 11, 'KEY')).toBe(11);
    expect(parseIntegerWithFallback('', 11, 'KEY')).toBe(11);
    expect(parseIntegerWithFallback('   ', 11, 'KEY')).toBe(11);
    expect(parseIntegerWithFallback('bad', 11, 'KEY')).toBe(11);

    expect(parseBoundedNumberWithFallback('12.5', 1, 0, 20, 'KEY')).toBe(12.5);
    expect(parseBoundedNumberWithFallback('99', 1, 0, 20, 'KEY')).toBe(1);

    expect(warnSpy).toHaveBeenCalledTimes(5);
  });
});

describe('optional map configuration', () => {
  it('uses MapLibre World for unset or exactly empty settings', () => {
    const config = resolveAppConfig({ hostname: 'demo', runtimeConfig: { WORLDVIEW_MAP_STYLE: '', WORLDVIEW_MAP_FILE: '' } });
    expect(config.mapStyleFile).toBe('world.json');
    expect(config.mapFile).toBe('/tiledata/world.pmtiles');
    expect(config.tileMetadataUrl).toBe('http://demo:21501/world/metadata');
    expect(config.mapErrors).toEqual([]);
    expect(resolveAppConfig({ runtimeConfig: {} }).mapFile).toBe(config.mapFile);
  });

  it('preserves custom archive names and does not infer a file from the style', () => {
    const config = resolveAppConfig({ hostname: 'demo', protocol: 'https:', runtimeConfig: {
      WORLDVIEW_MAP_STYLE: 'v4.json', WORLDVIEW_MAP_FILE: '/tiledata/region.v4.pmtiles',
    } });
    expect(config.tileUrlTemplate).toBe('https://demo:21501/region.v4/{z}/{x}/{y}.mvt');
    expect(config.tileMetadataUrl).toBe('https://demo:21501/region.v4/metadata');
    expect(resolveAppConfig({ runtimeConfig: { WORLDVIEW_MAP_STYLE: 'v4.json' } }).mapFile)
      .toBe('/tiledata/world.pmtiles');
  });

  it('keeps endpoint override precedence and skips local metadata for explicit tiles', () => {
    const config = resolveAppConfig({ runtimeConfig: {
      WORLDVIEW_TILE_URL_TEMPLATE: ' https://custom/tiles/{z}/{x}/{y}.mvt ',
      WORLDVIEW_GLYPH_URL_TEMPLATE: ' https://custom/fonts/{fontstack}/{range}.pbf ',
    } });
    expect(config.tileUrlTemplate).toBe('https://custom/tiles/{z}/{x}/{y}.mvt');
    expect(config.glyphUrlTemplate).toBe('https://custom/fonts/{fontstack}/{range}.pbf');
    expect(config.tileMetadataUrl).toBeNull();
    expect(resolveAppConfig({ runtimeConfig: { WORLDVIEW_TILE_URL_TEMPLATE: ' ' } }).tileMetadataUrl).not.toBeNull();
  });

  it.each([
    ['WORLDVIEW_MAP_STYLE', '../world.json', 'invalid-map-style'],
    ['WORLDVIEW_MAP_STYLE', ' world.json', 'invalid-map-style'],
    ['WORLDVIEW_MAP_STYLE', 'world.json\n', 'invalid-map-style'],
    ['WORLDVIEW_MAP_FILE', '/host/maps/v4.pmtiles', 'invalid-map-file'],
    ['WORLDVIEW_MAP_FILE', '/tiledata/../v4.pmtiles', 'invalid-map-file'],
    ['WORLDVIEW_MAP_FILE', '/tiledata/v4.pmtiles\u0001', 'invalid-map-file'],
  ])('rejects malformed %s without invalidating the live feed', (key, value, error) => {
    const config = resolveAppConfig({ runtimeConfig: { [key]: value, WORLDVIEW_WS_URL: 'ws://feed:21400', WORLDVIEW_OWNSHIP_DIS_ENTITY_ID: '42' } });
    expect(config.mapErrors).toEqual([error]);
    expect(config[key === 'WORLDVIEW_MAP_STYLE' ? 'mapStyleFile' : 'mapFile']).toBeNull();
    expect(config.wsUrl).toBe('ws://feed:21400');
    expect(config.ownshipDisEntityId).toBe(42);
  });
});
