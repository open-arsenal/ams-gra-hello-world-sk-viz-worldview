import { Credit, DefaultProxy, Event, Resource, WebMercatorTilingScheme } from 'cesium';
import { VectorTile } from '@mapbox/vector-tile';
import GeoJSONVT from 'geojson-vt';
import { PbfReader } from 'pbf';
import { createPmtilesArchive } from './map-style.js';

const DEFAULT_EXTENT = 4096;
const DEFAULT_TILE_SIZE = 512;
const FEATURE_TYPES = ['', 'Point', 'LineString', 'Polygon'];

/**
 * Evaluate a Mapbox GL style property value or expression at a given zoom level and feature properties.
 * @param {*} expr - Style property value, stops object, or expression array.
 * @param {number} zoom - Tile zoom level.
 * @param {Record<string, *>} [properties={}] - Feature properties.
 * @returns {*} Resolved property value.
 */
export function evaluateStyleValue(expr, zoom, properties = {}) {
  if (expr === null || expr === undefined || typeof expr !== 'object') {
    return expr;
  }
  if (Array.isArray(expr)) {
    const op = expr[0];
    if (op === 'get' && typeof expr[1] === 'string') {
      return properties[expr[1]];
    }
    if (op === 'match' && expr.length >= 4) {
      const input = evaluateStyleValue(expr[1], zoom, properties);
      const fallback = evaluateStyleValue(expr[expr.length - 1], zoom, properties);
      for (let i = 2; i < expr.length - 1; i += 2) {
        const label = expr[i];
        const matched = Array.isArray(label) ? label.includes(input) : label === input;
        if (matched) {
          return evaluateStyleValue(expr[i + 1], zoom, properties);
        }
      }
      return fallback;
    }
    return expr;
  }
  if (Array.isArray(expr.stops) && expr.stops.length > 0) {
    const stops = expr.stops;
    if (zoom <= stops[0][0]) return stops[0][1];
    if (zoom >= stops[stops.length - 1][0]) return stops[stops.length - 1][1];
    for (let i = 0; i < stops.length - 1; i += 1) {
      const [z0, v0] = stops[i];
      const [z1, v1] = stops[i + 1];
      if (zoom >= z0 && zoom <= z1) {
        if (typeof v0 === 'number' && typeof v1 === 'number' && z1 > z0) {
          const t = (zoom - z0) / (z1 - z0);
          return v0 + (v1 - v0) * t;
        }
        return v0;
      }
    }
  }
  return expr;
}

/**
 * Evaluate a Mapbox GL style filter expression against a feature.
 * @param {Array|undefined} filter - Mapbox GL filter specification.
 * @param {Record<string, *>} [properties={}] - Feature properties.
 * @param {number} [featureType=0] - MVT geometry type (1=Point, 2=LineString, 3=Polygon).
 * @returns {boolean} True when the feature matches the filter.
 */
export function evaluateFilter(filter, properties = {}, featureType = 0) {
  if (!Array.isArray(filter) || filter.length === 0) return true;
  const op = filter[0];
  if (op === 'all') {
    for (let i = 1; i < filter.length; i += 1) {
      if (!evaluateFilter(filter[i], properties, featureType)) return false;
    }
    return true;
  }
  if (op === 'any') {
    for (let i = 1; i < filter.length; i += 1) {
      if (evaluateFilter(filter[i], properties, featureType)) return true;
    }
    return false;
  }
  if (op === 'none') {
    for (let i = 1; i < filter.length; i += 1) {
      if (evaluateFilter(filter[i], properties, featureType)) return false;
    }
    return true;
  }
  const key = filter[1];
  if (op === 'has') return Object.hasOwn(properties, key);
  if (op === '!has') return !Object.hasOwn(properties, key);
  const actual = key === '$type' ? FEATURE_TYPES[featureType] : properties[key];
  const expected = filter[2];
  if (op === '==') return actual === expected;
  if (op === '!=') return actual !== expected;
  if (op === '<') return typeof actual === 'number' && actual < expected;
  if (op === '<=') return typeof actual === 'number' && actual <= expected;
  if (op === '>') return typeof actual === 'number' && actual > expected;
  if (op === '>=') return typeof actual === 'number' && actual >= expected;
  if (op === 'in') return filter.slice(2).includes(actual);
  if (op === '!in') return !filter.slice(2).includes(actual);
  return true;
}

/**
 * Format a label string from a Mapbox text-field template and text-transform rule.
 * @param {string} template - Template string such as "{name}".
 * @param {Record<string, *>} properties - Feature properties.
 * @param {string} [transform='none'] - Optional text transform ("uppercase", "lowercase", "none").
 * @returns {string} Resolved label text.
 */
