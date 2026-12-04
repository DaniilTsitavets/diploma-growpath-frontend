# Containerization

Facts about the containers of this repository. The backend repository has its own Docker setup; nothing from it is
described here.

## Scope

- The production site is not a container: the build output is uploaded to S3 and served by CloudFront
  ([deployment](docs/deployment.md)).
- The containers are the stack for running the frontend without the backend: a stand-in API and nginx with the built
  application ([stand-in backend](docs/mock-backend.md)). They need no LocalStack, no Cognito and no accounts.
- Start: `npm run mock:up`, open <http://localhost:8088>. Stop: `npm run mock:down`.

## Files

| File                               | Purpose                                                          |
| ---------------------------------- | ---------------------------------------------------------------- |
| `docker-compose.yml`               | the two services, limits, healthchecks, published port           |
| `mock/Dockerfile.api`              | image of the stand-in API                                        |
| `mock/Dockerfile.api.dockerignore` | build context of that image (allowlist)                          |
| `mock/Dockerfile.web`              | image of the application with nginx                              |
| `mock/Dockerfile.web.dockerignore` | build context of that image (allowlist)                          |
| `mock/nginx.conf`                  | nginx template: routes, host redirect, cache headers, gzip       |
| `mock/mock-proxy.conf`             | proxy headers shared by the routes                               |
| `.dockerignore`                    | default ignore list, used by a build that has no file of its own |
| `.env.example`                     | variable `MOCK_HOST`                                             |

Both builds use the repository root as the context and are started with `docker compose`.

## Images

| Image                    | Purpose                                    | Final base                                  | Size (before, after) |
| ------------------------ | ------------------------------------------ | ------------------------------------------- | -------------------- |
| `api` (`Dockerfile.api`) | stand-in backend: `/v1`, sign-in, pictures | `alpine:3.24` with the Node 22.23.5 binary  | 165 MB, 122 MB       |
| `web` (`Dockerfile.web`) | built application and nginx                | `nginxinc/nginx-unprivileged:1.27.5-alpine` | 50.6 MB, 50.6 MB     |

**api.** The server has no dependencies, so the image needs only the Node binary. The base is plain Alpine, and the
binary is taken from `node:22.23.5-alpine3.24`. The official `node:22-alpine` image (164 MB) also carries npm,
corepack and yarn, which the server does not use.

**web.** Two stages. The first (`node:22.23.5-alpine3.24`) installs the packages and runs `npm run build`; only
`dist/` goes to the second stage. nginx-unprivileged is the official nginx image that runs as a non-root user, so the
container needs no root.

Optimizations:

- api: Node binary without the rest of the official image; debug symbols stripped from the binary (126 MB to 109 MB);
  only `server.mjs`, `data/` and `media/` are copied (no tests, no sources of the application).
- web: the package layer comes first and is rebuilt only when `package.json` or the lock changes; `npm ci` uses a
  BuildKit cache mount for the npm cache; the lock files are bind-mounted into that step instead of copied; the build
  stage is not part of the final image.
- Build contexts are allowlists (`*`, then `!path`), so a change in `docs/`, `e2e/` or the tests does not invalidate
  a layer.
- Base images are pinned to a version (`node:22.23.5-alpine3.24`, `alpine:3.24`, `nginx-unprivileged:1.27.5-alpine`).
- Both containers run as non-root with a numeric user (api: 10001, web: 101).
- nginx compresses text responses (`gzip`); the main script is 441,817 bytes plain and 160,099 bytes compressed.
- Files under `/assets/` carry a hash and are served with `max-age=31536000, immutable`; the HTML with `no-cache`.

## Containers

| Item            | `api`                                          | `web`                                                                                 |
| --------------- | ---------------------------------------------- | ------------------------------------------------------------------------------------- |
| Role            | stand-in backend with in-memory state          | serves the application, proxies `/v1`, `/cognito`, `/media`, `/mock-storage` to `api` |
| Port            | 3100, not published                            | 8080 inside, published as `127.0.0.1:8088`                                            |
| Volumes         | none                                           | none                                                                                  |
| User            | `app`, UID 10001                               | `nginx`, UID 101                                                                      |
| Root filesystem | read-only                                      | read-only; `tmpfs` on `/tmp` and `/etc/nginx/conf.d` (rendered configuration)         |
| Capabilities    | all dropped, `no-new-privileges`               | all dropped, `no-new-privileges`                                                      |
| Memory limit    | 128 MB                                         | 64 MB                                                                                 |
| CPU limit       | 0.5                                            | 0.5                                                                                   |
| Processes       | at most 64                                     | at most 64                                                                            |
| Restart         | `unless-stopped`                               | `unless-stopped`                                                                      |
| Start order     | first                                          | after `api` is healthy                                                                |
| Healthcheck     | `GET /v1/items?limit=1` from inside, every 5 s | `GET /` from inside with the `Host` of `MOCK_HOST`, every 5 s                         |

