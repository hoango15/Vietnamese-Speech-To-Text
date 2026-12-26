#!/bin/sh
set -eu

smoke_image=${1:-thanh-am-frontend:ci}
smoke_id="${GITHUB_RUN_ID:-local}-$$"
smoke_network="frontend-smoke-$smoke_id"
smoke_web="frontend-web-$smoke_id"
smoke_api="frontend-api-$smoke_id"
smoke_delay=${FRONTEND_SMOKE_STARTUP_DELAY:-0}
case "$smoke_delay" in ''|*[!0-9]*) echo "Startup delay must be a non-negative integer." >&2; exit 1;; esac
smoke_tmp=$(mktemp -d)

cleanup() {
  smoke_status=$?
  if [ "$smoke_status" -ne 0 ]; then
    docker logs "$smoke_web" >&2 2>/dev/null || true
    docker logs "$smoke_api" >&2 2>/dev/null || true
  fi
  docker rm -f "$smoke_web" "$smoke_api" >/dev/null 2>&1 || true
  docker network rm "$smoke_network" >/dev/null 2>&1 || true
  rm -rf -- "$smoke_tmp"
}
trap cleanup EXIT

docker network create "$smoke_network" >/dev/null
if [ "$smoke_delay" -gt 0 ]; then
  docker run -d --name "$smoke_web" --network "$smoke_network" -p 127.0.0.1::80 \
    -e "SMOKE_STARTUP_DELAY=$smoke_delay" --entrypoint sh "$smoke_image" -c \
    'sleep "$SMOKE_STARTUP_DELAY"; exec /docker-entrypoint.sh nginx -g "daemon off;"' >/dev/null
else
  docker run -d --name "$smoke_web" --network "$smoke_network" -p 127.0.0.1::80 "$smoke_image" >/dev/null
fi
docker exec "$smoke_web" nginx -t
smoke_url="http://$(docker port "$smoke_web" 80/tcp)"

# Static pages must start even before Docker DNS can find the API container.
curl --fail --silent --show-error --retry 20 --retry-delay 1 --retry-all-errors \
  -D "$smoke_tmp/index.headers" -o "$smoke_tmp/index.html" "$smoke_url/"
curl --fail --silent --show-error "$smoke_url/projects/example?tab=content" -o "$smoke_tmp/route.html"
cmp "$smoke_tmp/index.html" "$smoke_tmp/route.html"
grep -qi '^Cache-Control:.*no-cache' "$smoke_tmp/index.headers"
curl --fail --silent --show-error -D "$smoke_tmp/appearance.headers" \
  -o "$smoke_tmp/appearance.js" "$smoke_url/appearance.js"
test -s "$smoke_tmp/appearance.js"
grep -qi '^Cache-Control:.*no-cache' "$smoke_tmp/appearance.headers"

cat > "$smoke_tmp/api.conf" <<'NGINX'
server {
    listen 8000;
    location /api/echo { default_type text/plain; return 200 "$request_uri|$http_authorization|$http_cookie"; }
    location /api/ { default_type text/plain; return 404 "api-not-found"; }
    location = /docs { return 200 "api-docs"; }
    location = /openapi.json { default_type application/json; return 200 '{"openapi":"3.1.0"}'; }
}
NGINX
docker run -d --name "$smoke_api" --network "$smoke_network" --network-alias api \
  --mount "type=bind,source=$smoke_tmp/api.conf,target=/etc/nginx/conf.d/default.conf,readonly" \
  "$smoke_image" >/dev/null

smoke_request='/api/echo?source=docker&check=1'
curl --fail --silent --show-error --retry 20 --retry-delay 1 --retry-all-errors \
  -H 'Authorization: Bearer container-smoke' -H 'Cookie: refresh_token=container-smoke' \
  "$smoke_url$smoke_request" -o "$smoke_tmp/api.txt"
test "$(cat "$smoke_tmp/api.txt")" = "$smoke_request|Bearer container-smoke|refresh_token=container-smoke"
test "$(curl --silent --show-error -o "$smoke_tmp/api-error.txt" -w '%{http_code}' "$smoke_url/api/missing")" = 404
test "$(cat "$smoke_tmp/api-error.txt")" = api-not-found
test "$(curl --fail --silent --show-error "$smoke_url/docs")" = api-docs
test "$(curl --fail --silent --show-error "$smoke_url/openapi.json")" = '{"openapi":"3.1.0"}'

smoke_asset=$(grep -oE '/assets/[^" ]+\.js' "$smoke_tmp/index.html" | head -n 1)
test -n "$smoke_asset"
curl --fail --silent --show-error -D "$smoke_tmp/asset.headers" -o "$smoke_tmp/asset.js" "$smoke_url$smoke_asset"
test -s "$smoke_tmp/asset.js"
grep -qi '^Cache-Control:.*max-age=31536000' "$smoke_tmp/asset.headers"
test "$(curl --silent --show-error -D "$smoke_tmp/missing.headers" -o "$smoke_tmp/missing.txt" -w '%{http_code}' "$smoke_url/assets/missing.js")" = 404

for smoke_headers in "$smoke_tmp/index.headers" "$smoke_tmp/appearance.headers" "$smoke_tmp/asset.headers" "$smoke_tmp/missing.headers"; do
  grep -qi '^X-Content-Type-Options: nosniff' "$smoke_headers"
  grep -qi '^Referrer-Policy: same-origin' "$smoke_headers"
  grep -qi '^Content-Security-Policy:.*frame-ancestors' "$smoke_headers"
done
echo "Container checks passed: SPA routes, appearance bootstrap, API proxy, assets, cache and security headers."
