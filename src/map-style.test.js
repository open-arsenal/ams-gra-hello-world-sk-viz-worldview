import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindMapStyle, loadMapStyle, validateMapMetadata, validateMapStyle } from './map-style.js';

const readStyle = name => JSON.parse(readFileSync(new URL(`../public/map-styles/${name}.json`, import.meta.url), 'utf8'));
const config = {
  mapStyleFile: 'world.json', mapErrors: [],
  tileUrlTemplate: 'http://tiles/world/{z}/{x}/{y}.mvt',
  tileMetadataUrl: 'http://tiles/world/metadata',
  glyphUrlTemplate: 'http://glyphs/{fontstack}/{range}.pbf',
};
const response = value => ({ ok: true, json: async () => value });

afterEach(() => vi.useRealTimers());

describe('default map style contract', () => {
  it.each(['world', 'v4'])('binds configured endpoints into the %s style', name => {
    const template = readStyle(name);
    template.sources.map.tiles = ['https://default.example/tiles/{z}/{x}/{y}.mvt'];
    const style = bindMapStyle(template, config);
    expect(style.sources.map.tiles).toEqual([config.tileUrlTemplate]);
    expect(style.glyphs).toBe(config.glyphUrlTemplate);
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
  it('preflights archive layers without treating embedded GeoJSON as archive data', async () => {
    const template = readStyle('world');
    const fetchImpl = vi.fn(async url => {
      if (url === '/map-styles/world.json') return response(template);
      if (url === config.tileMetadataUrl) return response({ vector_layers: [
        { id: 'countries' }, { id: 'geolines' }, { id: 'centroids' },
      ] });
      throw new Error(`Unexpected URL: ${url}`);
    });
    const style = await loadMapStyle(config, { fetchImpl });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toContain(config.tileMetadataUrl);
    expect(style.sources).toEqual({
      ...template.sources,
      map: { ...template.sources.map, tiles: [config.tileUrlTemplate] },
    });
    expect(style.layers).toEqual(template.layers);
  });

  it('does not impose a metadata API on explicit tile overrides', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(response(readStyle('v4')));
    const style = await loadMapStyle({ ...config, mapStyleFile: 'v4.json', tileMetadataUrl: null }, { fetchImpl });
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(['/map-styles/v4.json']);
    expect(style.glyphs).toBe(config.glyphUrlTemplate);
  });

  it('rejects invalid configuration without making requests', async () => {
    const fetchImpl = vi.fn();
    await expect(loadMapStyle({ ...config, mapErrors: ['invalid-map-file'] }, { fetchImpl }))
      .rejects.toMatchObject({ code: 'invalid-configuration' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['missing style', 'invalid-style', () => ({ ok: false })],
    ['offline archive', 'metadata-unavailable', () => Promise.reject(new Error('offline'))],
    ['malformed style JSON', 'invalid-style', () => ({ ok: true, json: () => Promise.reject(new SyntaxError('invalid JSON')) })],
  ])('reports %s as a map failure', async (_, code, result) => {
    const fetchImpl = vi.fn();
    if (code === 'metadata-unavailable') fetchImpl.mockResolvedValueOnce(response(readStyle('world')));
    fetchImpl.mockImplementationOnce(result);
    await expect(loadMapStyle(config, { fetchImpl })).rejects.toMatchObject({ code });
  });

  it.each(['style', 'metadata', 'body'])('times out stalled %s reads and aborts them after five seconds', async stage => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn();
    if (stage === 'metadata') fetchImpl.mockResolvedValueOnce(response(readStyle('world')));
    fetchImpl.mockImplementationOnce(() => stage === 'body'
      ? { ok: true, json: () => new Promise(() => {}) } : new Promise(() => {}));
    const code = stage === 'metadata' ? 'metadata-unavailable' : 'invalid-style';
    const assertion = expect(loadMapStyle(config, { fetchImpl })).rejects.toMatchObject({ code });
    await vi.advanceTimersByTimeAsync(5000);
    await assertion;
    expect(fetchImpl.mock.lastCall[1].signal.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([true, false])('cancels pending loading (already aborted: %s) without leaving timers', async alreadyAborted => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const fetchImpl = vi.fn().mockImplementation(() => new Promise(() => {}));
    if (alreadyAborted) controller.abort();
    const assertion = expect(loadMapStyle(config, { fetchImpl, signal: controller.signal }))
      .rejects.toMatchObject({ code: 'map-cancelled' });
    controller.abort();
    await assertion;
    expect(vi.getTimerCount()).toBe(0);
    if (alreadyAborted) expect(fetchImpl).not.toHaveBeenCalled();
    else expect(fetchImpl.mock.lastCall[1].signal.aborted).toBe(true);
  });
});
