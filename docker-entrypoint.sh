#!/bin/sh
set -eu

export TRIVY_CACHE_DIR="${TRIVY_CACHE_DIR:-/app/data/trivy-cache}"

# The backend downloads the scanner databases itself, once for all workers.
exec "$@"