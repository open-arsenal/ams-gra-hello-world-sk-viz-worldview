# Changelog

All notable changes to Hello World Starter Kit (HWSK) `viz/worldview` will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Calendar Versioning](https://calver.org/) (`vYYYY.MM.NN`).

## [v2026.11.01](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.11.01) ([diff](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.10.02...v2026.11.01))

### Added

- Operational HTTP `/health`, `/ready`, and `/status` endpoints and container healthchecks.
- Project icon asset (`docs/worldview-icon.png`) and demo video (`docs/assets/worldview-demo.webm`) in `README.md`.

### Changed

- Rebased builder and runtime container images onto AlmaLinux 10.2.
- Served `/tiledata/world.pmtiles` directly from Worldview's Nginx container via HTTP Byte-Range requests using a built-in browser-side `pmtiles` vector tile imagery provider.
- Added `WORLDVIEW_MAP_SOURCE` (retaining `WORLDVIEW_MAP_FILE` as a backward-compatible alias) supporting both root-relative paths and remote `http(s)://` PMTiles URLs.
- Defaulted the Compose host bind address (`WORLDVIEW_BIND_IP`) and Vite dev server (`vite.config.js`) to `127.0.0.1` and moved container traffic to unprivileged port `8080`.
- Upgraded Node.js runtime and build dependencies (including CesiumJS `1.145.0` and `pmtiles` `4.5.0`).

### Removed

- Retired the `go-pmtiles` tileserver sidecar container, port `21501`, shared `/tiledata` startup seeding, and unused Protocolbuffer Binary Format (PBF) font glyph assets.
- External `mvt-imagery-provider` package dependency in favor of the built-in browser-side `pmtiles` and vector tile imagery provider.

### Fixed

- Fixed a browser memory leak during long-running sessions in Orbit view mode.
- Switched EW/IR report logs to incremental DOM updates, fixed RF pulse outline fade, and marked silent WebSocket feeds as `STALE`.
- Added `host.docker.internal` fallback for `/ws` Graupel upstream discovery and respected `CONTAINER_RT` in `Makefile` image builds.

### Security

- Configured the runtime container to run as non-root UID/GID `101:101` on port `8080`, compatible with read-only root filesystems and dropped Linux capabilities.
- Hardened Nginx with `server_tokens off`, baseline HTTP security response headers (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`, `Content-Security-Policy`), `Cache-Control: no-store` on runtime config and health routes, and an internal `/50x.html` error page.
- Pinned `dompurify` to `3.5.0` via npm overrides to remediate a cross-site scripting advisory.
- Replaced remaining `innerHTML` assignments with explicit Document Object Model (DOM) APIs in telemetry, status, and hover-inspector panels.
- Replaced regular-expression Cesium Language (CZML) identifier suffix parsing with bounded character validation.

## [v2026.10.02](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.10.02) ([diff](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.10.01...v2026.10.02))

### Added

- Bundled the default `world.pmtiles` offline vector basemap in the container image and release archives.
- Added `/ws` WebSocket reverse proxy to Graupel (configurable via `GRAUPEL_UPSTREAM`), defaulting the browser client to same-origin `/ws`.
- Added configurable entity staleness, entity reap, Infrared (IR) bearing ray time-to-live, and Universal Command and Control Interface (UCI) health staleness timeouts.

### Changed

- Updated radio emitter coverage dome visualization styling to purple.
- Standardized `CONTRIBUTING.md` to HWSK conventions.

### Fixed

- Bounded active IR bearing ray entities with a reusable pool, angular-sector rate limiting, and stale replay suppression.
- Batched Electronic Warfare (EW) and IR event log DOM updates and deduplicated repeated report entries.
- Expired stale UCI platform, subsystem, and service health entries when producers stop reporting.
- Dismissed pinned hover cards when tracked entities are hidden or removed.
- Probed `127.0.0.1` in container healthchecks and enabled IPv6 listening only when kernel IPv6 support is present.

## [v2026.10.01](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.10.01) ([diff](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.09.01...v2026.10.01))

### Changed

- Adopted the unified HWSK `Makefile` workflow and shared CI pipeline configuration.
- Pinned the runtime Nginx base image and generated third-party license reports and API documentation during container builds.
- Parameterized container registry and namespace variables in release bundling scripts.

## [v2026.09.01](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.09.01) ([diff](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.06.01...v2026.09.01))

### Added

- Multi-architecture (`linux/amd64` and `linux/arm64`) container builds, CycloneDX Software Bill of Materials (SBOM) generation, and architecture-specific runtime and developer kit release archives.
- Optional offline vector basemap loading with MapLibre World and Protomaps style profiles, graceful fallback to the Cesium grid layer, and a map attribution footer.

### Security

- Updated Node.js dependencies to remediate high-severity security advisories.

## [v2026.06.01](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.06.01)

### Added

- Initial release.

---

## Releases

- **[v2026.11.01](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.11.01)** ([diff](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.10.02...v2026.11.01))
- **[v2026.10.02](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.10.02)** ([diff](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.10.01...v2026.10.02))
- **[v2026.10.01](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.10.01)** ([diff](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.09.01...v2026.10.01))
- **[v2026.09.01](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.09.01)** ([diff](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.06.01...v2026.09.01))
- **[v2026.06.01](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.06.01)**

[v2026.11.01]: https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.10.02...v2026.11.01
[v2026.10.02]: https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.10.01...v2026.10.02
[v2026.10.01]: https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.09.01...v2026.10.01
[v2026.09.01]: https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/compare/v2026.06.01...v2026.09.01
[v2026.06.01]: https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases/v2026.06.01