export function formatTextField(template, properties, transform = 'none') {
  if (typeof template !== 'string' || !template) return '';
  const replaced = template.replace(/\{([^}]+)\}/g, (_, key) => {
    const val = properties?.[key];
    return val === undefined || val === null ? '' : String(val);
  }).trim();
  if (!replaced) return '';
  if (transform === 'uppercase') return replaced.toUpperCase();
  if (transform === 'lowercase') return replaced.toLowerCase();
  return replaced;
}

function normalizeRings(geometry) {
  return geometry.map(ring => ring.map(pt => (Array.isArray(pt) ? { x: pt[0], y: pt[1] } : pt)));
}

function drawPathRings(ctx, rings, scale, close) {
  ctx.beginPath();
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 1) {
      const x = ring[i].x * scale;
      const y = ring[i].y * scale;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    if (close) ctx.closePath();
  }
}

function findAnchorPoint(rings, featureType, scale) {
  if (!rings.length || !rings[0].length) return null;
  const ring = rings[0];
  if (featureType === 1 || ring.length === 1) {
    return { x: ring[0].x * scale, y: ring[0].y * scale };
  }
  const mid = ring[Math.floor(ring.length / 2)];
  return { x: mid.x * scale, y: mid.y * scale };
}

/**
 * CesiumJS ImageryProvider that renders Mapbox/MapLibre GL v8 vector tile styles onto 2D canvases.
 */
export default class MVTImageryProvider {
  /**
   * Create an MVTImageryProvider instance.
   * @param {object} [options={}] - Provider configuration options.
   */
  constructor(options = {}) {
    this._destroyed = false;
    this.ready = false;
    this.tilingScheme = options.tilingScheme ?? new WebMercatorTilingScheme();
    this.rectangle = this.tilingScheme.rectangle;
    this.tileSize = options.tileSize || DEFAULT_TILE_SIZE;
    this.tileWidth = this.tileSize;
    this.tileHeight = this.tileSize;
    this.maximumLevel = options.maximumLevel ?? 18;
    this.minimumLevel = options.minimumLevel ?? 0;
    this.tileDiscardPolicy = undefined;
    this._error = new Event();
    this.credit = new Credit(options.credit || '', false);
    this.proxy = new DefaultProxy('');
    this.hasAlphaChannel = options.hasAlphaChannel ?? true;
    this._fetchImpl = options.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this._createCanvas = options.createCanvas ?? (() => document.createElement('canvas'));
    this._activeControllers = new Set();
    this._geojsonIndices = new Map();
    this._style = null;
    this._tileUrlTemplate = '';
    this._pmtilesArchive = options.pmtilesArchive
      ?? (options.pmtilesUrl ? createPmtilesArchive(options.pmtilesUrl, { fetchImpl: options.fetchImpl }) : null);
    if (options.style !== undefined) {
      this.readyPromise = this._build(options.style, options).then(() => true);
    }
  }

  /**
   * Get the resolved style specification object.
   * @returns {object|null} Style specification.
   */
  get style() {
    return this._style;
  }

  /**
   * Check whether this provider has been destroyed.
   * @returns {boolean} True when destroyed.
   */
  get isDestroyed() {
    return this._destroyed;
  }

  /**
   * Get the Cesium event raised when tile loading or style loading fails.
   * @returns {Event} Error event.
   */
  get errorEvent() {
    return this._error;
  }

  /**
   * Build and initialize an MVTImageryProvider from a style object, URL, or Cesium Resource.
   * @param {object|string|Resource} url - Mapbox style object, URL string, or Cesium Resource.
   * @param {object} [options={}] - Provider options.
   * @returns {Promise<MVTImageryProvider>} Initialized imagery provider.
   */
  static async fromUrl(url, options = {}) {
    const provider = new MVTImageryProvider(options);
    await provider._build(url, options);
    return provider;
  }

  async _preLoad(data) {
    let resource = data;
    if (typeof resource === 'string') {
      resource = new Resource({ url: resource });
    }
    if (resource instanceof Resource) {
      return resource.fetchJson().catch(error => {
        this._error.raiseEvent(error);
        throw error;
      });
    }
    if (!resource || typeof resource !== 'object') {
      const error = new Error('Invalid map style.');
      this._error.raiseEvent(error);
      throw error;
    }
    return resource;
  }

