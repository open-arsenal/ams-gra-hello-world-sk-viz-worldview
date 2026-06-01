# Build/test entry points.
# Local development uses containerized dev-* targets (never run commands directly on host).
# CI uses native-* targets (already inside the toolchain image).
# Quick local loop: make dev-test-fast while coding, make dev-check-fast before commit,
# make dev-check for full validation.
#
# Targets:
#   dev-build / dev-test / dev-check  — local dev (source-mounted in builder container)
#   dev-test-fast / dev-check-fast    — fast variants (skip heavy checks)
#   dev-audit                         — security advisory check
#   dev                               — interactive shell: make dev ARGS="sh"
#   build                             — build runtime container image
#   native-*                          — CI only (no container, runs on host)

CMD_BUILD := npm run build
CMD_TEST  := npm run test -- --run
CMD_TEST_FAST := npm run test -- --run
CMD_CHECK := npm run lint
CMD_CHECK_FAST := npm run lint
CMD_DOCS  := npm run docs
CMD_AUDIT := npm audit --audit-level=high && npx license-checker --production --failOn 'GPL-2.0-only;GPL-3.0-only;AGPL-3.0-only;SSPL-1.0;EUPL-1.1;EUPL-1.2'
CMD_LICENSES := npx license-checker --production --out THIRD_PARTY_LICENSES.html --customPath /dev/null
CMD_PREPARE := npm ci

# ---- Canonical validation aliases ----
.PHONY: gate gate-fast build build-no-cache clean build-builder \
	test test-fast check check-fast audit docs compose-up compose-build-up compose-dev-up

gate:
	$(MAKE) dev-check
	$(MAKE) dev-test

gate-fast:
	$(MAKE) dev-check-fast
	$(MAKE) dev-test-fast

build:
	$(MAKE) image-build

build-no-cache:
	$(MAKE) image-build-no-cache

clean:
	$(MAKE) image-clean
	$(MAKE) host-clean

build-builder:
	$(MAKE) image-build-builder

test:
	$(MAKE) image-test

test-fast:
	$(MAKE) dev-test-fast

check:
	$(MAKE) dev-check

check-fast:
	$(MAKE) dev-check-fast

audit:
	$(MAKE) image-audit

docs:
	$(MAKE) dev-docs

compose-up:
	podman-compose up

compose-build-up:
	podman-compose -f compose.yaml -f compose.build.yaml up --build

compose-dev-up:
	podman-compose -f compose.yaml -f compose.dev.yaml up --build

# ---- Host (no container, used by CI) ----
.PHONY: host-gate host-gate-fast host-build host-test host-test-fast \
	host-check host-check-fast host-audit host-licenses host-docs host-clean

host-gate: host-test host-check
host-gate-fast: host-test-fast host-check-fast

host-build:
	$(CMD_BUILD)
host-test:
	$(CMD_TEST)
host-test-fast:
	$(CMD_TEST_FAST)
host-check:
	$(CMD_CHECK)
host-check-fast:
	$(CMD_CHECK_FAST)
host-audit:
	test -f LICENSE
	test -f INTENT.md
	test -f CONTRIBUTING.md
	$(CMD_AUDIT)

host-licenses:
	$(CMD_LICENSES)

host-docs:
	$(CMD_DOCS)

host-clean:
	rm -rf dist build .cache tmp
	rm -f THIRD_PARTY_LICENSES.html

CONTAINER_RT := $(shell command -v podman 2>/dev/null || command -v docker 2>/dev/null)
CONTAINER_FORMAT_ARG := $(if $(findstring podman,$(CONTAINER_RT)),--format docker,)

# ---- Image Naming ----
IMAGE_NAME ?= registry.gitlab.com/open-arsenal/ams-gra/hello-world-sk/viz/worldview
BUILDER_NAME := $(IMAGE_NAME)/builder

# ---- Tag Policy ----
# Local: latest only.
# CI: commit SHA + branch slug, and latest on main.
ifeq ($(CI),true)
COMMIT_TAG := $(if $(CI_COMMIT_SHORT_SHA),$(CI_COMMIT_SHORT_SHA),$(shell git rev-parse --short HEAD 2>/dev/null || echo dev))
BRANCH_TAG := $(if $(CI_COMMIT_REF_SLUG),$(CI_COMMIT_REF_SLUG),$(shell git rev-parse --abbrev-ref HEAD 2>/dev/null | sed 's/[^a-zA-Z0-9._-]/-/g' || echo dev))

