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
CI_REGISTRY="${CI_REGISTRY:-registry.gitlab.com}"
HELLO_WORLD_SK_NAMESPACE="${HELLO_WORLD_SK_NAMESPACE:-open-arsenal/ams-gra/hello-world-sk}"
REGISTRY="${CI_REGISTRY_IMAGE:-${CI_REGISTRY}/${HELLO_WORLD_SK_NAMESPACE}/viz/worldview}"
RUNTIME_IMAGE_REF="${REGISTRY}:${TAG}"
BUILDER_IMAGE_REF="${REGISTRY}/builder:${TAG}"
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

# Generate architecture-specific SBOMs if missing and syft is available.
if [[ ! -f "sbom-runtime-${ARCH}.cdx.json" ]]; then
  if command -v syft >/dev/null 2>&1; then
    echo "Generating sbom-runtime-${ARCH}.cdx.json using syft..."
    syft --platform "linux/${ARCH}" registry:"${RUNTIME_IMAGE_REF}" -o cyclonedx-json > "sbom-runtime-${ARCH}.cdx.json"
  fi
fi

if [[ "$VARIANT" == "devkit" && ! -f "sbom-builder-${ARCH}.cdx.json" ]]; then
  if command -v syft >/dev/null 2>&1; then
    echo "Generating sbom-builder-${ARCH}.cdx.json using syft..."
    syft --platform "linux/${ARCH}" registry:"${BUILDER_IMAGE_REF}" -o cyclonedx-json > "sbom-builder-${ARCH}.cdx.json"
  fi
fi

# Require matching architecture evidence before saving images or replacing output.
require_file "sbom-runtime-${ARCH}.cdx.json"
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

if [[ "$VARIANT" == "devkit" ]]; then
  echo "Saving builder image..."
  buildah pull --arch="${ARCH}" "${BUILDER_IMAGE_REF}"
  buildah push "${BUILDER_IMAGE_REF}" "docker-archive:${BUNDLE_DIR}/images/${PROJECT}-builder-${TAG}-${ARCH}.tar:${BUILDER_IMAGE_REF}"
fi

# ── Copy compose, config ──────────────────────────────────────────────────────
cp compose.yaml "${BUNDLE_DIR}/compose.yaml"
set_compose_image "${BUNDLE_DIR}/compose.yaml" "${PROJECT}" "${RUNTIME_IMAGE_REF}"
cp env.example "${BUNDLE_DIR}/env.example"
mkdir -p "${BUNDLE_DIR}/tiledata"
cp tiledata/.gitkeep "${BUNDLE_DIR}/tiledata/.gitkeep"

# ── Assemble LICENSE/LICENSES/ and sboms/ directories ─────────────────────────
mkdir -p "${BUNDLE_DIR}/LICENSES" "${BUNDLE_DIR}/sboms"

extract_licenses() {
  if [[ -f "THIRD_PARTY_LICENSES.html" ]]; then
    return 0
  fi

  if command -v npx >/dev/null 2>&1 && [[ -d "node_modules" ]]; then
    echo "Generating THIRD_PARTY_LICENSES.html using local npx..."
    npx license-checker-rseidelsohn --production --out THIRD_PARTY_LICENSES.html --customPath /dev/null
    return 0
  fi

  echo "Extracting THIRD_PARTY_LICENSES.html from ${BUILDER_IMAGE_REF}..."
  local container_id=""

  if ! container_id=$(buildah from --arch="${ARCH}" "${BUILDER_IMAGE_REF}"); then
    echo "ERROR: failed to create extraction container from ${BUILDER_IMAGE_REF}" >&2
    exit 1
  fi

  if buildah run "$container_id" test -f /build/THIRD_PARTY_LICENSES.html 2>/dev/null; then
    if ! buildah run "$container_id" cat /build/THIRD_PARTY_LICENSES.html > THIRD_PARTY_LICENSES.html; then
      buildah rm "$container_id" >/dev/null 2>&1 || true
      echo "ERROR: failed to extract /build/THIRD_PARTY_LICENSES.html from ${BUILDER_IMAGE_REF}" >&2
      exit 1
    fi
  else
    if ! buildah run "$container_id" sh -c 'cd /build && npx license-checker-rseidelsohn --production --out THIRD_PARTY_LICENSES.html --customPath /dev/null && cat THIRD_PARTY_LICENSES.html' > THIRD_PARTY_LICENSES.html; then
      buildah rm "$container_id" >/dev/null 2>&1 || true
      echo "ERROR: failed to generate THIRD_PARTY_LICENSES.html from ${BUILDER_IMAGE_REF}" >&2
      exit 1
    fi
  fi

  buildah rm "$container_id" >/dev/null 2>&1 || true
}

extract_docs() {
  if [[ -d "docs/api" ]]; then
    return 0
  fi

  if command -v npm >/dev/null 2>&1 && [[ -d "node_modules" ]]; then
    echo "Generating API documentation using local npm..."
    npm run docs
    return 0
  fi

  echo "Extracting API documentation from ${BUILDER_IMAGE_REF}..."
  local container_id=""

  if ! container_id=$(buildah from --arch="${ARCH}" "${BUILDER_IMAGE_REF}"); then
    echo "ERROR: failed to create extraction container from ${BUILDER_IMAGE_REF} for docs" >&2
    exit 1
  fi

  if ! buildah run "$container_id" test -d /build/docs/api 2>/dev/null; then
    if ! buildah run "$container_id" sh -c 'cd /build && npm run docs'; then
      buildah rm "$container_id" >/dev/null 2>&1 || true
      echo "ERROR: failed to generate /build/docs/api in ${BUILDER_IMAGE_REF}" >&2
      exit 1
    fi
  fi

  if ! buildah run "$container_id" test -d /build/docs/api 2>/dev/null; then
    buildah rm "$container_id" >/dev/null 2>&1 || true
    echo "ERROR: failed to extract /build/docs/api from ${BUILDER_IMAGE_REF}" >&2
    exit 1
  fi

  mkdir -p docs
  if ! buildah run "$container_id" tar -cf - -C /build docs/api | tar -xf - -C .; then
    buildah rm "$container_id" >/dev/null 2>&1 || true
    echo "ERROR: failed to copy /build/docs/api from ${BUILDER_IMAGE_REF}" >&2
    exit 1
  fi
  buildah rm "$container_id" >/dev/null 2>&1 || true
}

extract_licenses

# Required contract files
require_file LICENSE
require_file INTENT.md
require_file LICENSES/maplibre-demotiles/LICENSE
require_file LICENSES/maplibre-demotiles/README.md
require_file THIRD_PARTY_LICENSES.html

# Project license at top-level
cp LICENSE "${BUNDLE_DIR}/LICENSE"
cp INTENT.md "${BUNDLE_DIR}/INTENT.md"

# Non-package-manager dependency licenses
cp -r LICENSES/maplibre-demotiles "${BUNDLE_DIR}/LICENSES/maplibre-demotiles"

# Auto-generated third-party license report under LICENSES/
cp THIRD_PARTY_LICENSES.html "${BUNDLE_DIR}/LICENSES/THIRD_PARTY_LICENSES.html"

# Select matching CycloneDX SBOMs while preserving their names inside the bundle.
cp "sbom-runtime-${ARCH}.cdx.json" "${BUNDLE_DIR}/sboms/${PROJECT}-${TAG}-runtime.cdx.json"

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

  extract_docs
  echo "Bundling generated API documentation..."
  mkdir -p "${BUNDLE_DIR}/docs"
  cp -r docs/api "${BUNDLE_DIR}/docs/api"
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
