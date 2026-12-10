import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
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
    expect(defaults.mapStyleFile).toBe('world.json');
    expect(defaults.mapFile).toBe('/tiledata/world.pmtiles');
    expect(defaults.tileUrlTemplate).toBeNull();
    expect(defaults.ownshipDisEntityId).toBe(1);
    expect(defaults.simCenterLat).toBeTypeOf('number');
    expect(defaults.simCenterLon).toBeTypeOf('number');
  });

  it('derives hostname-based defaults for HTTPS origins', () => {
    const defaults = defaultAppConfig('secure-host', 'https:');
    expect(defaults.wsUrl).toBe('wss://secure-host/ws');
    expect(defaults.mapFile).toBe('/tiledata/world.pmtiles');
    expect(defaults.tileUrlTemplate).toBeNull();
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
    expect(httpsConfig.pmtilesUrl).toBe('/tiledata/world.pmtiles');
  });

  it('uses built-in defaults when no overrides exist', () => {
    const config = resolveAppConfig({
      runtimeConfig: {},
      hostname: 'fallback-host',
      protocol: 'http:',
    });

    const expected = defaultAppConfig('fallback-host', 'http:');

    expect(config.wsUrl).toBe(expected.wsUrl);
    expect(config.pmtilesUrl).toBe('/tiledata/world.pmtiles');
    expect(config.tileUrlTemplate).toBeNull();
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
    expect(config.pmtilesUrl).toBe('/tiledata/world.pmtiles');
    expect(config.tileUrlTemplate).toBeNull();
  });
});

