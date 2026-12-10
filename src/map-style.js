import { FetchSource, PMTiles } from 'pmtiles';

/** Optional-map failures are separate from live-feed errors. */
export class MapError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'MapError';
    this.code = code;
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const hasText = value => typeof value === 'string' && value.trim() !== '';

class AbortableFetchSource extends FetchSource {
  constructor(url) {
    super(url);
    this._defaultSignal = undefined;
  }

  setDefaultSignal(signal) {
    this._defaultSignal = signal;
  }

  getBytes(offset, length, passedSignal, etag) {
    return super.getBytes(offset, length, passedSignal ?? this._defaultSignal, etag);
  }
}

class CustomFetchSource {
  constructor(url, fetchImpl) {
    this.url = url;
    this._fetchImpl = fetchImpl;
    this._defaultSignal = undefined;
  }

  getKey() {
    return this.url;
  }

  setDefaultSignal(signal) {
    this._defaultSignal = signal;
  }

  async getBytes(offset, length, passedSignal) {
    const signal = passedSignal ?? this._defaultSignal;
    const fetchImpl = this._fetchImpl;
    const response = await fetchImpl(this.url, {
      signal,
      headers: { Range: `bytes=${offset}-${offset + length - 1}` },
    });
    if (!response.ok && response.status !== 206) {
      throw new Error(`Bad response code: ${response.status}`);
    }
    const contentLength = response.headers?.get?.('Content-Length');
    const parsedLength = contentLength === null || contentLength === undefined || contentLength === ''
      ? NaN
      : Number(contentLength);
    if (response.status === 200 && (!Number.isFinite(parsedLength) || parsedLength > length)) {
      throw new Error('Server returned full response instead of HTTP byte range.');
    }
    const data = await response.arrayBuffer();
    const etag = response.headers?.get?.('Etag');
    return {
      data,
      etag: etag && !etag.startsWith('W/') ? etag : undefined,
      cacheControl: response.headers?.get?.('Cache-Control') || undefined,
      expires: response.headers?.get?.('Expires') || undefined,
    };
  }
}

/**
 * Create a PMTiles archive reader backed by HTTP byte-range requests.
 * Uses the native pmtiles FetchSource in browsers and a fetch-adapter Source
 * when a custom fetch implementation is supplied (e.g., in tests).
 * @param {string} url - Same-origin or remote URL of the `.pmtiles` archive.
 * @param {object} [options] - Optional custom fetch implementation.
 * @returns {PMTiles} Lazy PMTiles archive reader.
 */
export function createPmtilesArchive(url, { fetchImpl } = {}) {
  const source = fetchImpl && fetchImpl !== globalThis.fetch
    ? new CustomFetchSource(url, fetchImpl)
    : new AbortableFetchSource(url);
  return new PMTiles(source);
}

/** Validate a default version-8 template. Paint/layout expressions belong to the renderer. */
export function validateMapStyle(style) {
  const invalid = () => { throw new MapError('invalid-style', 'Missing or invalid map style.'); };
  if (!isObject(style) || style.version !== 8 || !isObject(style.sources)) invalid();
  const source = style.sources.map;
  if (!isObject(source) || source.type !== 'vector'
    || source.minzoom !== 0 || !Number.isInteger(source.maxzoom)
    || source.maxzoom < 0 || source.maxzoom > 24
    || Object.hasOwn(source, 'url') || Object.hasOwn(style, 'sprite')) invalid();
  for (const [name, overlay] of Object.entries(style.sources)) {
    if (name === 'map') continue;
    // Default overlays may embed GeoJSON, but cannot introduce network endpoints.
    if (!isObject(overlay) || overlay.type !== 'geojson' || !isObject(overlay.data)
      || Object.hasOwn(overlay, 'url')) invalid();
  }
  if (!Array.isArray(style.layers) || style.layers.length === 0) invalid();
  const ids = new Set();
  for (const layer of style.layers) {
    if (!isObject(layer) || !hasText(layer.id) || ids.has(layer.id)) invalid();
    ids.add(layer.id);
    if (layer.source === 'map') {
      if (!hasText(layer['source-layer'])) invalid();
    } else if (!hasText(layer.source) || !Object.hasOwn(style.sources, layer.source)
      || Object.hasOwn(layer, 'source-layer')) invalid();
  }
  const metadata = style.metadata?.worldview;
  if (!isObject(metadata) || !hasText(metadata.attribution?.text)) invalid();
  try {
    const url = new URL(metadata.attribution.url);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') invalid();
  } catch {
    invalid();
  }
  if (Object.hasOwn(metadata, 'notice') && typeof metadata.notice !== 'string') invalid();
  return style;
}

