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
  style.sources.map.tiles = [config.tileUrlTemplate];
  if (Object.hasOwn(style, 'glyphs')) style.glyphs = config.glyphUrlTemplate;
  return style;
}

/** Fetch and decode JSON within five seconds, including response-body reads. */
async function fetchMapJson(url, code, { signal, fetchImpl }) {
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
    const request = (async () => {
      const response = await fetchImpl(url, { signal: controller.signal });
      if (!response.ok) throw new MapError(code, 'Map resource is unavailable.');
      return response.json();
    })();
    return await Promise.race([request, aborted]);
  } catch (error) {
    if (error instanceof MapError) throw error;
    throw new MapError(code, 'Map resource is unavailable or invalid.', { cause: error });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    if (onAbort) controller.signal.removeEventListener('abort', onAbort);
  }
}

/**
 * Load a same-origin style and preflight local archive metadata before binding.
 * Explicit tile overrides have no metadata URL and do not require that API.
 * @param {object} config - Resolved application configuration.
 * @param {object} [options] - Abort signal and optional fetch implementation for tests.
 * @returns {Promise<object>} Validated, bound Mapbox-compatible style.
 */
export async function loadMapStyle(config, { signal, fetchImpl = globalThis.fetch } = {}) {
  if (config.mapErrors.length) {
    throw new MapError('invalid-configuration', `Invalid map configuration: ${config.mapErrors.join(', ')}.`);
  }
  const options = { signal, fetchImpl };
  const style = validateMapStyle(await fetchMapJson(`/map-styles/${config.mapStyleFile}`, 'invalid-style', options));
  if (config.tileMetadataUrl) {
    validateMapMetadata(style, await fetchMapJson(config.tileMetadataUrl, 'metadata-unavailable', options));
  }
  return bindMapStyle(style, config);
}