Both healthchecks check every second during the first 15 seconds (`start_period`, `start_interval`), then every 5
seconds, with 3 s timeout and 10 retries.

## Environment variables

| Variable                                                                 | Where                   | Default                                      | Meaning                                                           |
| ------------------------------------------------------------------------ | ----------------------- | -------------------------------------------- | ----------------------------------------------------------------- |
| `MOCK_HOST`                                                              | `docker-compose.yml`    | `localhost:8088`                             | the address the browser opens; the page is built for it           |
| `PUBLIC_ORIGIN`                                                          | build argument of `web` | `http://` + `MOCK_HOST`                      | Cognito, pictures and API addresses compiled into the application |
| `PUBLIC_HOST`                                                            | `web`, at run time      | `MOCK_HOST`                                  | filled into the nginx template; other host names get a 301 to it  |
| `PORT`                                                                   | `api`                   | `3100`                                       | listening port of the stand-in API                                |
| `HOST`                                                                   | `api`                   | `0.0.0.0`                                    | listening address of the stand-in API                             |
| `NODE_ENV`                                                               | `api`                   | `production`                                 |                                                                   |
| `VITE_COGNITO_ENDPOINT`, `VITE_COGNITO_CLIENT_ID`, `VITE_MEDIA_BASE_URL` | `web` build stage       | set in `Dockerfile.web` from `PUBLIC_ORIGIN` | Vite variables of the build                                       |

No secrets are used: the stand-in accepts any non-empty password.

## Architecture

```mermaid
flowchart LR
  B[Browser] -->|http://localhost:8088| W[web: nginx, port 8080]
  W -->|static files| D[(dist in the image)]
  W -->|/v1, /cognito, /media, /mock-storage| A[api: Node, port 3100]
```

Only `web` is published, on the loopback address. `api` is reachable only inside the compose network.

## Minimum resources

- Run: 0.5 CPU and 128 MB for `api`, 0.5 CPU and 64 MB for `web` (the limits in `docker-compose.yml`). Measured use at
  rest: about 16 MB for `api` and 12 MB for `web`, CPU near 0 %.
- Build: the build stage of `web` succeeds in a container limited to 512 MB and fails at 384 MB. The CPU need of a
  build was not measured.

## Metrics

Measured on one machine (Docker 29.9.2, `linux/arm64`, a warm base-image cache), one run each.

| Metric                                                           | Before  | After   |
| ---------------------------------------------------------------- | ------- | ------- |
| Image `api`                                                      | 165 MB  | 122 MB  |
| Image `web`                                                      | 50.6 MB | 50.6 MB |
| Build `api`, no cache                                            | 3.7 s   | 3.9 s   |
| Build `web`, no cache                                            | 32.0 s  | 19.8 s  |
| Rebuild `web` after a change in `src/`                           | 10.6 s  | 8.6 s   |
| Rebuild `api` after a change in `server.mjs`                     | 1.0 s   | 1.1 s   |
| Cold start of `api` to the first response                        | 459 ms  | 418 ms  |
| Cold start of `web` to the first 200                             | 574 ms  | 333 ms  |
| `docker compose up -d`, images built, to both containers healthy | n/a     | 3.3 s   |

The sizes of `web` and the build time of `api` did not change: nginx-unprivileged has the same size as the nginx image
it replaces, and the stand-in has no dependencies to install.

## Check it

```bash
npm run mock:up                                    # builds and starts both containers
docker compose ps                                  # both (healthy)
curl -i http://localhost:8088/v1/items             # 200, served by api through nginx
curl -I http://127.0.0.1:8088/shop                 # 301 to http://localhost:8088/shop
docker compose exec web id                         # uid=101(nginx)
docker compose exec api id                         # uid=10001(app)
docker stats --no-stream                           # memory against the limits
docker images | grep growpath-frontend             # sizes
```

## Not done

- The images are not published to a registry, and no workflow builds them; the production site does not use them.
- No `HEALTHCHECK` instruction in the Dockerfiles: the checks are in `docker-compose.yml`.
- Images are built for the architecture of the host only (no multi-architecture build).
- No image scan and no Dockerfile linter in CI.
