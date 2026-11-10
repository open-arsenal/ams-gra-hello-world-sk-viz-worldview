# Design Decisions

## Entity lifecycle ownership

Worldview is a display client only. Entity timeout and deletion are owned by
Graupel (the upstream WebSocket source). Worldview applies stale presentation
styling at 5 seconds without an update and reaps entities after 30 seconds as a
client-side safety net for disconnection scenarios.

**Rationale:** Keeping lifecycle ownership in one place avoids conflicting
timeout logic between Graupel and Worldview.

## Cartesian-authoritative position parsing

When a packet contains `position.cartesian`, it is treated as authoritative.
Malformed cartesian payloads are rejected without falling back to
`cartographicDegrees`. Mixed payloads fail closed.

**Rationale:** Silent fallback between coordinate formats can mask upstream bugs
and produce hard-to-diagnose position discontinuities.

## Body-frame dead reckoning (Unsupported)

Body-frame DR variants (DRM 6–9) require complex matrix integration (IEEE 1278.1 E.7.3.2) which is not currently implemented in Worldview. If a body-frame model is received, the entity's position falls back to static rendering without extrapolation.

**Rationale:** Worldview prioritizes world-frame (DRM 2–5) support for upstream Graupel feeds. Body-frame matrix integration is deferred until required.

## Runtime configuration over build-time

Defaults for operational endpoints, identity, and center coordinates can be
overridden at container startup via `WORLDVIEW_*` environment variables.

**Rationale:** Allows the same container image to be deployed to different
environments without rebuilding.

## Protocol-aware default schemes and same-origin `/ws` proxy

When runtime config is unset, the client derives WebSocket and HTTP schemes from
the page protocol (`http:` → `ws/http`, `https:` → `wss/https`) and defaults its
WebSocket URL to same-origin `/ws` (`<ws/wss>://<location.host>/ws`). Worldview's
Nginx container reverse-proxies `/ws` to Graupel on port `21400`, resolving the
upstream target via `GRAUPEL_UPSTREAM`, `host.containers.internal:21400`, or
`169.254.1.2:21400`.

**Rationale:** Prevents mixed-content browser errors when deployed behind HTTPS,
allows host browsers on VM-backed container runtimes (such as Windows Subsystem
for Linux 2 and macOS Podman Machine) to stream Graupel telemetry over
Worldview's published port `21500` when host-networked port `21400` is not
forwarded to the host, and preserves a single-origin authentication boundary
behind authenticated reverse proxies (such as Google Identity-Aware Proxy)
without hardcoded hostnames.

## Convergence smoothing

On each new PDU arrival, the client captures the current visual (DR-extrapolated)
position and blends toward the new DR path using Hermite interpolation. This
eliminates visible position jumps caused by WebSocket delivery jitter.

## Dome eligibility

Half-dome overlays are rendered only for neutral DIS radio emitters
(`force_id=3`, `entity_type.kind=7`, `entity_type.domain=1`).

## Tileserver base image pinning

The compose tileserver service pins `docker.io/protomaps/go-pmtiles:v1.30.1`
(tag-only, no digest) to reduce drift while keeping upgrades straightforward.

## Font and default basemap artifact integrity

The frontend Containerfile verifies both the OpenMapTiles fonts archive and the
default MapLibre `world.pmtiles` basemap archive with hardcoded SHA256 checksums.
Builds fail closed on mismatch.

## Graupel WebSocket multiplexing

Worldview accepts CZML packets and root-wrapped UCI messages in OMS LA CAL JSON format over the same
Graupel WebSocket. Objects with an `id` field are routed as CZML; objects with a
recognized UCI message root are routed to the UCI pipeline.

**Rationale:** Reusing the existing live stream keeps connection lifecycle,
reconnect behavior, and timing alignment in one browser WebSocket while
preserving UCI message structure for HUD and perceived-data rendering.

## Conservative UCI health rendering

Worldview renders `SystemStatus` and `SubsystemStatus` health from UCI messages in OMS LA CAL JSON format
fields using conservative stoplight mappings. Operational/operate states render
green, degraded or transitional states render yellow, failed/off/shutdown states
render red, and missing or unrecognized values render unknown. Health display
resets to offline/unknown when the Graupel WebSocket disconnects.

**Rationale:** The HUD should avoid presenting stale or ambiguous UCI health as
healthy while keeping the mapping simple and deterministic for operators.

## Bounded UCI alert and signal report rendering

Worldview renders `OperatorNotification` as transient popup alerts and
`SignalReport` as RF signal report log rows. Alerts are limited to three visible
popups with a five-second lifetime, and the signal report log retains the latest 100 rows.
Sparse or partially malformed UCI alert/log fields render fallback text instead
of rejecting the full WebSocket message.

**Rationale:** Bounded client-side rendering prevents unbounded DOM growth while
preserving operator-visible information from best-effort live UCI streams.

## Optional maps

Maps are optional. The viewer and live feed work without map data.

## Separate map styles and tile data

Style JSON files and the default country-level `world.pmtiles` archive (zooms 0–6)
are bundled with Worldview (`world.pmtiles` is seeded automatically into
`/tiledata/world.pmtiles` at container startup), while optional high-resolution
Protomaps `v4.pmtiles` archives are supplied separately. Styles and tiles are
selected independently, but their source layers must match. Changing the style
does not select or download tile data.

See [Configuration](configuration.md#optional-map-selection) for map settings.
