import { readFileSync } from 'node:fs';
import { Resource } from 'cesium';
import { PbfWriter } from 'pbf';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { bindMapStyle } from './map-style.js';
import MVTImageryProvider, {
  evaluateFilter,
  evaluateStyleValue,
  formatTextField,
} from './mvt-imagery-provider.js';

function zigzag(n) {
  return (n << 1) ^ (n >> 31);
}

function cmd(id, count) {
  return (id & 0x7) | (count << 3);
}

/**
 * Encode a minimal valid MVT protobuf buffer using PbfWriter.
 * @param {Array<object>} layers - Layer definitions to encode.
 * @returns {Uint8Array} Encoded MVT protobuf bytes.
 */
function encodeMvt(layers) {
  const root = new PbfWriter();
  for (const layer of layers) {
    const layerPbf = new PbfWriter();
    // field 15: version = 2
    layerPbf.writeVarintField(15, 2);
    // field 1: name
    layerPbf.writeStringField(1, layer.name);
    // field 5: extent
    layerPbf.writeVarintField(5, layer.extent ?? 4096);

    const keys = [];
    const values = [];
    const keyIndex = new Map();
    const valIndex = new Map();

    for (const feat of layer.features) {
      const featPbf = new PbfWriter();
      if (feat.id !== undefined) {
        featPbf.writeVarintField(1, feat.id);
      }
      const tags = [];
      for (const [k, v] of Object.entries(feat.properties ?? {})) {
        if (!keyIndex.has(k)) {
          keyIndex.set(k, keys.length);
          keys.push(k);
        }
        const vKey = `${typeof v}:${String(v)}`;
        if (!valIndex.has(vKey)) {
          valIndex.set(vKey, values.length);
          values.push(v);
        }
        tags.push(keyIndex.get(k), valIndex.get(vKey));
      }
      if (tags.length > 0) {
        featPbf.writePackedVarint(2, tags);
      }
      featPbf.writeVarintField(3, feat.type);
      featPbf.writePackedVarint(4, feat.geometry);
      layerPbf.writeBytesField(2, featPbf.finish());
    }

    for (const k of keys) {
      layerPbf.writeStringField(3, k);
    }
    for (const v of values) {
      const valPbf = new PbfWriter();
      if (typeof v === 'string') valPbf.writeStringField(1, v);
      else if (typeof v === 'boolean') valPbf.writeBooleanField(7, v);
      else if (Number.isInteger(v) && v >= 0) valPbf.writeVarintField(5, v);
      else valPbf.writeDoubleField(3, Number(v));
      layerPbf.writeBytesField(4, valPbf.finish());
    }

    root.writeBytesField(3, layerPbf.finish());
  }
  return root.finish();
}

function createFakeCanvas() {
  const ops = [];
  const ctx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    globalAlpha: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    save: vi.fn(() => ops.push({ op: 'save' })),
    restore: vi.fn(() => ops.push({ op: 'restore' })),
    beginPath: vi.fn(() => ops.push({ op: 'beginPath' })),
    moveTo: vi.fn((x, y) => ops.push({ op: 'moveTo', x, y })),
    lineTo: vi.fn((x, y) => ops.push({ op: 'lineTo', x, y })),
    closePath: vi.fn(() => ops.push({ op: 'closePath' })),
    fill: vi.fn(rule => ops.push({ op: 'fill', rule, fillStyle: ctx.fillStyle, alpha: ctx.globalAlpha })),
    stroke: vi.fn(() => ops.push({ op: 'stroke', strokeStyle: ctx.strokeStyle, lineWidth: ctx.lineWidth })),
    setLineDash: vi.fn(dash => ops.push({ op: 'setLineDash', dash })),
    strokeText: vi.fn((text, x, y) => ops.push({ op: 'strokeText', text, x, y, strokeStyle: ctx.strokeStyle })),
    fillText: vi.fn((text, x, y) => ops.push({ op: 'fillText', text, x, y, fillStyle: ctx.fillStyle, font: ctx.font })),
  };
  return {
    width: 0,
    height: 0,
    ops,
    ctx,
    getContext: vi.fn(type => (type === '2d' ? ctx : null)),
  };
}

