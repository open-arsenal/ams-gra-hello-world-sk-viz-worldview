# Worldview

[![Latest Release](https://img.shields.io/gitlab/v/release/open-arsenal/ams-gra/hello-world-sk/viz/worldview)](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases)
[![Pipeline Status](https://img.shields.io/gitlab/pipeline-status/open-arsenal/ams-gra/hello-world-sk/viz/worldview?branch=main)](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/pipelines)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

![Worldview 3D CesiumJS globe rendering live DIS tracks, sensor cones, and UCI telemetry in orbit and chase-cam views](docs/assets/worldview-demo.webm)

> Worldview is a CesiumJS viewer for DIS-backed simulations that renders live Graupel tracks and multiplexed UCI messages via an OMS Language Agnostic CAL over a grid with optional offline PMTiles vector maps.

## Table of Contents
- [Features](#features)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Supported Development Paths](#supported-development-paths)
- [Basic Usage](#basic-usage)
- [Advanced Usage](#advanced-usage)
- [Architecture](#architecture)
- [Contributing](#contributing)
- [License](#license)

## Features

- Real-time DIS track visualization from Graupel CZML streams
- Multiplexed UCI message rendering (health, alerts, and perception) via an OMS Language Agnostic CAL
- Dead-reckoning based interpolation for smooth movement
- Bundled offline default basemap (`world.pmtiles`, about 4 MB country-level zooms 0–6) baked into the container image and served via HTTP Byte-Range requests, with optional high-resolution Protomaps `v4.pmtiles` support
- Runtime configuration via `WORLDVIEW_*` environment variables

## Prerequisites

- Podman and podman-compose (or Docker with Docker Compose)
- Git (and `curl` only if downloading optional high-resolution Protomaps archives)
- Make (for running standard targets)

The examples use Podman. With Docker, replace `podman` with `docker` and
`podman-compose` with `docker compose`.

## Installation

```bash
git clone https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview.git
cd worldview
cp env.example .env
```

The default country-level basemap (`world.pmtiles`, about 4 MB) is baked into the
Worldview container image at `/usr/share/nginx/html/tiledata/world.pmtiles` and
served directly by Nginx via HTTP Byte-Range requests — **no manual map download
is required for default operation**.
Proceed directly to [Basic Usage](#basic-usage), or optionally configure one of the
high-resolution Protomaps `v4.pmtiles` archives below.

### 1. MapLibre `world.pmtiles` (default — bundled)

A small country-level world map, about **4 MB**, with country labels and coastlines
(zooms 0–6) but no street detail. Packaged in the container image and served
directly from `/tiledata/world.pmtiles`.

Default values in `.env`:

```env
WORLDVIEW_MAP_STYLE=world.json
WORLDVIEW_MAP_SOURCE=/tiledata/world.pmtiles
```

### 2. Optional: Protomaps `v4.pmtiles` full worldwide archive

Use the full-resolution Protomaps `v4.pmtiles` archive unchanged for worldwide
roads, water features, and city labels. It is about **138 GB**, so allow enough disk space and download time. The archive contains zooms
0–15; Worldview currently renders through zoom 14.

Download the latest Protomaps `v4.pmtiles` file ([latest.protomaps.com/v4.pmtiles](https://latest.protomaps.com/v4.pmtiles)) using `curl` with automatic retry and byte-range resume (`-C -`):

```bash
V4_URL='https://latest.protomaps.com/v4.pmtiles'
test ! -e tiledata/v4.pmtiles &&
  curl -fL -C - --retry 10 --retry-delay 5 --retry-connrefused \
    --create-dirs -o tiledata/v4.pmtiles.download "$V4_URL" &&
  mv tiledata/v4.pmtiles.download tiledata/v4.pmtiles
```

Set both values in `.env` and uncomment the `./tiledata:/usr/share/nginx/html/tiledata:ro,z`
bind mount in [`compose.yaml`](compose.yaml) (or point `WORLDVIEW_MAP_SOURCE` at a
remote `https://` archive URL):

```env
WORLDVIEW_MAP_STYLE=v4.json
WORLDVIEW_MAP_SOURCE=/tiledata/v4.pmtiles
```

To build a smaller regional extract (for example, around a test range bounding box) from `v4.pmtiles`, see the upstream [Protomaps PMTiles CLI documentation](https://docs.protomaps.com/pmtiles/cli), place the resulting `.pmtiles` archive in `tiledata/`, uncomment the `./tiledata:/usr/share/nginx/html/tiledata:ro,z` bind mount in [`compose.yaml`](compose.yaml), and set `WORLDVIEW_MAP_STYLE=v4.json` and `WORLDVIEW_MAP_SOURCE=/tiledata/<your-extract>.pmtiles` in `.env`.

For example, to extract an approximately 300 MB region around Kitty Hawk, North Carolina (zooms 0–14):

```bash
mkdir -p tiledata
pmtiles extract https://latest.protomaps.com/v4.pmtiles tiledata/v4-kitty-hawk.pmtiles \
  --bbox=-79.2380,33.1135,-72.0972,38.9151 --minzoom=0 --maxzoom=14
```

## Configuration

Keep the map settings for your chosen option. By default, the browser connects to
same-origin `/ws` (`ws://localhost:21500/ws`), which Worldview's Nginx container
reverse-proxies to Graupel on port `21400`. You can optionally override the Nginx
upstream or browser WebSocket URL in `.env`:

```env
# Optional Nginx upstream override (default discovers host.containers.internal:21400, host.docker.internal:21400, or 169.254.1.2:21400)
# GRAUPEL_UPSTREAM=host.containers.internal:21400
# Optional direct browser WebSocket URL override
# WORLDVIEW_WS_URL=ws://localhost:21400
```

See [docs/configuration.md](docs/configuration.md) for the full reference.

## Supported Development Paths

This repository adopts the Unified Makefile Contract (`CONTAINER ?= 0`) and supports four development workflows:

### 1. Direct Host Execution (Default)
Run validation and builds directly on the host using the local Node.js toolchain:
```bash
make check       # Format, ESLint, and JSDoc documentation checks
make test        # Run unit and integration tests
make gate-fast   # Fast iteration loop (check-fast + test-fast)
make gate        # Full validation gate (check + test + audit)
make build       # Build client production bundle (vite build)
```
*Note: Node dependencies (`node_modules`) are automatically resolved via `ensure-deps`.*

### 2. Containerized Development (`CONTAINER=1`)
Wrap execution in a development container via Podman without requiring local Node.js tooling:
```bash
export CONTAINER=1
make gate-fast   # Executes check-fast and test-fast inside worldview-dev container
make gate        # Executes full validation gate inside container
```

### 3. Container Image Assembly
Build the multi-stage container images locally:
```bash
make build-runtime-image    # Build minimal production runtime image (worldview:latest)
make build-builder-image    # Build builder/dev images (worldview-builder:latest, worldview-dev:latest)
make image                  # Alias to build-runtime-image
```

### 4. Devcontainer Integration
Open in VS Code Dev Containers or any OCI-compliant devcontainer CLI (`.devcontainer/devcontainer.json` targets the `dev` stage in `Containerfile`).

## Basic Usage

The default Compose file runs a single published `cesiumjs-client` Nginx image
on port `21500` with the default MapLibre `world.pmtiles` basemap baked into
`/usr/share/nginx/html/tiledata/world.pmtiles`. The browser reads vector tiles
directly via HTTP Byte-Range requests (`206 Partial Content`) with no sidecar
tile server required. To use a custom archive (such as a Protomaps v4 extract),
bind-mount `./tiledata:/usr/share/nginx/html/tiledata:ro,z` and set
`WORLDVIEW_MAP_STYLE` and `WORLDVIEW_MAP_SOURCE` in `.env` (or set
`WORLDVIEW_MAP_SOURCE` to a remote `https://` S3/GCS-hosted `.pmtiles` URL for
online deployments; legacy `WORLDVIEW_MAP_FILE` remains supported as an alias).

If you are pulling pre-built images from a registry, ensure you are logged in first (replace `registry.gitlab.com` with your actual registry):

```bash
podman login registry.gitlab.com
podman-compose up -d
```

To build images locally instead, use the [local source build](#local-source-build).

Open `http://localhost:21500`. After changing map settings on an existing
installation, recreate the services with `podman-compose up -d --force-recreate`
and reload the page.

### Local source build

```bash
make compose-build-up
```

## Advanced Usage

To develop using your local source files, run `make compose-dev-up`.

For custom map filenames or remote tile servers, see [configuration](docs/configuration.md).

### Endpoints

- Viewer & PMTiles archives: `http://localhost:21500` (`/tiledata/*.pmtiles`)
- Viewer WebSocket proxy (same-origin default): `ws://localhost:21500/ws`
- Graupel WebSocket (upstream): `ws://localhost:21400`

## Architecture

```mermaid
flowchart TD
    G[Graupel :21400] -->|WebSocket /ws proxy| W[Worldview Client :21500]
    B[Browser] <-->|HTTP + Range /tiledata/*.pmtiles + WebSocket /ws :21500| W
```

See [docs/architecture.md](docs/architecture.md) for component details and [docs/decisions.md](docs/decisions.md) for design rationale.

## API Documentation

To build the JSDoc API reference locally:

```bash
make doc
```

The generated HTML documentation will be placed in `docs/api/`.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) for the local verification workflow, code style guidelines, and merge request requirements.

Additional references:
- [Contracts](docs/contracts.md)

## License

Worldview is licensed under the Apache License 2.0. See the [LICENSE](LICENSE) and [INTENT.md](INTENT.md) files for details.

Third-party npm package licenses are audited in CI via `license-checker-rseidelsohn`. The generated `THIRD_PARTY_LICENSES.html` is produced as a CI artifact and included in release bundles; it is not committed to this repository. Non-npm dependencies ([MapLibre World style and basemap archive](LICENSES/maplibre-demotiles/README.md)) are tracked in `LICENSES/` with their license text and provenance.
