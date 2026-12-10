import { createPmtilesArchive, loadMapStyle, MapError } from './map-style.js';

/**
 * Start optional mapping without delaying application startup.
 * Owns only its vector layer, provider, fetches and initialization deadline.
 * The caller supplies the existing MVT provider factory and footer elements.
 * @param {object} viewer - Cesium viewer with an imageryLayers collection.
 * @param {object} config - Resolved runtime configuration.
 * @param {object} options - createProvider, status, attribution and optional fetchImpl.
 * @returns {{ready: Promise<void>, destroy: function(): void}} Idempotent map lifecycle.
 */
export function startOptionalMap(viewer, config, { createProvider, status, attribution, fetchImpl } = {}) {
  const controller = new AbortController();
  let stopped = false;
  let provider;
  let layer;
  let removeErrorListener;
  let timer;

  function display(state, message, code = '') {
    if (status) {
      status.hidden = state !== 'unavailable';
      status.textContent = message;
      status.dataset.state = state;
      status.dataset.error = code;
    }
  }

  function destroyProvider(value) {
    if (value && !value.isDestroyed) {
      try {
        value.destroy();
      } catch (error) {
        console.warn('[worldview map] provider cleanup failed', error);
      }
    }
  }

  function destroy() {
    if (stopped) return;
    stopped = true;
    controller.abort();
    clearTimeout(timer);
    removeErrorListener?.();
    if (layer) viewer.imageryLayers.remove(layer);
    destroyProvider(provider);
    if (attribution) attribution.hidden = true;
  }

  function fail(error) {
    if (stopped) return;
    const failure = error instanceof MapError ? error
      : new MapError('provider-failed', 'Map provider initialization failed.', { cause: error });
    display('unavailable', `Map unavailable: ${failure.message} Repair configuration/data and reload.`, failure.code);
    console.warn('[worldview map]', failure);
    destroy();
  }

  async function initialize() {
    const pmtilesArchive = !config.mapErrors.length && config.pmtilesUrl
      ? createPmtilesArchive(config.pmtilesUrl, { fetchImpl })
      : null;
    const style = await loadMapStyle(config, {
      signal: controller.signal,
      fetchImpl,
      pmtilesArchive,
    });
    if (stopped) return;
    const metadata = style.metadata.worldview;
    if (attribution) {
      attribution.textContent = metadata.attribution.text;
      attribution.href = metadata.attribution.url;
      attribution.title = metadata.notice ?? '';
    }

    let onAbort;
    const interrupted = new Promise((_, reject) => {
      onAbort = () => reject(new MapError('map-cancelled', 'Map loading cancelled.'));
      controller.signal.addEventListener('abort', onAbort, { once: true });
      timer = setTimeout(() => reject(new MapError('provider-timeout', 'Map provider initialization timed out.')), 10000);
    });
    // A factory can settle after timeout/unload. Never attach that late provider.
    const providerOptions = {
      minimumLevel: style.sources.map.minzoom,
      maximumLevel: style.sources.map.maxzoom,
      ...(pmtilesArchive ? { pmtilesArchive } : {}),
    };
    const pending = Promise.resolve().then(() => createProvider(style, providerOptions)).then(value => {
      provider = value;
      if (stopped) {
        destroyProvider(value);
        return null;
      }
      return value;
    });
    try {
      provider = await Promise.race([pending, interrupted]);
    } finally {
      clearTimeout(timer);
      controller.signal.removeEventListener('abort', onAbort);
    }
    if (stopped) {
      destroyProvider(provider);
      return;
    }
    removeErrorListener = provider.errorEvent.addEventListener(() => {
      fail(new MapError('tile-failed', 'Vector tile rendering failed.'));
    });
    layer = viewer.imageryLayers.addImageryProvider(provider);
    if (attribution) attribution.hidden = false;
    display('enabled', 'Map enabled.');
  }

  display('loading', 'Map loading…');
  const ready = initialize().catch(fail);
  return { ready, destroy };
}
