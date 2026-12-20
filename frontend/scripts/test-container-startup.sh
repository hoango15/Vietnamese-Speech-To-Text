#!/usr/bin/env bash
set -euo pipefail

# Exercise the real image and curl while the published port precedes Nginx readiness.
docker() {
  if [[ "$1" == run && "$*" == *"--name frontend-web-"* ]]; then
    local args=("$@")
    local image=${args[${#args[@]}-1]}
    unset 'args[${#args[@]}-1]'
    command docker "${args[@]}" --entrypoint sh "$image" -c \
      "sleep 3; exec /docker-entrypoint.sh nginx -g 'daemon off;'"
  else
    command docker "$@"
  fi
}
export -f docker

bash "$(dirname "$0")/test-container.sh" "${1:-thanh-am-frontend:ci}"