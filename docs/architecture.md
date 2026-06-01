# Architecture

Worldview is a CesiumJS-based 3D situational awareness viewer that renders DIS
(Distributed Interactive Simulation) entity tracks on an offline vector map.

## Components

```mermaid
flowchart TD
    G[Graupel] -->|WebSocket :21400| B[Browser]
    B -->|HTTP :21500| W[Worldview Client<br>nginx]
    B -->|HTTP :21501| T[Tileserver<br>go-pmtiles]
```

- **Client**: Vite-built CesiumJS frontend served by nginx.
  Receives multiplexed CZML entity state and UCI perceived-state messages (in OMS LA CAL JSON format) via
  WebSocket from Graupel, applies dead reckoning extrapolation per frame, and
  renders tracks with trails, labels, RF pulse animations, UCI platform health,
  specific UCI subsystem metric rows, UCI operator alert popups, and UCI RF signal report
  log entries.

- **Tileserver**: `go-pmtiles` (upstream image) serving OpenStreetMap Protomaps
  v4 vector tiles over HTTP with CORS enabled. Configured in `compose.yaml`.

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
6. Vector tiles from the tileserver are rendered as a Mapbox GL style overlay
   on the Cesium globe.

## Runtime configuration

All operational configuration is injected at container startup via environment
variables (`WORLDVIEW_*`). See [Configuration](configuration.md) for the
complete reference and [Contracts](contracts.md) for external interfaces.

The nginx entrypoint script `docker/40-runtime-config.sh` writes
`runtime-config.js` from environment variables, which the browser reads at page
load. When variables are unset, the client derives defaults from the page
origin.

## Entity lifecycle

Worldview does not own entity timeout/deletion — that responsibility belongs to
Graupel. Worldview applies stale UI styling (grayed point, label, trail, dome)
after 5 seconds without an update. Entities are removed when Graupel sends a
delete packet, or after 30 seconds without an update as a client-side safety net
for disconnection scenarios.
