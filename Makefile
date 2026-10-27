# ==============================================================================
# Worldview Makefile (Unified Interface with Container Switch)
# ==============================================================================

SHELL := /usr/bin/env bash

# Execution Mode: 0 = native direct execution (default), 1 = wrap in Podman dev container
CONTAINER  ?= 0
IMAGE_NAME ?= worldview
TAG        ?= latest

ifeq ($(CONTAINER),1)
EXEC := podman run --rm \
	$(if $(shell [ -t 0 ] && echo 1),-it,) \
	--userns=keep-id \
	-v $(CURDIR):/workspace:Z \
	-w /workspace \
	$(IMAGE_NAME)-dev:$(TAG)
else
EXEC :=
endif

CONTAINER_RT := $(shell command -v podman 2>/dev/null || command -v docker 2>/dev/null)
CONTAINER_FORMAT_ARG := $(if $(findstring podman,$(CONTAINER_RT)),--format docker,)

# Command Definitions
CMD_BUILD           := npm run build
CMD_TEST            := npm run test -- --run
CMD_TEST_FAST       := npm run test -- --run
CMD_CHECK_FAST      := npm run lint
CMD_DOC             := npm run docs
CMD_CHECK           := $(CMD_CHECK_FAST) && $(CMD_DOC)
CMD_FMT             := npx eslint --fix src
CMD_AUDIT           := npm audit || true
CMD_LICENSES        := npx license-checker --production --out THIRD_PARTY_LICENSES.html --customPath /dev/null
DISALLOWED_LICENSES := GPL-2.0-only;GPL-3.0-only;AGPL-3.0-only;SSPL-1.0;EUPL-1.1;EUPL-1.2
FONT_ZIP_SHA256     := 3a7a6c2dcd940a840aa6ffac8f39758252a667a0b329945b071fb44bf00e7f47

# ---- Dependency & Font Management ----
.PHONY: ensure-deps ensure-fonts

ensure-deps:
	@if [ ! -d "node_modules" ]; then \
		if [ -d "/build/node_modules" ]; then \
			echo "Reusing node_modules from /build/node_modules..."; \
			mkdir -p node_modules && cp -r /build/node_modules/. node_modules/; \
		elif [ "$(CONTAINER)" = "1" ]; then \
			echo "Resolving dependencies inside container..."; \
			$(EXEC) sh -c 'if [ ! -d "node_modules" ]; then if [ -d "/build/node_modules" ]; then echo "Reusing node_modules from /build/node_modules..."; mkdir -p node_modules && cp -r /build/node_modules/. node_modules/; else npm ci; fi; fi'; \
		else \
			echo "Installing dependencies with npm ci..."; \
			npm ci; \
		fi; \
	fi

ensure-fonts:
	@if [ ! -d "public/fonts" ] || [ -z "$$(ls -A public/fonts 2>/dev/null)" ]; then \
		if [ -d "/build/public/fonts" ] && [ -n "$$(ls -A /build/public/fonts 2>/dev/null)" ]; then \
			echo "Reusing fonts from /build/public/fonts..."; \
			mkdir -p public/fonts && cp -r /build/public/fonts/. public/fonts/; \
		elif [ "$(CONTAINER)" = "1" ]; then \
			echo "Resolving offline fonts via container..."; \
			$(EXEC) sh -c 'if [ ! -d "public/fonts" ] || [ -z "$$(ls -A public/fonts 2>/dev/null)" ]; then if [ -d "/build/public/fonts" ] && [ -n "$$(ls -A /build/public/fonts 2>/dev/null)" ]; then echo "Reusing fonts from /build/public/fonts..."; mkdir -p public/fonts && cp -r /build/public/fonts/. public/fonts/; else mkdir -p public/fonts /tmp && [ -f /tmp/fonts.zip ] || curl -fsSL -o /tmp/fonts.zip https://github.com/openmaptiles/fonts/releases/download/v2.0/v2.0.zip && echo "$(FONT_ZIP_SHA256)  /tmp/fonts.zip" | sha256sum -c - && unzip -qo /tmp/fonts.zip -d public/fonts/; fi; fi'; \
		else \
			echo "Downloading offline fonts..."; \
			mkdir -p public/fonts /tmp; \
			if [ ! -f /tmp/fonts.zip ] || ! echo "$(FONT_ZIP_SHA256)  /tmp/fonts.zip" | sha256sum -c - >/dev/null 2>&1; then \
				curl -fsSL -o /tmp/fonts.zip https://github.com/openmaptiles/fonts/releases/download/v2.0/v2.0.zip; \
				echo "$(FONT_ZIP_SHA256)  /tmp/fonts.zip" | sha256sum -c -; \
			fi; \
			unzip -qo /tmp/fonts.zip -d public/fonts/; \
		fi; \
	fi

.PHONY: build test test-fast check check-fast fmt audit licenses doc docs gate gate-fast clean \
	build-builder-image build-runtime-image image

# ── CANONICAL DEVELOPMENT TARGETS (Native or Container-Switched) ─────────────
build: ensure-deps ensure-fonts
	$(EXEC) $(CMD_BUILD)

test: ensure-deps
	$(EXEC) $(CMD_TEST)

test-fast: ensure-deps
	$(EXEC) $(CMD_TEST_FAST)

check: ensure-deps
	$(EXEC) sh -c '$(CMD_CHECK)'

check-fast: ensure-deps
	$(EXEC) $(CMD_CHECK_FAST)

fmt: ensure-deps
	$(EXEC) $(CMD_FMT)

audit: ensure-deps
	@test -f LICENSE || test -f LICENSE.md || { echo "ERROR: LICENSE or LICENSE.md must exist at repository root"; exit 1; }
	@test -f INTENT.md || { echo "ERROR: INTENT.md must exist at repository root"; exit 1; }
	@test -f CONTRIBUTING.md || { echo "ERROR: CONTRIBUTING.md must exist at repository root"; exit 1; }
	$(EXEC) sh -c '$(CMD_AUDIT)'
	$(EXEC) npx license-checker --production --failOn '$(DISALLOWED_LICENSES)'

licenses: ensure-deps
	$(EXEC) $(CMD_LICENSES)

doc: ensure-deps
	$(EXEC) $(CMD_DOC)

docs: doc

gate-fast: check-fast test-fast
	@echo "gate-fast passed."

gate: check test audit
	@echo "gate passed."

clean:
	rm -rf dist build .cache tmp coverage docs/api
	rm -f THIRD_PARTY_LICENSES.html sbom-*.cdx.json

# ── CONTAINER IMAGE ASSEMBLY ──────────────────────────────────────────────────
build-builder-image:
	podman build $(CONTAINER_FORMAT_ARG) --target builder -t $(IMAGE_NAME)-builder:$(TAG) -t $(IMAGE_NAME)-dev:$(TAG) -f Containerfile .

build-runtime-image:
	podman build $(CONTAINER_FORMAT_ARG) --target runtime -t $(IMAGE_NAME):$(TAG) -f Containerfile .

image: build-runtime-image

# ── COMPOSE INTEGRATION ───────────────────────────────────────────────────────
COMPOSE ?= podman-compose

.PHONY: compose-up compose-build-up compose-dev-up

compose-up:
	$(COMPOSE) up

compose-build-up:
	$(COMPOSE) -f compose.yaml -f compose.build.yaml up --build

compose-dev-up:
	$(COMPOSE) -f compose.yaml -f compose.dev.yaml up --build