  async _build(url, options = {}) {
    const style = await this._preLoad(url);
    this._style = style;
    const mapSource = style.sources?.map;
    this._tileUrlTemplate = mapSource?.tiles?.[0] ?? '';
    if (options.pmtilesArchive !== undefined) {
      this._pmtilesArchive = options.pmtilesArchive;
    } else if (options.pmtilesUrl && !this._pmtilesArchive) {
      this._pmtilesArchive = createPmtilesArchive(options.pmtilesUrl, { fetchImpl: options.fetchImpl });
    }
    if (options.minimumLevel === undefined && Number.isInteger(mapSource?.minzoom)) {
      this.minimumLevel = mapSource.minzoom;
    }
    if (options.maximumLevel === undefined && Number.isInteger(mapSource?.maxzoom)) {
      this.maximumLevel = mapSource.maxzoom;
    }
    this._geojsonIndices.clear();
    for (const [name, source] of Object.entries(style.sources ?? {})) {
      if (source?.type === 'geojson' && source.data && typeof source.data === 'object') {
        this._geojsonIndices.set(name, new GeoJSONVT(source.data, {
          maxZoom: Math.max(this.maximumLevel, 14),
          indexMaxZoom: 5,
          extent: DEFAULT_EXTENT,
        }));
      }
    }
    this.readyPromise = Promise.resolve(true);
    this.ready = true;
  }

  _createTileCanvas() {
    const canvas = this._createCanvas();
    canvas.width = this.tileSize;
    canvas.height = this.tileSize;
    return canvas;
  }

  async _fetchVectorTile(x, y, level) {
    if (this._pmtilesArchive) {
      const controller = new AbortController();
      this._activeControllers.add(controller);
      try {
        const result = await this._pmtilesArchive.getZxy(level, x, y, controller.signal);
        if (!result?.data || result.data.byteLength === 0) return null;
        return new VectorTile(new PbfReader(new Uint8Array(result.data)));
      } catch (error) {
        if (!controller.signal.aborted) {
          controller.abort(error);
        }
        throw error;
      } finally {
        this._activeControllers.delete(controller);
      }
    }
    if (!this._tileUrlTemplate) return null;
    const url = this._tileUrlTemplate
      .replace('{z}', String(level))
      .replace('{x}', String(x))
      .replace('{y}', String(y));
    const controller = new AbortController();
    this._activeControllers.add(controller);
    try {
      const fetchImpl = this._fetchImpl;
      const response = await fetchImpl(url, { signal: controller.signal });
      if (response.status === 204 || response.status === 404) {
        return null;
      }
      if (!response.ok) {
        throw new Error(`Tile HTTP ${response.status}`);
      }
      const buffer = await response.arrayBuffer();
      if (!buffer || buffer.byteLength === 0) return null;
      return new VectorTile(new PbfReader(new Uint8Array(buffer)));
    } catch (error) {
      if (!controller.signal.aborted) {
        controller.abort(error);
      }
      throw error;
    } finally {
      this._activeControllers.delete(controller);
    }
  }

  _collectLayerFeatures(layer, vectorTile, x, y, level) {
    if (layer.source === 'map') {
      const vtLayer = vectorTile?.layers?.[layer['source-layer']];
      if (!vtLayer) return [];
      const extent = vtLayer.extent || DEFAULT_EXTENT;
      const items = [];
      for (let i = 0; i < vtLayer.length; i += 1) {
        const feature = vtLayer.feature(i);
        if (evaluateFilter(layer.filter, feature.properties, feature.type)) {
          items.push({
            type: feature.type,
            properties: feature.properties,
            extent,
            rings: feature.loadGeometry(),
          });
        }
      }
      return items;
    }
    const index = this._geojsonIndices.get(layer.source);
    const tile = index?.getTile(level, x, y);
    if (!tile?.features?.length) return [];
    const items = [];
    for (const feature of tile.features) {
      const props = feature.tags ?? {};
      if (evaluateFilter(layer.filter, props, feature.type)) {
        const rawGeom = feature.type === 1 ? [feature.geometry] : feature.geometry;
        items.push({
          type: feature.type,
          properties: props,
          extent: DEFAULT_EXTENT,
          rings: normalizeRings(rawGeom),
        });
      }
    }
    return items;
  }

