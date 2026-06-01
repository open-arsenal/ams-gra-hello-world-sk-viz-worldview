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
    expect(defaults.wsUrl).toBe('ws://demo-host:21400');
    expect(defaults.tileUrlTemplate).toBe('http://demo-host:21501/v4/{z}/{x}/{y}.mvt');
    expect(defaults.glyphUrlTemplate).toBe('http://demo-host:21500/fonts/{fontstack}/{range}.pbf');
    expect(defaults.ownshipDisEntityId).toBe(1);
    expect(defaults.simCenterLat).toBeTypeOf('number');
    expect(defaults.simCenterLon).toBeTypeOf('number');
  });

  it('derives hostname-based defaults for HTTPS origins', () => {
    const defaults = defaultAppConfig('secure-host', 'https:');
    expect(defaults.wsUrl).toBe('wss://secure-host:21400');
    expect(defaults.tileUrlTemplate).toBe('https://secure-host:21501/v4/{z}/{x}/{y}.mvt');
    expect(defaults.glyphUrlTemplate).toBe('https://secure-host:21500/fonts/{fontstack}/{range}.pbf');
    expect(defaults.ownshipDisEntityId).toBe(1);
    expect(defaults.simCenterLat).toBeTypeOf('number');
    expect(defaults.simCenterLon).toBeTypeOf('number');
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

    expect(config.wsUrl).toBe('ws://demo:21400');
    expect(config.tileUrlTemplate).toBe('http://demo:21501/v4/{z}/{x}/{y}.mvt');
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
