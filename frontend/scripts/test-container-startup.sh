#!/bin/sh
set -eu

# Exercise HTTP retries while the published port precedes Nginx readiness.
FRONTEND_SMOKE_STARTUP_DELAY=3 sh "$(dirname "$0")/test-container.sh" "${1:-thanh-am-frontend:ci}"
