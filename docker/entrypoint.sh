#!/bin/sh
set -eu

/docker-entrypoint.d/40-runtime-config.sh
exec "$@"