describe('config override precedence', () => {
  it('applies runtime-injected endpoint and numeric overrides', () => {
    const config = resolveAppConfig({
      hostname: 'host-a',
      runtimeConfig: {
        WORLDVIEW_WS_URL: 'ws://runtime:9000',
        WORLDVIEW_TILE_URL_TEMPLATE: 'http://runtime:3100/v4/{z}/{x}/{y}.mvt',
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
    expect(config.pmtilesUrl).toBeNull();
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
        WORLDVIEW_WS_URL: '  ',
      },
      hostname: 'demo',
    });

    expect(config.wsUrl).toBe('ws://demo/ws');
    expect(config.tileUrlTemplate).toBeNull();
    expect(config.pmtilesUrl).toBe('/tiledata/world.pmtiles');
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
  it('uses MapLibre World same-origin PMTiles for unset or empty settings', () => {
    const config = resolveAppConfig({
      hostname: 'demo',
      runtimeConfig: { WORLDVIEW_MAP_STYLE: '', WORLDVIEW_MAP_SOURCE: '', WORLDVIEW_MAP_FILE: '' },
    });
    expect(config.mapStyleFile).toBe('world.json');
    expect(config.mapSource).toBe('/tiledata/world.pmtiles');
    expect(config.mapFile).toBe('/tiledata/world.pmtiles');
    expect(config.pmtilesUrl).toBe('/tiledata/world.pmtiles');
    expect(config.tileUrlTemplate).toBeNull();
    expect(config.mapErrors).toEqual([]);
    expect(resolveAppConfig({ runtimeConfig: {} }).mapSource).toBe(config.mapSource);
  });

  it.each(['WORLDVIEW_MAP_SOURCE', 'WORLDVIEW_MAP_FILE'])('accepts root-relative paths and remote http(s) URLs via %s', key => {
    const localSubdir = resolveAppConfig({
      hostname: 'demo',
      runtimeConfig: { WORLDVIEW_MAP_STYLE: 'v4.json', [key]: '/tiledata/regions/us/v4-east' },
    });
    expect(localSubdir.mapSource).toBe('/tiledata/regions/us/v4-east');
    expect(localSubdir.mapFile).toBe('/tiledata/regions/us/v4-east');
    expect(localSubdir.pmtilesUrl).toBe('/tiledata/regions/us/v4-east');
    expect(localSubdir.mapErrors).toEqual([]);

    const s3Url = 'https://bucket.s3.us-east-1.amazonaws.com/maps/v4.pmtiles?X-Amz-Signature=abc123';
    const remote = resolveAppConfig({
      hostname: 'demo',
      protocol: 'https:',
      runtimeConfig: { WORLDVIEW_MAP_STYLE: 'v4.json', [key]: s3Url },
    });
    expect(remote.mapSource).toBe(s3Url);
    expect(remote.mapFile).toBe(s3Url);
    expect(remote.pmtilesUrl).toBe(s3Url);
    expect(remote.mapErrors).toEqual([]);

    const customRoot = resolveAppConfig({
      runtimeConfig: { [key]: '/custom-tiles/basemap.pmtiles' },
    });
    expect(customRoot.pmtilesUrl).toBe('/custom-tiles/basemap.pmtiles');
    expect(customRoot.mapErrors).toEqual([]);
  });

  it('prefers WORLDVIEW_MAP_SOURCE over legacy WORLDVIEW_MAP_FILE when both are set', () => {
    const config = resolveAppConfig({
      runtimeConfig: {
        WORLDVIEW_MAP_STYLE: 'v4.json',
        WORLDVIEW_MAP_SOURCE: 'https://cdn.example.com/v4.pmtiles',
        WORLDVIEW_MAP_FILE: '/tiledata/world.pmtiles',
      },
    });
    expect(config.mapSource).toBe('https://cdn.example.com/v4.pmtiles');
    expect(config.pmtilesUrl).toBe('https://cdn.example.com/v4.pmtiles');
    expect(config.mapErrors).toEqual([]);
    expect(resolveAppConfig({ runtimeConfig: { WORLDVIEW_MAP_STYLE: 'v4.json' } }).mapSource)
      .toBe('/tiledata/world.pmtiles');
  });

  it('keeps explicit HTTP tile override precedence and disables PMTiles archive mode', () => {
    const config = resolveAppConfig({ runtimeConfig: {
      WORLDVIEW_MAP_SOURCE: 'https://cdn.example.com/v4.pmtiles',
      WORLDVIEW_TILE_URL_TEMPLATE: ' https://custom/tiles/{z}/{x}/{y}.mvt ',
    } });
    expect(config.tileUrlTemplate).toBe('https://custom/tiles/{z}/{x}/{y}.mvt');
    expect(config.pmtilesUrl).toBeNull();
    expect(resolveAppConfig({ runtimeConfig: { WORLDVIEW_TILE_URL_TEMPLATE: ' ' } }).pmtilesUrl).toBe('/tiledata/world.pmtiles');
  });

  it.each([
    ['WORLDVIEW_MAP_STYLE', '../world.json', 'invalid-map-style'],
    ['WORLDVIEW_MAP_STYLE', ' world.json', 'invalid-map-style'],
    ['WORLDVIEW_MAP_STYLE', 'world.json\n', 'invalid-map-style'],
    ['WORLDVIEW_MAP_SOURCE', 'relative/v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '//evil.example/v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', 'javascript:alert(1)', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', 'file:///etc/passwd', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/tiledata/../v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/tiledata/%2e%2e/v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/tiledata/.%2e/v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/tiledata/%2e./v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/tiledata/%2e%2e%2findex.html', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/tiledata/..%2f..%2fruntime-config.js', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/tiledata/%2f..%2fsecret', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/tiledata/%2e%2e%5csecret', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/%2fevil.example/v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', '/tiledata/v4.pmtiles\u0001', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', 'https://bucket.example.com/v4.pmtiles\n', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', 'https://user:pass@bucket.example.com/v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_SOURCE', 'https://user@bucket.example.com/v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_FILE', 'javascript:alert(1)', 'invalid-map-source'],
    ['WORLDVIEW_MAP_FILE', '/tiledata/../v4.pmtiles', 'invalid-map-source'],
    ['WORLDVIEW_MAP_FILE', '/tiledata/%2e%2e%2findex.html', 'invalid-map-source'],
    ['WORLDVIEW_MAP_FILE', '/tiledata/v4.pmtiles\u0001', 'invalid-map-source'],
  ])('rejects malformed %s without invalidating the live feed', (key, value, error) => {
    const config = resolveAppConfig({ runtimeConfig: { [key]: value, WORLDVIEW_WS_URL: 'ws://feed:21400', WORLDVIEW_OWNSHIP_DIS_ENTITY_ID: '42' } });
    expect(config.mapErrors).toEqual([error]);
    if (key === 'WORLDVIEW_MAP_STYLE') {
      expect(config.mapStyleFile).toBeNull();
    } else {
      expect(config.mapSource).toBeNull();
      expect(config.mapFile).toBeNull();
      expect(config.pmtilesUrl).toBeNull();
    }
    expect(config.wsUrl).toBe('ws://feed:21400');
    expect(config.ownshipDisEntityId).toBe(42);
  });

  it('rejects whitespace-only WORLDVIEW_MAP_SOURCE instead of falling back to WORLDVIEW_MAP_FILE', () => {
    const config = resolveAppConfig({
      runtimeConfig: {
        WORLDVIEW_MAP_SOURCE: '   ',
        WORLDVIEW_MAP_FILE: '/tiledata/world.pmtiles',
      },
    });
    expect(config.mapSource).toBeNull();
    expect(config.pmtilesUrl).toBeNull();
    expect(config.mapErrors).toEqual(['invalid-map-source']);
  });
});

describe('runtime entrypoint script contract', () => {
  it('emits map source values safely for resolveAppConfig and configures Nginx /tiledata/ without caching errors', () => {
    const dir = mkdtempSync(join(tmpdir(), 'worldview-entrypoint-'));
    try {
      const configPath = join(dir, 'runtime-config.js');
      const nginxConfPath = join(dir, 'default.conf');
      const remoteUrl = 'https://bucket.example.com/v4.pmtiles?X-Amz-Credential=AKIA%2F20261201&X-Amz-Signature=abc';
      execFileSync('sh', ['./docker/40-runtime-config.sh'], {
        env: {
          PATH: process.env.PATH,
          GRAUPEL_UPSTREAM: 'graupel:21400',
          WORLDVIEW_RUNTIME_CONFIG_PATH: configPath,
          WORLDVIEW_NGINX_CONF_PATH: nginxConfPath,
          WORLDVIEW_IF_INET6_PATH: join(dir, 'no-inet6'),
          WORLDVIEW_MAP_SOURCE: remoteUrl,
          WORLDVIEW_MAP_FILE: '/tiledata/bad\nfile.pmtiles',
        },
      });

      const runtimeJs = readFileSync(configPath, 'utf8');
      const win = {};
      new Function('window', runtimeJs)(win);
      expect(win.__WORLDVIEW_CONFIG__.WORLDVIEW_MAP_SOURCE).toBe(remoteUrl);
      expect(win.__WORLDVIEW_CONFIG__.WORLDVIEW_MAP_FILE).toBe('!invalid-map-value!');

      const resolved = resolveAppConfig({ runtimeConfig: win.__WORLDVIEW_CONFIG__ });
      expect(resolved.pmtilesUrl).toBe(remoteUrl);
      expect(resolved.mapErrors).toEqual([]);

      const rejected = resolveAppConfig({
        runtimeConfig: { WORLDVIEW_MAP_FILE: win.__WORLDVIEW_CONFIG__.WORLDVIEW_MAP_FILE },
      });
      expect(rejected.pmtilesUrl).toBeNull();
      expect(rejected.mapErrors).toEqual(['invalid-map-source']);

      const nginxConf = readFileSync(nginxConfPath, 'utf8');
      expect(nginxConf).toMatch(/\blisten\s+8080;/);
      expect(nginxConf).not.toMatch(/\blisten\s+\[::\]:8080;/);
      expect(nginxConf).not.toMatch(/\blisten\s+(?:\[::\]:)?80;/);

      const runtimeConfigMatch = nginxConf.match(/location\s+=\s+\/runtime-config\.js\s*\{[\s\S]*?\}/);
      expect(runtimeConfigMatch).not.toBeNull();
      expect(runtimeConfigMatch[0]).toMatch(/\balias\s+\/tmp\/runtime-config\.js;/);
      expect(runtimeConfigMatch[0]).toMatch(/add_header\s+Cache-Control\s+"no-store"\s+always;/);

      const tiledataMatch = nginxConf.match(/location\s+\^~\s+\/tiledata\/\s*\{[\s\S]*?\}/);
      expect(tiledataMatch).not.toBeNull();
      expect(tiledataMatch[0]).toMatch(/\bgzip\s+off;/);
      expect(tiledataMatch[0]).toMatch(/add_header\s+Cache-Control\s+"public,\s*max-age=3600";/);
      expect(tiledataMatch[0]).not.toMatch(/add_header\s+Cache-Control[^;]*\balways\b/);

      expect(nginxConf).toContain('location = /health');
      expect(nginxConf).toContain('\'{"status":"ok"}\'');
      expect(nginxConf).toContain('location = /ready');
      expect(nginxConf).toContain('\'{"status":"ready"}\'');
      expect(nginxConf).toContain('location = /status');
      expect(nginxConf).toContain('\'{"service":"worldview","status":"ready","ready":true}\'');
      expect(nginxConf.match(/add_header Cache-Control "no-store" always;/g)).toHaveLength(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('writes /tmp/runtime-config.js by default and emits listen [::]:8080; when WORLDVIEW_IF_INET6_PATH exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'worldview-entrypoint-default-'));
    const defaultConfigPath = '/tmp/runtime-config.js';
    const hadExistingDefault = existsSync(defaultConfigPath);
    const previousDefaultContent = hadExistingDefault ? readFileSync(defaultConfigPath, 'utf8') : null;
    try {
      const nginxConfPath = join(dir, 'default.conf');
      const inet6Path = join(dir, 'if_inet6');
      writeFileSync(inet6Path, '');

      execFileSync('sh', ['./docker/40-runtime-config.sh'], {
        env: {
          PATH: process.env.PATH,
          GRAUPEL_UPSTREAM: 'graupel:21400',
          WORLDVIEW_NGINX_CONF_PATH: nginxConfPath,
          WORLDVIEW_IF_INET6_PATH: inet6Path,
          WORLDVIEW_MISSION_NAME: 'default-tmp-mission',
        },
      });

      const runtimeJs = readFileSync(defaultConfigPath, 'utf8');
      const win = {};
      new Function('window', runtimeJs)(win);
      expect(win.__WORLDVIEW_CONFIG__.WORLDVIEW_MISSION_NAME).toBe('default-tmp-mission');

      const nginxConf = readFileSync(nginxConfPath, 'utf8');
      expect(nginxConf).toMatch(/\blisten\s+8080;/);
      expect(nginxConf).toMatch(/\blisten\s+\[::\]:8080;/);
    } finally {
      if (hadExistingDefault && previousDefaultContent !== null) {
        writeFileSync(defaultConfigPath, previousDefaultContent);
      } else {
        rmSync(defaultConfigPath, { force: true });
      }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each([
    ['prefers host.containers.internal over host.docker.internal', 'host.containers.internal host.docker.internal', 'http://host.containers.internal:21400;'],
    ['falls back to host.docker.internal when host.containers.internal is unresolved', 'host.docker.internal', 'http://host.docker.internal:21400;'],
    ['falls back to 169.254.1.2 when neither host gateway resolves', '', 'http://169.254.1.2:21400;'],
  ])('auto-discovers /ws upstream (%s) when GRAUPEL_UPSTREAM is unset', (_label, resolvableHosts, expectedProxyPass) => {
    const dir = mkdtempSync(join(tmpdir(), 'worldview-entrypoint-upstream-'));
    try {
      const configPath = join(dir, 'runtime-config.js');
      const nginxConfPath = join(dir, 'default.conf');
      const getentStub = join(dir, 'getent');
      writeFileSync(
        getentStub,
        `#!/bin/sh\nif [ "$1" = "hosts" ]; then\n  for h in $TEST_RESOLVABLE_HOSTS; do\n    if [ "$2" = "$h" ]; then\n      printf '127.0.0.1 %s\\n' "$2"\n      exit 0\n    fi\n  done\nfi\nexit 2\n`,
      );
      chmodSync(getentStub, 0o755);

      execFileSync('sh', ['./docker/40-runtime-config.sh'], {
        env: {
          PATH: `${dir}:${process.env.PATH}`,
          TEST_RESOLVABLE_HOSTS: resolvableHosts,
          WORLDVIEW_RUNTIME_CONFIG_PATH: configPath,
          WORLDVIEW_NGINX_CONF_PATH: nginxConfPath,
          WORLDVIEW_IF_INET6_PATH: join(dir, 'no-inet6'),
        },
      });

      const nginxConf = readFileSync(nginxConfPath, 'utf8');
      expect(nginxConf).toContain(`proxy_pass ${expectedProxyPass}`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
