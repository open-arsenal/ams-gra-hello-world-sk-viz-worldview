import { readFileSync } from 'node:fs';
import { Event, ImageryLayerCollection, WebMercatorTilingScheme } from 'cesium';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resolveAppConfig } from './config.js';
import { startOptionalMap } from './map.js';

const style = (name = 'world') => JSON.parse(readFileSync(new URL(`../public/map-styles/${name}.json`, import.meta.url), 'utf8'));
const response = value => ({ ok: true, json: async () => value });
const maps = [];
const tilingScheme = new WebMercatorTilingScheme();

function setup(overrides = {}) {
  const imageryLayers = new ImageryLayerCollection();
  const grid = imageryLayers.addImageryProvider({ tilingScheme });
  const provider = { errorEvent: new Event(), isDestroyed: false, tilingScheme };
  provider.destroy = vi.fn(() => { provider.isDestroyed = true; });
  const status = { dataset: {} };
  const attribution = { hidden: true };
  const config = resolveAppConfig({ runtimeConfig: { WORLDVIEW_TILE_URL_TEMPLATE: 'http://tiles/{z}/{x}/{y}.mvt' } });
  const options = { status, attribution, createProvider: vi.fn().mockResolvedValue(provider),
    fetchImpl: vi.fn().mockResolvedValue(response(style())), ...overrides };
  const map = startOptionalMap({ imageryLayers }, config, options);
  maps.push(map);
  return { map, imageryLayers, grid, provider, status, ...options };
}

beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
afterEach(() => {
  maps.splice(0).forEach(map => map.destroy());
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('optional map lifecycle', () => {
  it('returns while the style is loading and adds the ready vector layer above the grid', async () => {
    let resolveStyle;
    const fetchImpl = vi.fn(() => new Promise(resolve => { resolveStyle = resolve; }));
    const { map, imageryLayers, grid, status, attribution } = setup({ fetchImpl });
    expect(status.dataset.state).toBe('loading');
    expect(status.hidden).toBe(true);
    expect(attribution.hidden).toBe(true);
    expect(imageryLayers.length).toBe(1);
    resolveStyle(response(style()));
    await map.ready;
    expect(imageryLayers.get(0)).toBe(grid);
    expect(imageryLayers.length).toBe(2);
    expect(status.dataset.state).toBe('enabled');
    expect(status.hidden).toBe(true);
    expect(attribution.hidden).toBe(false);
    expect(attribution.textContent).toBe(style().metadata.worldview.attribution.text);
    expect(attribution.href).toBe(style().metadata.worldview.attribution.url);
    expect(attribution.title).toBe(style().metadata.worldview.notice);
  });

  it('shows OSM credits only when the provider is ready, without routine status or a notice', async () => {
    vi.useFakeTimers();
    let resolveProvider;
    const { map, provider, status, attribution } = setup({
      fetchImpl: vi.fn().mockResolvedValue(response(style('v4'))),
      createProvider: () => new Promise(resolve => { resolveProvider = resolve; }),
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(attribution.hidden).toBe(true);
    expect(status.hidden).toBe(true);
    resolveProvider(provider);
    await map.ready;
    expect(attribution.hidden).toBe(false);
    expect(attribution.textContent).toBe('© OpenStreetMap contributors');
    expect(attribution.href).toBe('https://www.openstreetmap.org/copyright');
    expect(attribution.title).toBe('');
    expect(status.hidden).toBe(true);
  });

  it('leaves the grid usable when local metadata is unavailable', async () => {
    const imageryLayers = new ImageryLayerCollection();
    const grid = imageryLayers.addImageryProvider({ tilingScheme });
    const status = { dataset: {} };
    const createProvider = vi.fn();
    const fetchImpl = vi.fn().mockResolvedValueOnce(response(style())).mockResolvedValueOnce({ ok: false });
    const map = startOptionalMap({ imageryLayers }, resolveAppConfig({ runtimeConfig: {} }), { status, createProvider, fetchImpl });
    maps.push(map);
    await map.ready;
    expect(status.dataset.error).toBe('metadata-unavailable');
    expect(status.hidden).toBe(false);
    expect(status.textContent).toContain('Map unavailable:');
    expect(createProvider).not.toHaveBeenCalled();
    expect(imageryLayers.get(0)).toBe(grid);
    expect(imageryLayers.length).toBe(1);
  });

  it('isolates provider initialization failures', async () => {
    const { map, status, attribution, imageryLayers } = setup({ createProvider: () => Promise.reject(new Error('WebGL unavailable')) });
    await map.ready;
    expect(status.dataset.error).toBe('provider-failed');
    expect(status.hidden).toBe(false);
    expect(attribution.hidden).toBe(true);
    expect(imageryLayers.length).toBe(1);
  });

  it('removes only its vector layer and detaches errors before destroying a failed provider', async () => {
    const { map, status, attribution, provider, imageryLayers, grid } = setup();
    await map.ready;
    provider.destroy.mockImplementation(() => {
      expect(provider.errorEvent.numberOfListeners).toBe(0);
      provider.isDestroyed = true;
      provider.errorEvent.raiseEvent(new Error('cancelled render'));
    });
    provider.errorEvent.raiseEvent(new Error('tile failure'));
    expect(status.dataset.error).toBe('tile-failed');
    expect(status.hidden).toBe(false);
    expect(attribution.hidden).toBe(true);
    expect(imageryLayers.length).toBe(1);
    expect(imageryLayers.get(0)).toBe(grid);
    map.destroy();
    expect(provider.destroy).toHaveBeenCalledTimes(1);
  });

  it('aborts in-flight style loading on unload and clears its deadline', async () => {
    vi.useFakeTimers();
    const fetchImpl = vi.fn(() => new Promise(() => {}));
    const { map, createProvider, imageryLayers } = setup({ fetchImpl });
    map.destroy();
    await map.ready;
    expect(fetchImpl.mock.lastCall[1].signal.aborted).toBe(true);
    expect(createProvider).not.toHaveBeenCalled();
    expect(imageryLayers.length).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('times out provider initialization and destroys a late result without attaching it', async () => {
    vi.useFakeTimers();
    let resolveProvider;
    const createProvider = vi.fn(() => new Promise(resolve => { resolveProvider = resolve; }));
    const { map, provider, status, imageryLayers } = setup({ createProvider });
    await vi.advanceTimersByTimeAsync(10000);
    await map.ready;
    expect(status.dataset.error).toBe('provider-timeout');
    resolveProvider(provider);
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.destroy).toHaveBeenCalledTimes(1);
    expect(imageryLayers.length).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('discards a provider rejection arriving after unload', async () => {
    vi.useFakeTimers();
    let rejectProvider;
    const { map, imageryLayers, status } = setup({ createProvider: () => new Promise((_, reject) => { rejectProvider = reject; }) });
    await vi.advanceTimersByTimeAsync(0);
    map.destroy();
    await map.ready;
    rejectProvider(new Error('late failure'));
    await vi.advanceTimersByTimeAsync(0);
    expect(imageryLayers.length).toBe(1);
    expect(status.dataset.error).toBe('');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cleans up a provider when attachment fails', async () => {
    const { map, imageryLayers, provider, status } = setup();
    vi.spyOn(imageryLayers, 'addImageryProvider').mockImplementation(() => { throw new Error('attachment failed'); });
    await map.ready;
    expect(status.dataset.error).toBe('provider-failed');
    expect(provider.destroy).toHaveBeenCalledTimes(1);
    expect(imageryLayers.length).toBe(1);
  });
});
