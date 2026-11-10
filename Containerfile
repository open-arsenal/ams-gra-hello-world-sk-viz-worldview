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
ARG BUILD_IMAGE=docker.io/library/node:24.11.0-alpine
ARG RUNTIME_IMAGE=docker.io/library/nginx:1.31.6-alpine
ARG BUILDER_PREFIX=
ARG BUILDER_TAG=

# ---- Dev / Builder Base ----
FROM ${BUILD_IMAGE} AS dev

# Install build tools: curl/unzip for font fetch, make for CI targets
RUN apk add --no-cache bash curl unzip make \
    && mkdir -p /home/node/.npm /workspace \
    && chmod -R a+rwX /home/node /workspace

# Download MapLibre world.pmtiles default basemap (z0-6, ~3.65 MiB) for offline startup.
ENV WORLD_PMTILES_SHA256=9a4f4369aa49590f890b49b4885017d3623c29399c16654c2bd27238d964ae6d
RUN mkdir -p /opt/worldview/tiledata \
    && curl -fsSL -o /opt/worldview/tiledata/world.pmtiles https://demotiles.maplibre.org/pmtiles/vector/world.pmtiles \
    && echo "${WORLD_PMTILES_SHA256}  /opt/worldview/tiledata/world.pmtiles" | sha256sum -c -

WORKDIR /workspace

# ---- Builder ----
FROM dev AS builder
WORKDIR /build

# Prime dependency cache before full source copy.
COPY package*.json ./
RUN npm ci

# Download Open Sans Regular/Semibold PBF glyphs for offline map labels.
ENV FONT_ZIP_SHA256=3a7a6c2dcd940a840aa6ffac8f39758252a667a0b329945b071fb44bf00e7f47
RUN mkdir -p public/fonts
RUN curl -fsSL -o /tmp/fonts.zip https://github.com/openmaptiles/fonts/releases/download/v2.0/v2.0.zip
RUN echo "${FONT_ZIP_SHA256}  /tmp/fonts.zip" | sha256sum -c -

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
COPY public/map-styles/ ./public/map-styles/

RUN unzip -qo /tmp/fonts.zip -d public/fonts/

# Build the application, third-party license report, and documentation
RUN npm run build \
    && npx license-checker --production --out THIRD_PARTY_LICENSES.html --customPath /dev/null \
    && npm run docs

# ---- Builder Cache ----
FROM ${BUILDER_PREFIX}builder${BUILDER_TAG} AS builder-cache

# ---- Runtime ----
FROM ${RUNTIME_IMAGE} AS runtime
# Remove default nginx static assets
RUN rm -rf /usr/share/nginx/html/*
# Copy static assets from builder-cache stage
COPY --from=builder-cache /build/dist /usr/share/nginx/html
COPY --from=builder-cache /build/LICENSES/maplibre-demotiles /usr/share/nginx/html/licenses/maplibre-demotiles
COPY --from=builder-cache /build/tiledata/world.pmtiles /opt/worldview/tiledata/world.pmtiles
# Generate runtime-config.js from container environment on startup.
COPY docker/40-runtime-config.sh /docker-entrypoint.d/40-runtime-config.sh
RUN chmod +x /docker-entrypoint.d/40-runtime-config.sh

EXPOSE 80

HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=3 \
  CMD wget -q -O /dev/null http://127.0.0.1/ || exit 1

CMD ["nginx", "-g", "daemon off;"]
