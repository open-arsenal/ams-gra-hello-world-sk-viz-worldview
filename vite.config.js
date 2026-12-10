import { defineConfig } from 'vite';
import { viteStaticCopy } from 'vite-plugin-static-copy';

const cesiumSource = 'node_modules/cesium/Build/Cesium';
const cesiumBaseUrl = 'cesiumStatic';
const graupelUpstream = (process.env.GRAUPEL_UPSTREAM || '').trim();
const wsProxyTarget = graupelUpstream
  ? (/^(?:https?|wss?):\/\//i.test(graupelUpstream)
      ? graupelUpstream.replace(/^ws/i, 'http').replace(/\/.*$/, '')
      : `http://${graupelUpstream.replace(/\/.*$/, '')}${graupelUpstream.includes(':') ? '' : ':21400'}`)
  : 'http://localhost:21400';

// https://vitejs.dev/config/
export default defineConfig({
  define: {
    // Define relative base path in cesium for loading assets
    CESIUM_BASE_URL: JSON.stringify(`/${cesiumBaseUrl}`),
  },
  plugins: [
    // Copy Cesium Assets, Widgets, and Workers to a static directory.
    // vite-plugin-static-copy v4 preserves full directory structure by default;
    // stripBase removes the leading node_modules/cesium/Build/Cesium prefix (4 segments).
    viteStaticCopy({
      targets: [
        { src: `${cesiumSource}/ThirdParty`, dest: cesiumBaseUrl, rename: { stripBase: 4 } },
        { src: `${cesiumSource}/Workers`, dest: cesiumBaseUrl, rename: { stripBase: 4 } },
        { src: `${cesiumSource}/Assets`, dest: cesiumBaseUrl, rename: { stripBase: 4 } },
        { src: `${cesiumSource}/Widgets`, dest: cesiumBaseUrl, rename: { stripBase: 4 } },
      ],
    }),
  ],
  build: {
    chunkSizeWarningLimit: 1400,
  },
  server: {
    host: '127.0.0.1',
    port: 21500,
    allowedHosts: true,
    proxy: {
      '/ws': {
        target: wsProxyTarget,
        ws: true,
      },
    },
  },
});