const loadStyle = (name, config = { tileUrlTemplate: 'http://tiles/{z}/{x}/{y}.mvt' }) => bindMapStyle(
  JSON.parse(readFileSync(new URL(`../public/map-styles/${name}.json`, import.meta.url), 'utf8')),
  config,
);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('evaluateStyleValue', () => {
  it('interpolates numeric zoom stops and steps discrete string stops', () => {
    const numericStops = { stops: [[0, 2], [6, 8], [14, 16]] };
    expect(evaluateStyleValue(numericStops, -1)).toBe(2);
    expect(evaluateStyleValue(numericStops, 0)).toBe(2);
    expect(evaluateStyleValue(numericStops, 3)).toBe(5);
    expect(evaluateStyleValue(numericStops, 14)).toBe(16);
    expect(evaluateStyleValue(numericStops, 20)).toBe(16);

    const stringStops = { stops: [[2, '{ABBREV}'], [4, '{NAME}']] };
    expect(evaluateStyleValue(stringStops, 1)).toBe('{ABBREV}');
    expect(evaluateStyleValue(stringStops, 3)).toBe('{ABBREV}');
    expect(evaluateStyleValue(stringStops, 4)).toBe('{NAME}');
  });

  it('evaluates match and get expressions with fallback', () => {
    const expr = [
      'match', ['get', 'kind'],
      'forest', '#0f2a1f',
      ['glacier', 'ice'], '#1b2738',
      '#152235',
    ];
    expect(evaluateStyleValue(expr, 5, { kind: 'forest' })).toBe('#0f2a1f');
    expect(evaluateStyleValue(expr, 5, { kind: 'ice' })).toBe('#1b2738');
    expect(evaluateStyleValue(expr, 5, { kind: 'desert' })).toBe('#152235');
    expect(evaluateStyleValue('#abc', 5)).toBe('#abc');
    expect(evaluateStyleValue(['Open Sans Regular'], 5)).toEqual(['Open Sans Regular']);
  });
});

describe('evaluateFilter and formatTextField', () => {
  it('evaluates compound and comparison filters across properties and $type', () => {
    expect(evaluateFilter(undefined, { a: 1 })).toBe(true);
    expect(evaluateFilter(['all', ['==', 'kind', 'locality'], ['<=', 'min_zoom', 4]], { kind: 'locality', min_zoom: 3 })).toBe(true);
    expect(evaluateFilter(['all', ['==', 'kind', 'locality'], ['<=', 'min_zoom', 4]], { kind: 'locality', min_zoom: 6 })).toBe(false);
    expect(evaluateFilter(['any', ['==', 'kind', 'highway'], ['==', 'kind', 'major_road']], { kind: 'major_road' })).toBe(true);
    expect(evaluateFilter(['any', ['==', 'kind', 'highway']], { kind: 'path' })).toBe(false);
    expect(evaluateFilter(['none', ['==', 'name', 'Restricted']], { name: 'Open' })).toBe(true);
    expect(evaluateFilter(['none', ['==', 'name', 'Restricted']], { name: 'Restricted' })).toBe(false);
    expect(evaluateFilter(['!=', 'name', 'International Date Line'], { name: 'Equator' })).toBe(true);
    expect(evaluateFilter(['<', 'rank', 5], { rank: 3 })).toBe(true);
    expect(evaluateFilter(['>', 'rank', 5], { rank: 7 })).toBe(true);
    expect(evaluateFilter(['>=', 'rank', 5], { rank: 5 })).toBe(true);
    expect(evaluateFilter(['in', 'class', 'primary', 'secondary'], { class: 'secondary' })).toBe(true);
    expect(evaluateFilter(['!in', 'class', 'primary'], { class: 'tertiary' })).toBe(true);
    expect(evaluateFilter(['has', 'name'], { name: 'USA' })).toBe(true);
    expect(evaluateFilter(['!has', 'ref'], { name: 'USA' })).toBe(true);
    expect(evaluateFilter(['==', '$type', 'Polygon'], {}, 3)).toBe(true);
  });

  it('formats text-field templates and applies text-transform', () => {
    expect(formatTextField('{ABBREV}', { ABBREV: 'usa' }, 'uppercase')).toBe('USA');
    expect(formatTextField('{NAME}', { NAME: 'Canada' }, 'lowercase')).toBe('canada');
    expect(formatTextField('{missing}', {}, 'none')).toBe('');
    expect(formatTextField('', { NAME: 'Test' })).toBe('');
  });
});

