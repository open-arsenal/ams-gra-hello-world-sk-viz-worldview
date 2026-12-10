# Global ARGs must be before the first FROM so --build-arg values
# substitute into FROM instructions. ARGs declared between stages are
# stage-scoped and --build-arg will NOT override them in FROM lines.
#
# Locally these default to empty, so builder-cache resolves to the local
# builder stage. In CI, build-runtime passes:
#   BUILDER_PREFIX=registry.gitlab.com/group/project/  (note trailing slash)
#   BUILDER_TAG=:abc1234
# which resolves to "FROM registry.gitlab.com/group/project/builder:abc1234",
# pulling the cached builder instead of rebuilding from source.
ARG BUILD_IMAGE=quay.io/almalinuxorg/almalinux:10.2-20261114
ARG RUNTIME_IMAGE=quay.io/almalinuxorg/10-minimal:10.2-20261114
ARG DEV_BASE_IMAGE=dev
ARG BUILDER_PREFIX=
ARG BUILDER_TAG=
ARG NODE_VERSION=24.21.0
ARG NODE_SHA256_X86_64=fd8e59d5a511510f6a298afb548f18c7d2b1be404d8b4a27d94fbe49f56cb2d6
ARG NODE_SHA256_AARCH64=6ad1325edbdb5649c379b75a237147a666c95d4f9ae8d340fef2d1575d289ad2

# ---- Dev / Builder Base ----
FROM ${BUILD_IMAGE} AS dev
ARG NODE_VERSION
ARG NODE_SHA256_X86_64
ARG NODE_SHA256_AARCH64

# Install build tools and SHA-256-verified Node.js LTS toolchain
RUN dnf install -y --setopt=install_weak_deps=False --nodocs make curl tar xz ca-certificates \
    && dnf clean all \
    && ARCH_UNAME="$(uname -m)" \
    && if [ "${ARCH_UNAME}" = "x86_64" ]; then \
         NODE_ARCH="x64"; \
         NODE_SHA256="${NODE_SHA256_X86_64}"; \
       else \
         NODE_ARCH="arm64"; \
         NODE_SHA256="${NODE_SHA256_AARCH64}"; \
       fi \
    && curl -fsSL -o /tmp/node.tar.xz "https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-linux-${NODE_ARCH}.tar.xz" \
    && echo "${NODE_SHA256}  /tmp/node.tar.xz" | sha256sum -c - \
    && tar -xJf /tmp/node.tar.xz -C /usr/local --strip-components=1 \
    && rm -f /tmp/node.tar.xz \
    && node --version && npm --version \
    && mkdir -p /tmp/npm-cache /workspace \
    && chmod -R a+rwX /tmp/npm-cache /workspace

ENV npm_config_cache=/tmp/npm-cache

# Download MapLibre world.pmtiles default basemap (z0-6, ~3.65 MiB) for offline startup.
ENV WORLD_PMTILES_SHA256=9a4f4369aa49590f890b49b4885017d3623c29399c16654c2bd27238d964ae6d
RUN mkdir -p /opt/worldview/tiledata \
    && curl -fsSL -o /opt/worldview/tiledata/world.pmtiles https://demotiles.maplibre.org/pmtiles/vector/world.pmtiles \
    && echo "${WORLD_PMTILES_SHA256}  /opt/worldview/tiledata/world.pmtiles" | sha256sum -c -

WORKDIR /workspace

# ---- Builder ----
FROM ${DEV_BASE_IMAGE} AS builder
WORKDIR /build

# Prime dependency cache before full source copy.
COPY package*.json ./
COPY scripts/patch-cesium-engine.mjs ./scripts/patch-cesium-engine.mjs
RUN npm ci

# Stage verified default world.pmtiles basemap in /build/tiledata for builder-cache consumers.
RUN mkdir -p tiledata \
    && cp /opt/worldview/tiledata/world.pmtiles tiledata/world.pmtiles \
    && echo "${WORLD_PMTILES_SHA256}  tiledata/world.pmtiles" | sha256sum -c -

# Copy in required assets
COPY Makefile index.html vite.config.js vitest.config.js eslint.config.mjs jsdoc.json ./
COPY README.md CONTRIBUTING.md LICENSE INTENT.md ./
COPY compose.yaml compose.build.yaml compose.dev.yaml env.example ports.json dependencies.json ./
COPY tests/ ./tests/
COPY docs/ ./docs/
COPY LICENSES/ ./LICENSES/
COPY src/ ./src/
COPY docker/ ./docker/
COPY scripts/ ./scripts/
COPY public/50x.html ./public/50x.html
COPY public/map-styles/ ./public/map-styles/

# Build the application, third-party license report, and documentation
RUN npm run build \
    && npx license-checker-rseidelsohn --production --out THIRD_PARTY_LICENSES.html --customPath /dev/null \
    && npm run docs

# ---- Builder Cache ----
FROM ${BUILDER_PREFIX}builder${BUILDER_TAG} AS builder-cache

# ---- Runtime ----
FROM ${RUNTIME_IMAGE} AS runtime

# Install Nginx on AlmaLinux 10-minimal and configure non-root UID/GID 101 execution
RUN microdnf install -y --setopt=install_weak_deps=0 --nodocs nginx \
    && microdnf clean all \
    && rm -rf /usr/share/nginx/html/* /etc/nginx/conf.d/* /var/cache/dnf \
    && mkdir -p /etc/nginx/conf.d /var/cache/nginx /docker-entrypoint.d /usr/share/nginx/html \
    && chown -R 101:101 /etc/nginx/conf.d /var/cache/nginx \
    && chmod 1777 /etc/nginx/conf.d /var/cache/nginx

COPY docker/nginx.conf /etc/nginx/nginx.conf
# Copy static assets, licenses, and default PMTiles archive from builder-cache stage
COPY --from=builder-cache /build/dist /usr/share/nginx/html
COPY --from=builder-cache /build/LICENSES/maplibre-demotiles /usr/share/nginx/html/licenses/maplibre-demotiles
COPY --from=builder-cache /build/tiledata/world.pmtiles /usr/share/nginx/html/tiledata/world.pmtiles
# Generate runtime-config.js and Nginx site configuration from container environment on startup.
COPY docker/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
COPY docker/entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod 0755 /docker-entrypoint.d/40-runtime-config.sh /usr/local/bin/entrypoint.sh

USER 101:101

EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD ["curl", "-fsS", "-o", "/dev/null", "http://127.0.0.1:8080/ready"]

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["nginx", "-e", "/dev/stderr", "-g", "daemon off;"]
