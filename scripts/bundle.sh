#!/usr/bin/env bash
# scripts/bundle.sh — Produce a release artifact tar for worldview.
#
# Usage: scripts/bundle.sh <variant> <tag> <arch>
#   variant: "runtime" or "devkit"
#   tag:     release tag, e.g. "v2026.03.27"
#   arch:    architecture string, e.g. "amd64" or "arm64"
#
# Outputs: ./worldview-<tag>-<arch>.tar.gz or ./worldview-<tag>-devkit-<arch>.tar.gz
# Exit 0 on success, non-zero on failure.

set -euo pipefail

PROJECT="worldview"
VARIANT="${1:?Usage: bundle.sh <runtime|devkit> <tag> <arch>}"
TAG="${2:?Usage: bundle.sh <runtime|devkit> <tag> <arch>}"
ARCH="${3:?Usage: bundle.sh <runtime|devkit> <tag> <arch>}"
COMMIT="${CI_COMMIT_SHA:-$(git rev-parse HEAD)}"
PIPELINE_URL="${CI_PIPELINE_URL:-local}"
REGISTRY="${CI_REGISTRY_IMAGE:-registry.gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview}"
RUNTIME_IMAGE_REF="${REGISTRY}:${TAG}"
BUILDER_IMAGE_REF="${REGISTRY}/builder:${TAG}"
TILESERVER_IMAGE="${TILESERVER_IMAGE:-docker.io/protomaps/go-pmtiles:v1.30.1}"
CREATED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

if [[ "$VARIANT" != "runtime" && "$VARIANT" != "devkit" ]]; then
  echo "ERROR: variant must be 'runtime' or 'devkit', got '$VARIANT'" >&2
  exit 1
fi

if [[ "$VARIANT" == "devkit" ]]; then
  BUNDLE_DIR="${PROJECT}-${TAG}-devkit-${ARCH}"
  OUTPUT="${BUNDLE_DIR}.tar.gz"
else
  BUNDLE_DIR="${PROJECT}-${TAG}-${ARCH}"
  OUTPUT="${BUNDLE_DIR}.tar.gz"
fi

echo "=== Bundling ${PROJECT} ${TAG} (${VARIANT} / ${ARCH}) ==="

require_file() {
  local path="$1"
  if [[ ! -f "$path" ]]; then
    echo "ERROR: required file missing: $path" >&2
    exit 1
  fi
}

set_compose_image() {
  local path="$1"
  local image_name="$2"
  local image_ref="$3"
  sed -i -E 's|^( *image: ).*/'"${image_name}"':.*$|\1'"${image_ref}"'|' "$path"
}

# Require matching architecture evidence before saving images or replacing output.
require_file "sbom-runtime-${ARCH}.cdx.json"
require_file "sbom-tileserver-${ARCH}.cdx.json"
if [[ "$VARIANT" == "devkit" ]]; then
  require_file "sbom-builder-${ARCH}.cdx.json"
fi

# Clean
rm -rf "$BUNDLE_DIR" "$OUTPUT"
mkdir -p "${BUNDLE_DIR}/images"

# ── Save container images ─────────────────────────────────────────────────────
echo "Saving runtime image..."
buildah pull --arch="${ARCH}" "${RUNTIME_IMAGE_REF}"
buildah push "${RUNTIME_IMAGE_REF}" "docker-archive:${BUNDLE_DIR}/images/${PROJECT}-${TAG}-${ARCH}.tar:${RUNTIME_IMAGE_REF}"

# Save the tileserver image for offline deployment
echo "Saving tileserver image..."
buildah pull --arch="${ARCH}" "${TILESERVER_IMAGE}"
buildah push "${TILESERVER_IMAGE}" "docker-archive:${BUNDLE_DIR}/images/${PROJECT}-tileserver-${TAG}-${ARCH}.tar:${TILESERVER_IMAGE}"

if [[ "$VARIANT" == "devkit" ]]; then
  echo "Saving builder image..."
  buildah pull --arch="${ARCH}" "${BUILDER_IMAGE_REF}"
  buildah push "${BUILDER_IMAGE_REF}" "docker-archive:${BUNDLE_DIR}/images/${PROJECT}-builder-${TAG}-${ARCH}.tar:${BUILDER_IMAGE_REF}"
fi

# ── Copy compose, config ──────────────────────────────────────────────────────
cp compose.yaml "${BUNDLE_DIR}/compose.yaml"
set_compose_image "${BUNDLE_DIR}/compose.yaml" "${PROJECT}" "${RUNTIME_IMAGE_REF}"
cp env.example "${BUNDLE_DIR}/env.example"

# ── Assemble LICENSE/LICENSES/ and sboms/ directories ─────────────────────────
mkdir -p "${BUNDLE_DIR}/LICENSES" "${BUNDLE_DIR}/sboms"

# Required contract files
require_file LICENSE
require_file INTENT.md
require_file LICENSES/go-pmtiles/LICENSE
require_file LICENSES/go-pmtiles/README.md
require_file LICENSES/openmaptiles-fonts/LICENSE
require_file LICENSES/openmaptiles-fonts/README.md
require_file LICENSES/maplibre-demotiles/LICENSE
require_file LICENSES/maplibre-demotiles/README.md
require_file THIRD_PARTY_LICENSES.html

