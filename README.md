# Worldview

[![Latest Release](https://img.shields.io/gitlab/v/release/open-arsenal/ams-gra/hello-world-sk/viz/worldview)](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases)
[![Pipeline Status](https://img.shields.io/gitlab/pipeline-status/open-arsenal/ams-gra/hello-world-sk/viz/worldview?branch=main)](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/pipelines)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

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
- Optional offline maps: `world.pmtiles` (about 4 MB) by default, with full-resolution Protomaps `v4.pmtiles` also supported
- Runtime configuration via `WORLDVIEW_*` environment variables

## Prerequisites

- Podman and podman-compose (or Docker with Docker Compose)
- Git and curl or a manual download
- Make (for running standard targets)

The examples use Podman. With Docker, replace `podman` with `docker` and
`podman-compose` with `docker compose`.

## Installation

```bash
git clone https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview.git
cd worldview
cp env.example .env
mkdir -p tiledata
```

Maps are optional: the grid and live entities work without a map archive. Map
archives are not included in images or downloaded at startup. Choose one of the
three options below, then start Worldview under [Basic Usage](#basic-usage).
Run these commands from the repository root. If you already have the selected
archive, place it in `tiledata/` and skip its download commands.

### 1. MapLibre `world.pmtiles` (default)

A small country-level world map, about **4 MB**, with country labels but no street
detail. Zooming closer does not add geographic detail.

Download the latest `world.pmtiles` file: [demotiles.maplibre.org/pmtiles/vector/world.pmtiles](https://demotiles.maplibre.org/pmtiles/vector/world.pmtiles).

```bash
test ! -e tiledata/world.pmtiles &&
  curl -fL --create-dirs -o tiledata/world.pmtiles \
    https://demotiles.maplibre.org/pmtiles/vector/world.pmtiles
```

Keep these default values in `.env`:

```env
WORLDVIEW_MAP_STYLE=world.json
WORLDVIEW_MAP_FILE=/tiledata/world.pmtiles
```

### 2. Protomaps `v4.pmtiles`: full worldwide archive

Use the full-resolution Protomaps `v4.pmtiles` archive unchanged for worldwide
roads, water features, and city labels. It is about **138 GB**, so allow enough disk space and download time. The archive contains zooms
0–15; Worldview currently renders through zoom 14.

Download the latest Protomaps `v4.pmtiles` file: [latest.protomaps.com/v4.pmtiles](https://latest.protomaps.com/v4.pmtiles).

```bash
V4_URL='https://latest.protomaps.com/v4.pmtiles'
test ! -e tiledata/v4.pmtiles &&
  curl -fL --create-dirs -o tiledata/v4.pmtiles.download "$V4_URL" &&
  mv tiledata/v4.pmtiles.download tiledata/v4.pmtiles
```

Set both values in `.env`:

```env
WORLDVIEW_MAP_STYLE=v4.json
WORLDVIEW_MAP_FILE=/tiledata/v4.pmtiles
```

### 3. Protomaps `v4.pmtiles`: Kitty Hawk extract

Keep the detail from Protomaps `v4.pmtiles` around Kitty Hawk, North Carolina,
without downloading the entire worldwide archive. This extracts zooms 0–14
for an area approximately **400 × 400 miles** centered on Kitty Hawk.
The resulting archive is about **300 MB**.
Outside that area, detailed map coverage is unavailable but the grid and live entities still work.

The commands below extract from the latest Protomaps `v4.pmtiles` archive. To
use a full archive already at `tiledata/v4.pmtiles`, set
`V4_SOURCE=/tiledata/v4.pmtiles` instead; the original file is not changed.

First estimate the transfer and output size with a dry run:

```bash
V4_SOURCE='https://latest.protomaps.com/v4.pmtiles'
test ! -e tiledata/v4-kitty-hawk.pmtiles &&
  podman run --rm -v "$PWD/tiledata:/tiledata:Z" \
    docker.io/protomaps/go-pmtiles:v1.30.1 extract \
    "$V4_SOURCE" /tiledata/v4-kitty-hawk.pmtiles \
    --bbox=-79.2380,33.1135,-72.0972,38.9151 --minzoom=0 --maxzoom=14 --dry-run
```

Remove `--dry-run` to download the Kitty Hawk extract.

Set both values in `.env`:

```env
WORLDVIEW_MAP_STYLE=v4.json
WORLDVIEW_MAP_FILE=/tiledata/v4-kitty-hawk.pmtiles
```

## Configuration

Keep the map settings for your chosen option. Other `WORLDVIEW_*` settings also
go in `.env`, including the Graupel WebSocket address:

```env
WORLDVIEW_WS_URL=ws://localhost:21400
```

See [docs/configuration.md](docs/configuration.md) for the full reference.

## Supported Development Paths

This repository adopts the Unified Makefile Contract (`CONTAINER ?= 0`) and supports four development workflows:

### 1. Direct Host Execution (Default)
Run validation and builds directly on the host using the local Node.js toolchain:
```bash
make check       # Format, ESLint, and JSDoc documentation checks
make test        # Run unit and integration tests (137 tests)
make gate-fast   # Fast iteration loop (check-fast + test-fast)
make gate        # Full validation gate (check + test + audit)
make build       # Build client production bundle (vite build)
```
*Note: Node dependencies (`node_modules`) and offline Mapbox font glyphs (`public/fonts`) are automatically resolved via `ensure-deps` and `ensure-fonts`.*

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

The default Compose file runs published images. Its optional tileserver mounts
host `./tiledata` at container `/tiledata`. An absent archive may make the
tileserver unhealthy, but does not block the client or live feed.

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

- Viewer: `http://localhost:21500`
- Tileserver: `http://localhost:21501`
- Graupel WebSocket (expected): `ws://localhost:21400`

## Architecture

```mermaid
flowchart TD
    G[Graupel] -->|WebSocket :21400| B[Browser]
    B -->|HTTP :21500| W[Worldview Client]
    B -->|HTTP :21501| T[Tileserver]
```

See [docs/architecture.md](docs/architecture.md) for component details and [docs/decisions.md](docs/decisions.md) for design rationale.

## API Documentation

To build the JSDoc API reference locally:

```bash
make doc
```

The generated HTML documentation will be placed in `docs/api/`.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) for the full development workflow, build, test, MR requirements, and release process.

Additional references:
- [Contracts](docs/contracts.md)

## License

Worldview is licensed under the Apache License 2.0. See the [LICENSE](LICENSE) and [INTENT.md](INTENT.md) files for details.

Third-party npm package licenses are audited in CI via `license-checker`. The generated `THIRD_PARTY_LICENSES.html` is produced as a CI artifact and included in release bundles; it is not committed to this repository. Non-npm dependencies ([go-pmtiles](https://github.com/protomaps/go-pmtiles), [OpenMapTiles fonts](https://github.com/openmaptiles/fonts), and the [MapLibre World style](LICENSES/maplibre-demotiles/README.md)) are tracked in `LICENSES/` with their license text and provenance.