/** Require the archive's source layers, excluding embedded GeoJSON layers. */
export function validateMapMetadata(style, metadata) {
  if (!Array.isArray(metadata?.vector_layers)
    || metadata.vector_layers.some(layer => !hasText(layer?.id))) {
    throw new MapError('metadata-unavailable', 'Archive metadata is unavailable or invalid.');
  }
  const available = new Set(metadata.vector_layers.map(layer => layer.id));
  if (style.layers.some(layer => layer.source === 'map' && !available.has(layer['source-layer']))) {
    throw new MapError('source-layer-mismatch', 'Map style and archive source layers do not match.');
  }
}

/** Bind runtime endpoints on a copy; templates cannot override selected endpoints. */
export function bindMapStyle(template, config) {
  validateMapStyle(template);
  const style = structuredClone(template);
  if (config.tileUrlTemplate) {
    style.sources.map.tiles = [config.tileUrlTemplate];
  } else {
    delete style.sources.map.tiles;
  }
  delete style.glyphs;
  return style;
}

/** Execute an async map operation within five seconds, honoring external cancellation. */
async function withMapTimeout(operation, code, { signal }) {
  const controller = new AbortController();
  const cancel = () => controller.abort(new MapError('map-cancelled', 'Map loading cancelled.'));
  const timer = setTimeout(() => controller.abort(new MapError(code, 'Map request timed out.')), 5000);
  signal?.addEventListener('abort', cancel, { once: true });
  let onAbort;
  try {
    if (signal?.aborted) cancel();
    if (controller.signal.aborted) throw controller.signal.reason;
    const aborted = new Promise((_, reject) => {
      onAbort = () => reject(controller.signal.reason);
      controller.signal.addEventListener('abort', onAbort, { once: true });
    });
    return await Promise.race([operation(controller.signal), aborted]);
  } catch (error) {
    if (onAbort) {
      controller.signal.removeEventListener('abort', onAbort);
      onAbort = undefined;
    }
    if (!controller.signal.aborted) {
      controller.abort(error);
    }
    if (error instanceof MapError) throw error;
    throw new MapError(code, 'Map resource is unavailable or invalid.', { cause: error });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    if (onAbort) controller.signal.removeEventListener('abort', onAbort);
  }
}

/** Fetch and decode JSON within five seconds, including response-body reads. */
function fetchMapJson(url, code, { signal, fetchImpl }) {
  return withMapTimeout(async requestSignal => {
    const response = await fetchImpl(url, { signal: requestSignal });
    if (!response.ok) throw new MapError(code, 'Map resource is unavailable.');
    return response.json();
  }, code, { signal });
}

/** Read embedded JSON metadata from a PMTiles archive within five seconds. */
function fetchArchiveMetadata(archive, { signal }) {
  return withMapTimeout(async requestSignal => {
    archive.source?.setDefaultSignal?.(requestSignal);
    try {
      return await archive.getMetadata();
    } finally {
      archive.source?.setDefaultSignal?.(undefined);
    }
  }, 'metadata-unavailable', { signal });
}

/**
 * Load a same-origin style and preflight local PMTiles archive metadata before binding.
 * Explicit HTTP tile overrides have no archive preflight and bind their URL template directly.
 * @param {object} config - Resolved application configuration.
 * @param {object} [options] - Abort signal, optional PMTiles archive, and fetch implementation for tests.
 * @returns {Promise<object>} Validated, bound Mapbox-compatible style.
 */
export async function loadMapStyle(config, { signal, fetchImpl = globalThis.fetch, pmtilesArchive } = {}) {
  if (config.mapErrors.length) {
    throw new MapError('invalid-configuration', `Invalid map configuration: ${config.mapErrors.join(', ')}.`);
  }
  const style = validateMapStyle(
    await fetchMapJson(`/map-styles/${config.mapStyleFile}`, 'invalid-style', { signal, fetchImpl }),
  );
  if (config.pmtilesUrl) {
    const archive = pmtilesArchive ?? createPmtilesArchive(config.pmtilesUrl, { fetchImpl });
    const metadata = await fetchArchiveMetadata(archive, { signal });
    validateMapMetadata(style, metadata);
  }
  return bindMapStyle(style, config);
}