# Project license at top-level
cp LICENSE "${BUNDLE_DIR}/LICENSE"
cp INTENT.md "${BUNDLE_DIR}/INTENT.md"

# Non-package-manager dependency licenses
cp -r LICENSES/go-pmtiles "${BUNDLE_DIR}/LICENSES/go-pmtiles"
cp -r LICENSES/openmaptiles-fonts "${BUNDLE_DIR}/LICENSES/openmaptiles-fonts"
cp -r LICENSES/maplibre-demotiles "${BUNDLE_DIR}/LICENSES/maplibre-demotiles"

# Auto-generated third-party license report under LICENSES/
cp THIRD_PARTY_LICENSES.html "${BUNDLE_DIR}/LICENSES/THIRD_PARTY_LICENSES.html"

# Select matching CycloneDX SBOMs while preserving their names inside the bundle.
cp "sbom-runtime-${ARCH}.cdx.json" "${BUNDLE_DIR}/sboms/${PROJECT}-${TAG}-runtime.cdx.json"
cp "sbom-tileserver-${ARCH}.cdx.json" "${BUNDLE_DIR}/sboms/${PROJECT}-${TAG}-tileserver.cdx.json"

if [[ "$VARIANT" == "devkit" ]]; then
  cp "sbom-builder-${ARCH}.cdx.json" "${BUNDLE_DIR}/sboms/${PROJECT}-${TAG}-builder.cdx.json"
fi

# ── Devkit extras ─────────────────────────────────────────────────────────────
if [[ "$VARIANT" == "devkit" ]]; then
  echo "Archiving source..."
  mkdir -p "${BUNDLE_DIR}/source"
  git archive --format=tar --prefix="${PROJECT}-${TAG}-src/" HEAD \
    | gzip -n > "${BUNDLE_DIR}/source/${PROJECT}-${TAG}-src.tar.gz"

  cp compose.dev.yaml "${BUNDLE_DIR}/compose.dev.yaml"
  set_compose_image "${BUNDLE_DIR}/compose.dev.yaml" "${PROJECT}/builder" "${BUILDER_IMAGE_REF}"

  cp compose.build.yaml "${BUNDLE_DIR}/compose.build.yaml"
  set_compose_image "${BUNDLE_DIR}/compose.build.yaml" "${PROJECT}" "${RUNTIME_IMAGE_REF}"

  if [[ -d "docs/api" ]]; then
    echo "Bundling generated API documentation..."
    mkdir -p "${BUNDLE_DIR}/docs"
    cp -r docs/api "${BUNDLE_DIR}/docs/api"
  else
    echo "WARNING: docs/api not found. API documentation will not be included."
  fi
fi

# ── Generate manifest.json ────────────────────────────────────────────────────
jq -n \
  --arg project "$PROJECT" \
  --arg tag "$TAG" \
  --arg arch "$ARCH" \
  --arg commit "$COMMIT" \
  --arg pipeline_url "$PIPELINE_URL" \
  --arg created_at "$CREATED_AT" \
  --arg variant "$VARIANT" \
  --arg registry "$REGISTRY" \
  --slurpfile ports ports.json \
  --slurpfile deps dependencies.json \
  '{
    project: $project,
    tag: $tag,
    arch: $arch,
    commit: $commit,
    pipeline_url: $pipeline_url,
    created_at: $created_at,
    variant: $variant,
    license: "Apache-2.0",
    images: (
      if $variant == "devkit" then
        [
          {
            name: $project,
            tag: $tag,
            registry: $registry,
            file: "images/\($project)-\($tag)-\($arch).tar"
          },
          {
            name: "\($project)-tileserver",
            tag: "v1.30.1",
            registry: "docker.io/protomaps/go-pmtiles",
            file: "images/\($project)-tileserver-\($tag)-\($arch).tar"
          },
          {
            name: "\($project)-builder",
            tag: $tag,
            registry: "\($registry)/builder",
            file: "images/\($project)-builder-\($tag)-\($arch).tar"
          }
        ]
      else
        [
          {
            name: $project,
            tag: $tag,
            registry: $registry,
            file: "images/\($project)-\($tag)-\($arch).tar"
          },
          {
            name: "\($project)-tileserver",
            tag: "v1.30.1",
            registry: "docker.io/protomaps/go-pmtiles",
            file: "images/\($project)-tileserver-\($tag)-\($arch).tar"
          }
        ]
      end
    ),
    dependencies: (if $deps == [] then [] else $deps[0] end),
    ports: (if $ports == [] then [] else $ports[0] end)
  }' > "${BUNDLE_DIR}/manifest.json"

# ── Generate SHA256SUMS ──────────────────────────────────────────────────────
echo "Generating SHA256SUMS..."
(cd "$BUNDLE_DIR" && find . -type f ! -name SHA256SUMS ! -name manifest.json -print0 \
  | sort -z \
  | xargs -0 sha256sum > SHA256SUMS)

# ── Create final tar ─────────────────────────────────────────────────────────
echo "Creating ${OUTPUT}..."
tar czf "$OUTPUT" "$BUNDLE_DIR"
rm -rf "$BUNDLE_DIR"

echo "=== Done: ${OUTPUT} ==="
