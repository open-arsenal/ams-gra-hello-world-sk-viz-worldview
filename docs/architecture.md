# Architecture

Worldview is a CesiumJS-based 3D situational awareness viewer that renders DIS
(Distributed Interactive Simulation) entity tracks over a persistent grid and an optional offline vector map.

## Components

```mermaid
flowchart TD
    G[Graupel :21400] -->|WebSocket /ws proxy| W[Worldview Client<br>nginx :21500]
    B[Browser] <-->|HTTP + Range /tiledata/*.pmtiles + WebSocket /ws :21500| W
```

- **Client & Static Archive Server**: Vite-built CesiumJS frontend served by a single Nginx container on port `21500`.
  Nginx reverse-proxies `/ws` requests to Graupel on port `21400` (using `GRAUPEL_UPSTREAM`, `host.containers.internal:21400`, `host.docker.internal:21400`, or `169.254.1.2:21400` fallback), so the browser connects over same-origin `/ws` by default.
  Nginx also serves `/tiledata/*.pmtiles` directly via HTTP Byte-Range requests (`206 Partial Content`, `gzip off`). The default MapLibre `world.pmtiles` archive (about 3.65 MiB) is baked into `/usr/share/nginx/html/tiledata/world.pmtiles` inside the image; operators can optionally bind-mount custom archives (such as Protomaps `v4.pmtiles`) at `/usr/share/nginx/html/tiledata:ro`.
  Receives multiplexed CZML entity state and UCI perceived-state messages (in OMS LA CAL JSON format) via
  WebSocket from Graupel, applies dead reckoning extrapolation per frame, and
  renders tracks with trails, labels, RF pulse animations, UCI platform health,
  specific UCI subsystem metric rows, UCI operator alert popups, and UCI RF signal report
  log entries.
- **Map loading**: `src/map-style.js` loads the selected style, reads embedded archive metadata from the configured PMTiles source (`WORLDVIEW_MAP_SOURCE`, defaulting to `/tiledata/world.pmtiles`, or a remote `http(s)://` archive URL) via `pmtiles`, and validates required source layers. `src/mvt-imagery-provider.js` reads vector tiles directly via `PMTiles.getZxy` (or an explicit `WORLDVIEW_TILE_URL_TEMPLATE` HTTP override) and renders them onto 512×512 2D canvases using browser fonts (no `.pbf` glyph pipeline required). `src/map.js` starts the map renderer with a timeout and handles map-layer removal and request cancellation. `src/main.js` starts the live feed without waiting for the map.
  The Cesium `baseLayer` API supplies the grid; no external map, tile server, or terrain service is required.

## Data flow

1. Graupel sends CZML-format entity packets and root-wrapped UCI messages in OMS LA CAL JSON format
   over WebSocket.
2. The client classifies each parsed WebSocket payload by JSON shape. CZML
   packets route to the entity renderer; recognized UCI roots route to the UCI
   pipeline. `SystemStatus` updates the platform status badge,
   `SubsystemStatus` updates the perceived-data subsystem metric rows,
   `OperatorNotification` spawns transient alert popups, and `SignalReport`
   appends bounded RF signal report log rows.
3. For CZML entity packets, the client parses position (ECEF cartesian or
   cartographic), DIS dead reckoning model, velocity, acceleration, and
   orientation.
4. Between CZML packets, each entity's position is extrapolated at render
   framerate using the DIS DR algorithm (e.g. FPW, RVW; world frame). Body-frame models (DRM 6-9) are currently unsupported and fall back to static rendering.
5. Convergence smoothing blends the visual position toward the new DR path to eliminate jumps on packet arrival.
6. Worldview loads a JSON style from its own web server. When using a PMTiles
   archive (local or remote `http(s)://`), it reads the archive's embedded
   metadata to verify it lists the layers the style needs, then adds the map
   above the grid. Setting `WORLDVIEW_TILE_URL_TEMPLATE` skips the layer check.
7. A reported map failure removes only the map layer and destroys its provider.
   The grid, entities, camera and live feed remain active. Map errors appear in
   a compact corner message. While the map is active, that corner shows its
   attribution link, with map limitations in the link's tooltip. Correct the
   settings or data and reload the page to try again.

## Runtime configuration

All operational configuration is injected at container startup via environment
variables (`WORLDVIEW_*`). See [Configuration](configuration.md) for the
complete reference and [Contracts](contracts.md) for external interfaces.

The Nginx entrypoint script `docker/40-runtime-config.sh` runs as non-root UID `101` (`nginx`) and writes `/tmp/runtime-config.js` (served at `/runtime-config.js` with `Cache-Control: no-store` while `/usr/share/nginx/html` remains read-only) and `/etc/nginx/conf.d/default.conf` (listening on container port `8080`) from environment variables at container startup. When variables are unset, the browser client derives defaults from the page origin (connecting to same-origin `/ws` for the Graupel stream) and Nginx routes `/ws` to the discovered container host gateway on port `21400`.

## Entity lifecycle

Graupel handles entity timeout and deletion. Worldview applies stale UI styling
(grayed point, label, trail, dome)
after 5 seconds without an update. Entities are removed when Graupel sends a
delete packet, or after 30 seconds without an update as a client-side safety net
for disconnection scenarios.
