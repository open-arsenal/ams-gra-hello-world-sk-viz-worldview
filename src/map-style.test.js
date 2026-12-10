import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindMapStyle, createPmtilesArchive, loadMapStyle, validateMapMetadata, validateMapStyle } from './map-style.js';

const readStyle = name => JSON.parse(readFileSync(new URL(`../public/map-styles/${name}.json`, import.meta.url), 'utf8'));
const pmtilesConfig = {
  mapStyleFile: 'world.json',
  mapErrors: [],
  pmtilesUrl: '/tiledata/world.pmtiles',
  tileUrlTemplate: null,
};
const overrideConfig = {
  mapStyleFile: 'v4.json',
  mapErrors: [],
  pmtilesUrl: null,
  tileUrlTemplate: 'http://tiles/v4/{z}/{x}/{y}.mvt',
};
const response = value => ({ ok: true, json: async () => value });

function mockArchive(metadataOrFn) {
  let defaultSignal;
  return {
    source: {
      setDefaultSignal(sig) { defaultSignal = sig; },
      getDefaultSignal() { return defaultSignal; },
    },
    getMetadata: vi.fn(typeof metadataOrFn === 'function'
      ? () => metadataOrFn(defaultSignal)
      : async () => metadataOrFn),
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('default map style contract', () => {
  it.each(['world', 'v4'])('binds explicit HTTP tile templates into the %s style and omits glyphs', name => {
    const template = readStyle(name);
    template.sources.map.tiles = ['https://default.example/tiles/{z}/{x}/{y}.mvt'];
    template.glyphs = 'https://default.example/fonts/{fontstack}/{range}.pbf';
    const style = bindMapStyle(template, overrideConfig);
    expect(style.sources.map.tiles).toEqual([overrideConfig.tileUrlTemplate]);
    expect(style.glyphs).toBeUndefined();
  });

  it.each(['world', 'v4'])('clears static tile templates in direct PMTiles mode for %s', name => {
    const template = readStyle(name);
    template.sources.map.tiles = ['https://default.example/tiles/{z}/{x}/{y}.mvt'];
    const style = bindMapStyle(template, pmtilesConfig);
    expect(style.sources.map.tiles).toBeUndefined();
    expect(style.glyphs).toBeUndefined();
  });

  it.each([
    ['wrong version', style => { style.version = 7; }],
    ['additional source', style => { style.sources.other = style.sources.map; }],
    ['raster source', style => { style.sources.map.type = 'raster'; }],
    ['source URL', style => { style.sources.map.url = 'https://elsewhere/tiles'; }],
    ['sprite download', style => { style.sprite = 'https://elsewhere/sprites'; }],
    ['empty layers', style => { style.layers = []; }],
    ['duplicate layer ID', style => { style.layers[1].id = style.layers[0].id; }],
    ['wrong layer reference', style => { style.layers.find(layer => layer.source === 'map').source = 'other'; }],
    ['missing archive layer name', style => { delete style.layers.find(layer => layer.source === 'map')['source-layer']; }],
    ['remote GeoJSON overlay', style => {
      style.sources.overlay = { type: 'geojson', data: 'https://elsewhere/overlay.json' };
      style.layers.push({ id: 'overlay', type: 'fill', source: 'overlay' });
    }],
    ['GeoJSON layer with an archive layer name', style => {
      style.sources.overlay = { type: 'geojson', data: { type: 'FeatureCollection', features: [] } };
      style.layers.push({ id: 'overlay', type: 'fill', source: 'overlay', 'source-layer': 'unused' });
    }],
    ['missing attribution', style => { delete style.metadata; }],
    ['script URL', style => { style.metadata.worldview.attribution.url = 'javascript:alert(1)'; }],
  ])('rejects %s before the renderer runs', (_, change) => {
    const style = readStyle('world');
    change(style);
    expect(() => validateMapStyle(style)).toThrow(expect.objectContaining({ code: 'invalid-style' }));
  });

  it('rejects a null style response', () => {
    expect(() => validateMapStyle(null)).toThrow(expect.objectContaining({ code: 'invalid-style' }));
  });

  it('rejects archives missing a required style source layer', () => {
    expect(() => validateMapMetadata(readStyle('v4'), { vector_layers: [{ id: 'earth' }] }))
      .toThrow(expect.objectContaining({ code: 'source-layer-mismatch' }));
  });

  it.each([{}, { vector_layers: [null] }])('rejects invalid metadata %j', metadata => {
    expect(() => validateMapMetadata(readStyle('world'), metadata))
      .toThrow(expect.objectContaining({ code: 'metadata-unavailable' }));
  });
});

describe('optional style loading', () => {
  it('preflights PMTiles archive layers without treating embedded GeoJSON as archive data', async () => {
    const template = readStyle('world');
    const fetchImpl = vi.fn(async url => {
      if (url === '/map-styles/world.json') return response(template);
      throw new Error(`Unexpected URL: ${url}`);
    });
    const pmtilesArchive = mockArchive({
      vector_layers: [{ id: 'countries' }, { id: 'geolines' }, { id: 'centroids' }],
    });
    const style = await loadMapStyle(pmtilesConfig, { fetchImpl, pmtilesArchive });
    expect(pmtilesArchive.getMetadata).toHaveBeenCalledTimes(1);
    expect(pmtilesArchive.source.getDefaultSignal()).toBeUndefined();
    expect(style.sources).toEqual(template.sources);
    expect(style.layers).toEqual(template.layers);
  });

  it('sends HTTP Range requests when preflighting a PMTiles archive via fetchImpl', async () => {
    const template = readStyle('world');
    const fetchImpl = vi.fn(async (url, opts) => {
      if (url === '/map-styles/world.json') return response(template);
      if (url === '/tiledata/world.pmtiles') {
        expect(opts.headers.Range).toMatch(/^bytes=0-/);
        return { ok: false, status: 404 };
      }
      throw new Error(`Unexpected URL: ${url}`);
    });
    await expect(loadMapStyle(pmtilesConfig, { fetchImpl }))
      .rejects.toMatchObject({ code: 'metadata-unavailable' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not impose archive preflight on explicit HTTP tile overrides', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(readStyle('v4')));
    const style = await loadMapStyle(overrideConfig, { fetchImpl });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(['/map-styles/v4.json']);
    expect(style.sources.map.tiles).toEqual([overrideConfig.tileUrlTemplate]);
    expect(style.glyphs).toBeUndefined();
  });

  it('rejects invalid configuration without making requests', async () => {
    const fetchImpl = vi.fn();
    await expect(loadMapStyle({ ...pmtilesConfig, mapErrors: ['invalid-map-source'] }, { fetchImpl }))
      .rejects.toMatchObject({ code: 'invalid-configuration' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['missing style', 'invalid-style', () => ({ ok: false })],
    ['malformed style JSON', 'invalid-style', () => ({ ok: true, json: () => Promise.reject(new SyntaxError('invalid JSON')) })],
  ])('reports %s as a map failure', async (_, code, result) => {
    const fetchImpl = vi.fn().mockImplementationOnce(result);
    await expect(loadMapStyle(pmtilesConfig, { fetchImpl })).rejects.toMatchObject({ code });
  });

  it('reports offline PMTiles archive as metadata-unavailable', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(response(readStyle('world')));
    const pmtilesArchive = mockArchive(() => Promise.reject(new Error('offline')));
    await expect(loadMapStyle(pmtilesConfig, { fetchImpl, pmtilesArchive }))
      .rejects.toMatchObject({ code: 'metadata-unavailable' });
  });

  it.each(['style', 'metadata', 'body'])('times out stalled %s reads and aborts them after five seconds', async stage => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn();
    let capturedMetadataSignal;
    let pmtilesArchive;
    if (stage === 'metadata') {
      fetchImpl.mockResolvedValueOnce(response(readStyle('world')));
      pmtilesArchive = mockArchive(sig => {
        capturedMetadataSignal = sig;
        return new Promise(() => {});
      });
    } else {
      fetchImpl.mockImplementationOnce(() => stage === 'body'
        ? { ok: true, json: () => new Promise(() => {}) } : new Promise(() => {}));
    }
    const code = stage === 'metadata' ? 'metadata-unavailable' : 'invalid-style';
    const assertion = expect(loadMapStyle(pmtilesConfig, { fetchImpl, pmtilesArchive })).rejects.toMatchObject({ code });
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
    if (stage === 'metadata') {
      expect(capturedMetadataSignal.aborted).toBe(true);
    } else {
      expect(fetchImpl.mock.lastCall[1].signal.aborted).toBe(true);
    }
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps the aborted signal active across multi-step PMTiles metadata reads and clears it once settled', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(response(readStyle('world')));
    let onStep1Entered;
    const step1Entered = new Promise(resolve => { onStep1Entered = resolve; });
    let resolveStep1;
    let onMetadataSettled;
    const metadataSettled = new Promise(resolve => { onMetadataSettled = resolve; });
    let step2Signal;
    let defaultSignal;
    const pmtilesArchive = {
      source: {
        setDefaultSignal(sig) {
          defaultSignal = sig;
          if (sig === undefined) onMetadataSettled?.();
        },
        getDefaultSignal() { return defaultSignal; },
      },
      async getMetadata() {
        onStep1Entered();
        await new Promise(resolve => { resolveStep1 = resolve; });
        step2Signal = defaultSignal;
        throw new Error('aborted');
      },
    };

    const controller = new AbortController();
    const pending = loadMapStyle(pmtilesConfig, { fetchImpl, signal: controller.signal, pmtilesArchive });
    await step1Entered;
    controller.abort();
    await expect(pending).rejects.toMatchObject({ code: 'map-cancelled' });

    resolveStep1();
    await metadataSettled;
    expect(step2Signal?.aborted).toBe(true);
    expect(pmtilesArchive.source.getDefaultSignal()).toBeUndefined();
  });

  it.each([true, false])('cancels pending loading (already aborted: %s) without leaving timers', async alreadyAborted => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchImpl = vi.fn().mockImplementation(() => new Promise(() => {}));
    if (alreadyAborted) controller.abort();
    const assertion = expect(loadMapStyle(pmtilesConfig, { fetchImpl, signal: controller.signal }))
      .rejects.toMatchObject({ code: 'map-cancelled' });
    controller.abort();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
    if (alreadyAborted) expect(fetchImpl).not.toHaveBeenCalled();
    else expect(fetchImpl.mock.lastCall[1].signal.aborted).toBe(true);
  });

  it('aborts the request signal when metadata preflight fails early (e.g. HTTP 200 full response)', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(response(readStyle('world')));
    let capturedSignal;
    const pmtilesArchive = mockArchive(sig => {
      capturedSignal = sig;
      return Promise.reject(new Error('Server returned full response instead of HTTP byte range.'));
    });

    await expect(loadMapStyle(pmtilesConfig, { fetchImpl, pmtilesArchive }))
      .rejects.toMatchObject({ code: 'metadata-unavailable' });
    expect(capturedSignal.aborted).toBe(true);
  });
});

describe('PMTiles HTTP range source adapters', () => {
  it('reads 206 byte ranges via custom fetchImpl, preserves strong ETags, and ignores weak ETags', async () => {
    const payload = new Uint8Array([1, 2, 3, 4]).buffer;
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 206,
        headers: new Headers({ Etag: '"strong-1"', 'Cache-Control': 'public, max-age=3600' }),
        arrayBuffer: async () => payload,
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 206,
        headers: new Headers({ Etag: 'W/"weak-2"' }),
        arrayBuffer: async () => payload,
      });

    const archive = createPmtilesArchive('/tiledata/world.pmtiles', { fetchImpl });
    expect(archive.source.getKey()).toBe('/tiledata/world.pmtiles');

    const strong = await archive.source.getBytes(0, 4);
    expect(fetchImpl).toHaveBeenNthCalledWith(1, '/tiledata/world.pmtiles', expect.objectContaining({
      headers: { Range: 'bytes=0-3' },
    }));
    expect(strong.data).toBe(payload);
    expect(strong.etag).toBe('"strong-1"');
    expect(strong.cacheControl).toBe('public, max-age=3600');

    const weak = await archive.source.getBytes(4, 4);
    expect(weak.etag).toBeUndefined();
  });

  it.each([
    ['missing Content-Length', {}],
    ['oversized Content-Length', { 'Content-Length': '99999' }],
    ['non-numeric Content-Length', { 'Content-Length': 'not-a-number' }],
  ])('rejects HTTP 200 full responses with %s', async (_, headers) => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(headers),
      arrayBuffer: async () => new ArrayBuffer(16),
    });
    const archive = createPmtilesArchive('/tiledata/world.pmtiles', { fetchImpl });
    await expect(archive.source.getBytes(0, 127))
      .rejects.toThrow('Server returned full response instead of HTTP byte range.');
  });

  it('forwards defaultSignal through AbortableFetchSource and prefers explicit signals', async () => {
    const payload = new Uint8Array([9, 8, 7]).buffer;
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 206,
      headers: new Headers({ 'Content-Length': '3', Etag: '"v1"' }),
      arrayBuffer: async () => payload,
    });

    const archive = createPmtilesArchive('/tiledata/world.pmtiles');
    const defaultController = new AbortController();
    const explicitController = new AbortController();

    archive.source.setDefaultSignal(defaultController.signal);
    await archive.source.getBytes(0, 3);
    expect(fetchSpy.mock.calls[0][1].signal).toBe(defaultController.signal);

    await archive.source.getBytes(0, 3, explicitController.signal);
    expect(fetchSpy.mock.calls[1][1].signal).toBe(explicitController.signal);
  });
});