describe('MVTImageryProvider', () => {
  it('renders embedded GeoJSON background, MVT polygons, dashed lines, and non-overlapping labels', async () => {
    const mvtBytes = encodeMvt([
      {
        name: 'countries',
        features: [
          {
            id: 1,
            type: 3, // Polygon
            properties: { name: 'United States' },
            geometry: [
              cmd(1, 1), zigzag(512), zigzag(512),
              cmd(2, 3), zigzag(1024), zigzag(0), zigzag(0), zigzag(1024), zigzag(-1024), zigzag(0),
              cmd(7, 1),
            ],
          },
        ],
      },
      {
        name: 'geolines',
        features: [
          {
            id: 2,
            type: 2, // LineString
            properties: { name: 'Equator' },
            geometry: [
              cmd(1, 1), zigzag(1024), zigzag(2048),
              cmd(2, 1), zigzag(2048), zigzag(0),
            ],
          },
        ],
      },
      {
        name: 'centroids',
        features: [
          {
            id: 3,
            type: 1, // Point at tile center
            properties: { ABBREV: 'usa', NAME: 'United States' },
            geometry: [cmd(1, 1), zigzag(2048), zigzag(2048)],
          },
          {
            id: 4,
            type: 1, // Overlapping point at same position (should be skipped by collision check)
            properties: { ABBREV: 'dup', NAME: 'Duplicate' },
            geometry: [cmd(1, 1), zigzag(2048), zigzag(2048)],
          },
          {
            id: 5,
            type: 1, // Edge point out of bounds (should be skipped)
            properties: { ABBREV: 'edge', NAME: 'Edge' },
            geometry: [cmd(1, 1), zigzag(10), zigzag(10)],
          },
        ],
      },
    ]);

    const fetchImpl = vi.fn(function fetchCheck() {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError('Illegal invocation');
      }
      return Promise.resolve({
        ok: true,
        status: 200,
        arrayBuffer: async () => mvtBytes.buffer.slice(mvtBytes.byteOffset, mvtBytes.byteOffset + mvtBytes.byteLength),
      });
    });

    const provider = await MVTImageryProvider.fromUrl(loadStyle('world'), {
      fetchImpl,
      createCanvas: createFakeCanvas,
    });

    expect(provider.ready).toBe(true);
    expect(provider.minimumLevel).toBe(0);
    expect(provider.maximumLevel).toBe(6);
    expect(provider.pickFeatures()).toBeUndefined();
    expect(provider.requestImage(0, 0, 7)).toBeUndefined();

    const canvas = await provider.requestImage(1, 1, 2);
    expect(fetchImpl).toHaveBeenCalledWith('http://tiles/2/1/1.mvt', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    expect(canvas.width).toBe(512);
    expect(canvas.height).toBe(512);

    const fillOps = canvas.ops.filter(o => o.op === 'fill');
    const strokeOps = canvas.ops.filter(o => o.op === 'stroke');
    const dashOps = canvas.ops.filter(o => o.op === 'setLineDash');
    const textOps = canvas.ops.filter(o => o.op === 'fillText');

    // Background GeoJSON fill + countries-fill
    expect(fillOps.length).toBeGreaterThanOrEqual(2);
    expect(fillOps[0].fillStyle).toBe('#05080f');
    // Coastline + countries-boundary + dashed geolines
    expect(strokeOps.length).toBeGreaterThanOrEqual(3);
    expect(dashOps.length).toBeGreaterThanOrEqual(1);
    // Equator label + USA centroid label (duplicate & edge labels suppressed)
    expect(textOps.map(t => t.text)).toEqual(['Equator', 'usa']);
  });

  it('handles HTTP 204 empty tiles without raising errorEvent and raises errorEvent on HTTP 500', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 204 })
      .mockResolvedValueOnce({ ok: false, status: 500 });

    const provider = await MVTImageryProvider.fromUrl(loadStyle('v4'), {
      fetchImpl,
      createCanvas: createFakeCanvas,
    });
    const onError = vi.fn();
    provider.errorEvent.addEventListener(onError);

    const emptyCanvas = await provider.requestImage(0, 0, 1);
    expect(emptyCanvas.width).toBe(512);
    expect(onError).not.toHaveBeenCalled();

    await expect(provider.requestImage(0, 0, 1)).rejects.toThrow('Tile HTTP 500');
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('loads style from URL string via Cesium Resource and aborts in-flight requests on destroy', async () => {
    vi.spyOn(Resource.prototype, 'fetchJson').mockResolvedValueOnce(loadStyle('v4'));
    let capturedSignal;
    const fetchImpl = vi.fn((_url, { signal }) => {
      capturedSignal = signal;
      return new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      });
    });

    const provider = new MVTImageryProvider({
      style: 'http://example.com/style.json',
      fetchImpl,
      createCanvas: createFakeCanvas,
    });
    await provider.readyPromise;
    expect(provider.style.name).toBe('Protomaps v4');

    const onError = vi.fn();
    provider.errorEvent.addEventListener(onError);

    const pending = provider.requestImage(0, 0, 1);
    provider.destroy();
    expect(provider.isDestroyed).toBe(true);
    expect(capturedSignal.aborted).toBe(true);
    await expect(pending).rejects.toThrow('aborted');
    expect(onError).not.toHaveBeenCalled();
    expect(provider.requestImage(0, 0, 1)).toBeUndefined();
  });

  it('reads vector tiles directly from a PMTiles archive and handles missing tiles cleanly', async () => {
    const mvtBytes = encodeMvt([
      {
        name: 'countries',
        features: [
          {
            id: 1,
            type: 3,
            properties: { NAME: 'Testland' },
            geometry: [
              cmd(1, 1), zigzag(512), zigzag(512),
              cmd(2, 3), zigzag(1024), zigzag(0), zigzag(0), zigzag(1024), zigzag(-1024), zigzag(0),
              cmd(7, 1),
            ],
          },
        ],
      },
    ]);
    const pmtilesArchive = {
      getZxy: vi.fn(async (z, x, y, signal) => {
        expect(signal).toBeInstanceOf(AbortSignal);
        if (z === 1 && x === 0 && y === 0) {
          return { data: mvtBytes.buffer.slice(mvtBytes.byteOffset, mvtBytes.byteOffset + mvtBytes.byteLength) };
        }
        return undefined;
      }),
    };

    const style = loadStyle('world', { pmtilesUrl: '/tiledata/world.pmtiles', tileUrlTemplate: null });
    const provider = await MVTImageryProvider.fromUrl(style, {
      pmtilesArchive,
      createCanvas: createFakeCanvas,
    });

    const onError = vi.fn();
    provider.errorEvent.addEventListener(onError);

    const tileCanvas = await provider.requestImage(0, 0, 1);
    expect(pmtilesArchive.getZxy).toHaveBeenCalledWith(1, 0, 0, expect.any(AbortSignal));
    const tileFills = tileCanvas.ops.filter(o => o.op === 'fill').map(o => o.fillStyle);
    expect(tileFills).toContain('#05080f');
    expect(tileFills).toContain('#0b1220');

    const oceanCanvas = await provider.requestImage(1, 1, 1);
    const oceanFills = oceanCanvas.ops.filter(o => o.op === 'fill').map(o => o.fillStyle);
    expect(oceanFills.length).toBeGreaterThanOrEqual(1);
    expect(oceanFills.every(color => color === '#05080f')).toBe(true);
    expect(onError).not.toHaveBeenCalled();
  });

  it('aborts in-flight PMTiles tile reads on destroy without raising errorEvent', async () => {
    let capturedSignal;
    const pmtilesArchive = {
      getZxy: vi.fn((_z, _x, _y, signal) => {
        capturedSignal = signal;
        return new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => reject(new Error('pmtiles aborted')), { once: true });
        });
      }),
    };

    const style = loadStyle('world', { pmtilesUrl: '/tiledata/world.pmtiles', tileUrlTemplate: null });
    const provider = await MVTImageryProvider.fromUrl(style, {
      pmtilesArchive,
      createCanvas: createFakeCanvas,
    });
    const onError = vi.fn();
    provider.errorEvent.addEventListener(onError);

    const pending = provider.requestImage(0, 0, 1);
    provider.destroy();
    expect(capturedSignal.aborted).toBe(true);
    await expect(pending).rejects.toThrow('pmtiles aborted');
    expect(onError).not.toHaveBeenCalled();
  });

  it('raises errorEvent and aborts the local controller when an active PMTiles tile read fails', async () => {
    let capturedSignal;
    const failingArchive = {
      getZxy: vi.fn((_z, _x, _y, signal) => {
        capturedSignal = signal;
        return Promise.reject(new Error('Bad response code: 500'));
      }),
    };
    const style = loadStyle('world', { pmtilesUrl: '/tiledata/world.pmtiles', tileUrlTemplate: null });
    const provider = await MVTImageryProvider.fromUrl(style, {
      pmtilesArchive: failingArchive,
      createCanvas: createFakeCanvas,
    });
    const onError = vi.fn();
    provider.errorEvent.addEventListener(onError);

    await expect(provider.requestImage(0, 0, 1)).rejects.toThrow('Bad response code: 500');
    expect(capturedSignal.aborted).toBe(true);
    expect(onError).toHaveBeenCalledTimes(1);
  });

  it('aborts the local controller when an HTTP tile override request fails', async () => {
    let capturedSignal;
    const fetchImpl = vi.fn((_url, opts) => {
      capturedSignal = opts.signal;
      return Promise.resolve({ ok: false, status: 500 });
    });
    const style = loadStyle('world');
    const provider = await MVTImageryProvider.fromUrl(style, {
      fetchImpl,
      createCanvas: createFakeCanvas,
    });

    await expect(provider.requestImage(0, 0, 1)).rejects.toThrow('Tile HTTP 500');
    expect(capturedSignal.aborted).toBe(true);
  });
});
