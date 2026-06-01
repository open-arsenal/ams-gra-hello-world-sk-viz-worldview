# Worldview

[![Latest Release](https://img.shields.io/gitlab/v/release/open-arsenal/ams-gra/hello-world-sk/viz/worldview)](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/releases)
[![Pipeline Status](https://img.shields.io/gitlab/pipeline-status/open-arsenal/ams-gra/hello-world-sk/viz/worldview?branch=main)](https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview/-/pipelines)
[![License: Apache 2.0](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)

> Worldview is a CesiumJS viewer for DIS-backed simulations that renders live Graupel tracks and multiplexed UCI messages via an OMS Language Agnostic CAL over offline PMTiles vector maps.

## Table of Contents
- [Features](#features)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
- [Configuration](#configuration)
- [Basic Usage](#basic-usage)
- [Advanced Usage](#advanced-usage)
- [Architecture](#architecture)
- [Contributing](#contributing)
- [License](#license)

## Features

- Real-time DIS track visualization from Graupel CZML streams
- Multiplexed UCI message rendering (health, alerts, and perception) via an OMS Language Agnostic CAL
- Dead-reckoning based interpolation for smooth movement
- Offline PMTiles vector map rendering
- Runtime configuration via `WORLDVIEW_*` environment variables

## Prerequisites

- Node.js v18+ (for local source builds)
- Podman or Docker (for containerized runs)
- Make (for running standard targets)

## Installation

> A full-planet `v4.pmtiles` dataset is approximately 135 GB. Ensure sufficient disk space and a stable network connection before downloading.

```bash
git clone https://gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview.git
cd worldview
mkdir -p tiledata
wget -c -O tiledata/v4.pmtiles https://data.source.coop/protomaps/openstreetmap/v4.pmtiles
```

## Configuration

Runtime settings are provided with `WORLDVIEW_*` environment variables.

```env
WORLDVIEW_WS_URL=ws://localhost:21400
WORLDVIEW_TILE_URL_TEMPLATE=http://localhost:21501/v4/{z}/{x}/{y}.mvt
```

See [docs/configuration.md](docs/configuration.md) for the full reference.

## Basic Usage

Ensure `v4.pmtiles` exists at `tiledata/v4.pmtiles` before starting the stack. The recommended method is running the published container images via Podman Compose.

If you are pulling pre-built images from a registry, ensure you are logged in first (replace `registry.gitlab.com` with your actual registry):

```bash
podman login registry.gitlab.com
podman-compose up -d
```

*Note: If you are not pulling from the remote registry and need to build the images locally instead, please see the [Building Container Images](docs/building-images.md) guide.*

**Expected Output:**

```text
[INFO] Worldview starting on port 21500
[INFO] PMTiles server ready
```

Open a web browser and navigate to `http://localhost:21500`.

### Local source build

```bash
make compose-build-up
```

## Advanced Usage

To run directly from source (client only):

```bash
npm ci
npm run start -- --host 0.0.0.0 --port 21500
```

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
make dev-docs
```

The generated HTML documentation will be placed in `docs/api/`.

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) for the full development workflow, build, test, MR requirements, and release process.

Additional references:
- [Contracts](docs/contracts.md)

## License

Worldview is licensed under the Apache License 2.0 - see the [LICENSE](LICENSE) and [INTENT.md](INTENT.md) files for details.

Third-party npm package licenses are audited in CI via `license-checker`. The generated `THIRD_PARTY_LICENSES.html` is produced as a CI artifact and included in release bundles; it is not committed to this repository. Non-npm dependencies (e.g., [go-pmtiles](https://github.com/protomaps/go-pmtiles), [OpenMapTiles fonts](https://github.com/openmaptiles/fonts)) are tracked in `LICENSES/` with their license text and provenance.