RUNTIME_TAGS := -t $(IMAGE_NAME):$(COMMIT_TAG) -t $(IMAGE_NAME):$(BRANCH_TAG)
BUILDER_TAGS := -t $(BUILDER_NAME):$(COMMIT_TAG) -t $(BUILDER_NAME):$(BRANCH_TAG)
RUN_TAG := $(COMMIT_TAG)

ifeq ($(CI_COMMIT_BRANCH),main)
RUNTIME_TAGS += -t $(IMAGE_NAME):latest
BUILDER_TAGS += -t $(BUILDER_NAME):latest
endif
else
RUNTIME_TAGS := -t $(IMAGE_NAME):latest
BUILDER_TAGS := -t $(BUILDER_NAME):latest
RUN_TAG := latest
endif

RUNTIME_IMG := $(IMAGE_NAME):$(RUN_TAG)
BUILDER_IMG := $(BUILDER_NAME):$(RUN_TAG)

# Persistent local caches for faster incremental rebuilds.
CACHE_KEY := $(shell echo "$(IMAGE_NAME)" | sed 's/[^a-zA-Z0-9_.-]/-/g')
NODE_MODULES_VOL := $(CACHE_KEY)-node-modules
IMAGE_RUN_ARGS := --rm -w /build
DEV_RUN_ARGS := --rm \
	-v $(CURDIR):/workspace:Z \
	-v $(NODE_MODULES_VOL):/workspace/node_modules \
	-w /workspace

# ---- Targets ----

# ---- Image-backed targets (no source mounts) ----
.PHONY: image-gate image-build image-build-no-cache image-clean \
	image-build-builder image-test image-check image-audit

image-gate: image-test image-check

image-build:
	$(CONTAINER_RT) build $(CONTAINER_FORMAT_ARG) --target runtime -f Containerfile $(RUNTIME_TAGS) .

image-build-no-cache:
	$(CONTAINER_RT) build $(CONTAINER_FORMAT_ARG) --target runtime -f Containerfile --no-cache $(RUNTIME_TAGS) .

image-clean:
	$(CONTAINER_RT) images --filter "reference=$(IMAGE_NAME)" -q | sort -u | xargs -r $(CONTAINER_RT) rmi -f
	$(CONTAINER_RT) images --filter "reference=$(BUILDER_NAME)" -q | sort -u | xargs -r $(CONTAINER_RT) rmi -f

image-build-builder:
	$(CONTAINER_RT) build $(CONTAINER_FORMAT_ARG) -f Containerfile --target builder $(BUILDER_TAGS) .

image-test: image-build-builder
	$(CONTAINER_RT) run $(IMAGE_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_TEST)"

image-check: image-build-builder
	$(CONTAINER_RT) run $(IMAGE_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_CHECK)"

image-audit: image-build-builder
	$(CONTAINER_RT) run $(IMAGE_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_AUDIT)"

# ---- Development targets (source-mounted local iteration) ----
.PHONY: dev dev-gate dev-gate-fast dev-build dev-test dev-test-fast \
	dev-check dev-check-fast dev-audit dev-docs

dev-gate: dev-test dev-check
dev-gate-fast: dev-test-fast dev-check-fast

dev: image-build-builder
	$(CONTAINER_RT) run --rm -it \
		-v $(CURDIR):/workspace:Z \
		-v $(NODE_MODULES_VOL):/workspace/node_modules \
		-w /workspace \
		$(BUILDER_IMG) $(ARGS)

dev-build: image-build-builder
	$(CONTAINER_RT) run $(DEV_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_PREPARE) && $(CMD_BUILD)"

dev-test: image-build-builder
	$(CONTAINER_RT) run $(DEV_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_PREPARE) && $(CMD_TEST)"

dev-test-fast: image-build-builder
	$(CONTAINER_RT) run $(DEV_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_PREPARE) && $(CMD_TEST_FAST)"

dev-check: image-build-builder
	$(CONTAINER_RT) run $(DEV_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_PREPARE) && $(CMD_CHECK)"

dev-check-fast: image-build-builder
	$(CONTAINER_RT) run $(DEV_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_PREPARE) && $(CMD_CHECK_FAST)"

dev-docs: image-build-builder
	$(CONTAINER_RT) run $(DEV_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_PREPARE) && $(CMD_DOCS)"

dev-audit: image-build-builder
	$(CONTAINER_RT) run $(DEV_RUN_ARGS) $(BUILDER_IMG) sh -c "$(CMD_PREPARE) && $(CMD_AUDIT)"