  _renderTile(ctx, vectorTile, x, y, level) {
    const layers = this._style?.layers ?? [];
    const placedBoxes = [];

    for (const layer of layers) {
      if (layer.layout?.visibility === 'none') continue;
      if (typeof layer.minzoom === 'number' && level < layer.minzoom) continue;
      if (typeof layer.maxzoom === 'number' && level > layer.maxzoom) continue;

      const features = this._collectLayerFeatures(layer, vectorTile, x, y, level);
      if (!features.length) continue;

      const paint = layer.paint ?? {};
      const layout = layer.layout ?? {};

      for (const feature of features) {
        const scale = this.tileSize / feature.extent;
        const props = feature.properties;

        if (layer.type === 'fill') {
          const fillColor = evaluateStyleValue(paint['fill-color'], level, props) ?? '#000000';
          const fillOpacity = evaluateStyleValue(paint['fill-opacity'], level, props) ?? 1;
          ctx.save();
          ctx.fillStyle = fillColor;
          ctx.globalAlpha = fillOpacity;
          drawPathRings(ctx, feature.rings, scale, true);
          ctx.fill('evenodd');
          ctx.restore();
        } else if (layer.type === 'line') {
          const lineColor = evaluateStyleValue(paint['line-color'], level, props) ?? '#ffffff';
          const lineWidth = evaluateStyleValue(paint['line-width'], level, props) ?? 1;
          const lineOpacity = evaluateStyleValue(paint['line-opacity'], level, props) ?? 1;
          const dashArray = evaluateStyleValue(paint['line-dasharray'], level, props);
          ctx.save();
          ctx.strokeStyle = lineColor;
          ctx.lineWidth = lineWidth;
          ctx.globalAlpha = lineOpacity;
          ctx.lineCap = evaluateStyleValue(layout['line-cap'], level, props) ?? 'butt';
          ctx.lineJoin = evaluateStyleValue(layout['line-join'], level, props) ?? 'miter';
          if (Array.isArray(dashArray)) {
            ctx.setLineDash(dashArray.map(d => d * lineWidth));
          }
          drawPathRings(ctx, feature.rings, scale, feature.type === 3);
          ctx.stroke();
          ctx.restore();
        } else if (layer.type === 'symbol') {
          const rawField = evaluateStyleValue(layout['text-field'], level, props);
          const transform = evaluateStyleValue(layout['text-transform'], level, props) ?? 'none';
          const label = formatTextField(rawField, props, transform);
          if (!label) continue;
          const anchor = findAnchorPoint(feature.rings, feature.type, scale);
          if (!anchor) continue;
          const textSize = evaluateStyleValue(layout['text-size'], level, props) ?? 12;
          const fontStack = evaluateStyleValue(layout['text-font'], level, props);
          const fontName = Array.isArray(fontStack) ? fontStack.join(' ') : String(fontStack ?? '');
          const weight = /bold|semibold|medium/i.test(fontName) ? '600' : '400';
          const widthEst = label.length * textSize * 0.6;
          const box = {
            x0: anchor.x - widthEst / 2,
            y0: anchor.y - textSize / 2,
            x1: anchor.x + widthEst / 2,
            y1: anchor.y + textSize / 2,
          };
          if (box.x0 < 2 || box.y0 < 2 || box.x1 > this.tileSize - 2 || box.y1 > this.tileSize - 2) {
            continue;
          }
          if (placedBoxes.some(b => !(box.x1 < b.x0 || box.x0 > b.x1 || box.y1 < b.y0 || box.y0 > b.y1))) {
            continue;
          }
          placedBoxes.push(box);

          const textColor = evaluateStyleValue(paint['text-color'], level, props) ?? '#ffffff';
          const haloColor = evaluateStyleValue(paint['text-halo-color'], level, props) ?? '#000000';
          const haloWidth = evaluateStyleValue(paint['text-halo-width'], level, props) ?? 0;

          ctx.save();
          ctx.font = `${weight} ${textSize}px "Noto Sans", "Open Sans", sans-serif`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          if (haloWidth > 0) {
            ctx.strokeStyle = haloColor;
            ctx.lineWidth = haloWidth * 2;
            ctx.lineJoin = 'round';
            ctx.strokeText(label, anchor.x, anchor.y);
          }
          ctx.fillStyle = textColor;
          ctx.fillText(label, anchor.x, anchor.y);
          ctx.restore();
        }
      }
    }
  }

  /**
   * Request a rendered tile canvas image for the specified tile coordinates.
   * @param {number} x - Tile X coordinate.
   * @param {number} y - Tile Y coordinate.
   * @param {number} level - Tile zoom level.
   * @returns {Promise<HTMLCanvasElement>|undefined} Rendered tile canvas promise.
   */
  requestImage(x, y, level) {
    if (this._destroyed || level < this.minimumLevel || level > this.maximumLevel) {
      return undefined;
    }
    return this._fetchVectorTile(x, y, level).then(
      vectorTile => {
        const canvas = this._createTileCanvas();
        const ctx = canvas.getContext('2d');
        if (ctx && !this._destroyed) {
          this._renderTile(ctx, vectorTile, x, y, level);
        }
        return canvas;
      },
      error => {
        if (!this._destroyed) {
          this._error.raiseEvent(error);
        }
        throw error;
      },
    );
  }

  /**
   * Feature picking is not used by the optional basemap layer.
   * @returns {undefined} Always undefined.
   */
  pickFeatures() {
    return undefined;
  }

  /**
   * Cancel in-flight tile requests and release cached indices.
   */
  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    for (const controller of this._activeControllers) {
      controller.abort();
    }
    this._activeControllers.clear();
    this._geojsonIndices.clear();
  }
}
