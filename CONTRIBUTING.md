# Contributing to Worldview

## Prerequisites

Install the following tools for container and version-control operations:

- [Podman](https://podman.io/getting-started/installation) (or Docker)
- [podman-compose](https://github.com/containers/podman-compose) (`pip install podman-compose`)
- Git
- GNU Make

For default native host execution (`CONTAINER=0`), also install:

- Node.js 24 and npm (matches the Node.js builder base image configured in [`Containerfile`](Containerfile) and [`.gitlab-ci.yml`](.gitlab-ci.yml))
- `curl`, `unzip`, and `sha256sum`

On the first build, `ensure-fonts` uses `curl`, `unzip`, and `sha256sum` to download OpenMapTiles v2.0 Protocolbuffer Binary Format (PBF) font glyphs.

For containerized execution (`CONTAINER=1`) and continuous integration, `make build-builder-image` builds `worldview-dev:latest` from [`Containerfile`](Containerfile). That image includes Node.js, `bash`, `curl`, `unzip`, `make`, locked npm dependencies, and pre-fetched map and font assets.

## Building and testing locally

Worldview uses the Unified Makefile Contract (`CONTAINER ?= 0`). By default, Make targets run directly on the host. When `CONTAINER=1` is set, Make runs commands inside the `worldview-dev:latest` Podman container with the repository mounted at `/workspace`.

Target prerequisites resolve dependencies and font assets automatically:

- If `node_modules` is absent, `ensure-deps` runs `npm ci` (or copies `/build/node_modules` inside the container).
- If `public/fonts` is absent or empty, `ensure-fonts` downloads OpenMapTiles fonts `v2.0` into `public/fonts` and verifies the SHA-256 checksum configured in [`Makefile`](Makefile) before extraction.

```bash
# Run the full verification gate before opening a Merge Request (MR)
make gate

# Run the fast verification gate during iteration
make gate-fast

# Build the production client bundle into dist/
make build

# Run ESLint on src/
make check-fast

# Run ESLint and JSDoc generation
make check

# Run the Vitest suite once
make test-fast
make test

# Apply automatic ESLint fixes across src/
make fmt

# Verify root governance files, run npm audit, and enforce production license rules
make audit

# Generate THIRD_PARTY_LICENSES.html for production npm dependencies
make licenses

# Build JSDoc HTML API documentation into docs/api/
make doc
make docs

# Remove generated build, documentation, license, and SBOM outputs
make clean
```

| Target | Command / behavior |
|---|---|
| `make gate` | Runs `check`, `test`, and `audit`. Run this target before opening an MR. |
| `make gate-fast` | Runs `check-fast` and `test-fast` for fast local feedback. |
| `make build` | Runs `ensure-deps` and `ensure-fonts`, then builds the production client bundle into `dist/` (`npm run build` / `vite build`). |
| `make check-fast` | Runs ESLint across `src/` (`npm run lint`). |
| `make check` | Runs ESLint (`npm run lint`) and builds JSDoc API documentation (`npm run docs`). |
| `make test-fast` | Runs the Vitest unit test suite once (`npm run test -- --run`). |
| `make test` | Runs the Vitest unit test suite once (`npm run test -- --run`). |
| `make fmt` | Applies automatic ESLint fixes across `src/` (`npx eslint --fix src`). |
| `make audit` | Verifies that `LICENSE` (or `LICENSE.md`), `INTENT.md`, and `CONTRIBUTING.md` exist at the repository root. Runs `npm audit \|\| true` and checks production licenses with `npx license-checker --production --failOn 'GPL-2.0-only;GPL-3.0-only;AGPL-3.0-only;SSPL-1.0;EUPL-1.1;EUPL-1.2'`. |
| `make licenses` | Generates `THIRD_PARTY_LICENSES.html` for production npm dependencies (`npx license-checker --production --out THIRD_PARTY_LICENSES.html --customPath /dev/null`). |
| `make doc` / `make docs` | Builds JSDoc HTML API documentation into `docs/api/` (`npm run docs` / `jsdoc -c jsdoc.json`). |
| `make clean` | Removes `dist`, `build`, `.cache`, `tmp`, `coverage`, `docs/api`, `THIRD_PARTY_LICENSES.html`, and `sbom-*.cdx.json`. |

### Containerized execution and image builds

To run Make targets inside the Podman development container or build container images locally:

```bash
# Build builder and development images (worldview-builder:latest and worldview-dev:latest)
make build-builder-image

# Run verification gates inside worldview-dev:latest
make gate-fast CONTAINER=1
make gate CONTAINER=1

# Build the production Nginx runtime image (worldview:latest)
make build-runtime-image
make image
```

### Running the stack locally

Use the Compose targets to run the viewer and `tileserver` services defined in [`compose.yaml`](compose.yaml):

```bash
# Start the configured runtime and tileserver images (podman-compose up)
make compose-up

# Build the runtime image from local source and start the stack
# (podman-compose -f compose.yaml -f compose.build.yaml up --build)
make compose-build-up

# Start the development Compose overlay with the live Vite server
# (podman-compose -f compose.yaml -f compose.dev.yaml up --build)
make compose-dev-up
```

## Code style and testing guidelines

### Code style and linting

- Lint all JavaScript modules under `src/**/*.js` with `make check-fast`. [`eslint.config.mjs`](eslint.config.mjs) configures `@eslint/js` recommended rules, browser globals, and `no-unused-vars` with `argsIgnorePattern: "^_"`.
- Apply automatic ESLint fixes with `make fmt` (`npx eslint --fix src`).
- Document exported functions and modules with JSDoc comments. Verify that `make doc` (`jsdoc -c jsdoc.json`, included in `make check`) generates `docs/api/` without errors.
- Keep `package-lock.json` synchronized with `package.json` so `npm ci` runs deterministically.

### Testing guidelines

- Test observable behavior, edge cases, and failure paths rather than internal implementation details.
- Run unit tests with `make test` or `make test-fast`. [`vitest.config.js`](vitest.config.js) runs `src/**/*.test.js` in the Node test environment.
- Maintain the V8 coverage thresholds configured in [`vitest.config.js`](vitest.config.js) across `src/**/*.js` (excluding `src/**/*.test.js` and `src/main.js`): at least 90% lines, 90% functions, 90% statements, and 80% branches.
- Prefer inline fixtures or schema-pinned Universal Command and Control Interface (UCI) v2.5 fixtures in `tests/fixtures/uci/v2_5/` over ad-hoc external files.
- Do not grep source code, logs, or command output as test assertions.
- Do not test file existence or repository directory structure in unit tests.
- Cover one logical concept per test with a descriptive name.
- When you modify `src/main.js`, `index.html`, Vite bundling, `docker/40-runtime-config.sh`, or `public/map-styles/`, also build and verify the runtime container (`make compose-build-up` or `make build-runtime-image`).

## Merge request guidelines

Before opening an MR, verify the following requirements:

1. **Full gate passes:** Run `make gate` (`make gate-fast` during iteration). Confirm that all checks, tests, and audits succeed.
2. **Lints and JSDoc build pass:** Run `make check`. Confirm that ESLint and JSDoc report zero errors.
3. **Tests and coverage thresholds pass:** Add or update behavioral tests in `src/**/*.test.js` for new logic and failure paths. Verify that V8 coverage meets the thresholds in [`vitest.config.js`](vitest.config.js).
4. **Documentation is updated:** When changing configuration, interfaces, or runtime behavior, update [`README.md`](README.md) and affected files under `docs/` ([`docs/architecture.md`](docs/architecture.md), [`docs/configuration.md`](docs/configuration.md), [`docs/contracts.md`](docs/contracts.md), [`docs/decisions.md`](docs/decisions.md), [`docs/troubleshooting.md`](docs/troubleshooting.md)).
5. **Commit messages are clear:** Describe what changed and why.

On merge requests and `main`, the CI pipeline ([`.gitlab-ci.yml`](.gitlab-ci.yml) via `ci-components/hwsk-service`) runs the following stages:

- Builds `amd64` and `arm64` builder images.
- Runs `make gate` in the `validate` stage.
- Builds `amd64` and `arm64` runtime images.
- Runs container scanning, secret detection, Static Application Security Testing (SAST), and Infrastructure as Code (IaC) SAST in the `security` stage.
- Assembles multi-architecture image manifests.
- Generates CycloneDX Software Bill of Materials (SBOM) artifacts for the runtime, builder, and `go-pmtiles` tileserver images.

All required CI jobs must pass before merge.

## Licensing

Worldview is licensed under the Apache License 2.0. See [`LICENSE`](LICENSE) and [`INTENT.md`](INTENT.md).

Third-party dependencies fall into two categories:

- **npm packages:** `make audit` runs `npm audit` and `license-checker`. It fails on disallowed licenses (`GPL-2.0-only`, `GPL-3.0-only`, `AGPL-3.0-only`, `SSPL-1.0`, `EUPL-1.1`, and `EUPL-1.2`). `make licenses` generates `THIRD_PARTY_LICENSES.html`.
- **Non-npm dependencies** (`go-pmtiles`, `openmaptiles-fonts`, and `maplibre-demotiles`): Declared in [`dependencies.json`](dependencies.json) and tracked in `LICENSES/<name>/`. Each directory contains `LICENSES/<name>/LICENSE` and `LICENSES/<name>/README.md`. The `README.md` file uses YAML Ain't Markup Language (YAML) front matter with `LICENSE:` (Software Package Data Exchange (SPDX) identifier) and `SOURCE:` (upstream URL).

When adding a new non-npm dependency:

1. Create `LICENSES/<name>/LICENSE` with the dependency's license text.
2. Create `LICENSES/<name>/README.md` with YAML front matter that sets `LICENSE:` (SPDX identifier) and `SOURCE:` (upstream URL).
3. Add a corresponding entry (`name`, `version`, `license`, `source`, `modified`, `modifications`) to [`dependencies.json`](dependencies.json).
