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

CONTAINER_RT ?= $(or $(shell command -v podman 2>/dev/null || command -v docker 2>/dev/null),podman)
CONTAINER_FORMAT_ARG := $(if $(findstring podman,$(CONTAINER_RT)),--format docker,)

# Command Definitions
CMD_BUILD           := npm run build
CMD_TEST            := npm run test -- --run
CMD_TEST_FAST       := npm run test -- --run
CMD_CHECK_FAST      := npm run lint
CMD_DOC             := npm run docs
CMD_CHECK           := $(CMD_CHECK_FAST) && $(CMD_DOC)
CMD_FMT             := npx eslint --fix src
CMD_AUDIT           := npm audit --omit=dev
CMD_LICENSES        := npx license-checker-rseidelsohn --production --out THIRD_PARTY_LICENSES.html --customPath /dev/null
DISALLOWED_LICENSES := GPL-2.0-only;GPL-3.0-only;AGPL-3.0-only;SSPL-1.0;EUPL-1.1;EUPL-1.2

# ---- Dependency Management ----
.PHONY: ensure-deps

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

.PHONY: build test test-fast check check-fast fmt audit licenses doc docs gate gate-fast clean \
	build-builder-image build-runtime-image image

# ── CANONICAL DEVELOPMENT TARGETS (Native or Container-Switched) ─────────────
build: ensure-deps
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
	$(EXEC) npx license-checker-rseidelsohn --production --failOn '$(DISALLOWED_LICENSES)'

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
	$(CONTAINER_RT) build $(CONTAINER_FORMAT_ARG) --target builder -t $(IMAGE_NAME)-builder:$(TAG) -t $(IMAGE_NAME)-dev:$(TAG) -f Containerfile .

build-runtime-image:
	$(CONTAINER_RT) build $(CONTAINER_FORMAT_ARG) --target runtime -t $(IMAGE_NAME):$(TAG) -f Containerfile .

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
