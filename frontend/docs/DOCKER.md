# Frontend Docker deployment

The frontend image builds the locked React/Vite application with Node 24 and serves `dist/` using Nginx. It contains no backend, database, model or production credentials.

## Build

From the repository root:

```sh
docker build -t thanh-am-frontend ./frontend
```

Or run `docker build -t thanh-am-frontend .` from `frontend/`. The build context must be the frontend directory: `package.json`, `package-lock.json`, `nginx.conf` and `src/` are relative to it.

The multi-stage Dockerfile uses `npm ci` and `npm run build`. The runtime stage copies the generated application files and the Nginx configuration. `.dockerignore` excludes host dependencies, generated output, local caches, Git metadata and environment files, including nested `.env` files. The default frontend uses same-origin `/api/` and needs no frontend `.env`.

## Run with an existing API

The API must be reachable as `api:8000` on the same user-defined Docker network. For example, if the backend already runs on `thanh-am_default`:

```sh
docker run --rm --name thanh-am-web \
  --network thanh-am_default \
  -p 127.0.0.1:8080:80 \
  thanh-am-frontend
```

Replace the network name with the existing API network. Open `http://localhost:8080`. For a different API hostname or port, update `nginx.conf` before building. Docker's embedded DNS resolver refreshes the upstream address when the API container IP changes. Static pages can start before the API; API requests require the compatible backend to be available.

Nginx serves HTTP inside the container. Use a suitable HTTPS reverse proxy for an Internet deployment and configure the backend's allowed origins, trusted proxy settings and secure cookies for that public origin. Do not put backend secrets or payment credentials in the frontend image.

## Routing and cache

- Application routes such as `/projects/<id>` fall back to `index.html` for direct links and refreshes.
- `/api/` requests retain their paths, queries, authorization headers and cookies when forwarded to the API. API errors do not become SPA HTML.
- `/docs` and `/openapi.json` are proxied to the API. The frontend's same-origin CSP can block FastAPI Swagger's default CDN/inline scripts; self-host its assets or configure an appropriate policy for documentation if that UI is required.
- Hashed `/assets/` files cache for one year. Missing assets return 404; HTML is not cached.
- Security headers include CSP, `X-Content-Type-Options` and `Referrer-Policy`.
- The 6 MiB request-body limit accommodates the application's 5 MiB upload chunks. Large uploads still use the chunked upload API.
- Proxy reads allow up to 300 seconds. Backend permissions, authentication, upload limits and processing timeouts remain authoritative.

## Container checks

On Linux, macOS or WSL with Docker and Bash:

```sh
docker build -t thanh-am-frontend:ci ./frontend
bash frontend/scripts/test-container.sh thanh-am-frontend:ci
bash frontend/scripts/test-container-startup.sh thanh-am-frontend:ci
```

The script creates isolated temporary containers and a Docker network, then removes those containers/network when it exits. It checks Nginx syntax, static startup before the API, SPA routes, a stub API's path/query/auth/cookie forwarding and 404 response, asset caching and security headers. It uses synthetic test tokens and does not contact the real backend.

The startup regression delays the real Nginx entrypoint by three seconds while Docker already exposes its port, then runs the complete checks. The initial readiness request retries transient transport failures, including an empty reply (curl 52) or receive/reset error (curl 56), up to 20 retries. Exhausted retries and failed routing/header assertions still fail the job.

GitHub Actions runs the existing frontend tests/build, checks ignored build-context sentinels in the build stage, builds the final image and runs the container checks. These checks verify packaging and routing; they do not replace a browser test or integration test with the deployed backend.
