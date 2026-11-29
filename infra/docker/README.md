# infra/docker

Local Compose services (`postgres:16-alpine` and `redis:7-alpine`) and optional verification profiles (`otel`, `storage`, `mail`), plus the self-hosted production stack (`docker-compose.prod.yml`).

```bash
# Default local dev (PostgreSQL 16 + Redis 7 only)
docker compose -f infra/docker/docker-compose.yml up -d --wait
docker compose -f infra/docker/docker-compose.yml down
```

## Optional Local Dev Profiles

Start all optional profiles alongside the default dev stack:

```bash
docker compose -f infra/docker/docker-compose.yml --profile otel --profile storage --profile mail up -d
```

- **`otel` (`grafana/otel-lgtm`):** OTLP/HTTP on `127.0.0.1:4318`, Grafana UI on `127.0.0.1:3001`.
- **`storage` (MinIO + `minio-init`):** S3 API on `127.0.0.1:9000`, Console on `127.0.0.1:9001`, auto-creates bucket `orbitdesk-local-attachments`.
  - `.env` overrides for local S3 testing:
    ```env
    STORAGE_DRIVER=s3
    S3_ENDPOINT=http://127.0.0.1:9000
    S3_BUCKET_NAME=orbitdesk-local-attachments
    S3_ACCESS_KEY_ID=minioadmin
    S3_SECRET_ACCESS_KEY=minioadmin
    S3_FORCE_PATH_STYLE=true
    ```
- **`mail` (`axllent/mailpit`):** SMTP on `127.0.0.1:1025`, Web UI on `127.0.0.1:8025`.
  - `.env` overrides for local SMTP testing:
    ```env
    EMAIL_TRANSPORT=smtp
    SMTP_HOST=127.0.0.1
    SMTP_PORT=1025
    SMTP_FROM=noreply@example.com
    ```

## Self-Hosted Production (`docker-compose.prod.yml`)

`infra/docker/docker-compose.prod.yml` orchestrates `postgres`, `redis`, one-shot `migrate`, `api`, `worker`, and `web` (plus optional `otel` and `storage` profiles).

1. **Build or pull immutable images** (tag with a Git SHA or release tag via `ORBITDESK_IMAGE_TAG`):
   ```bash
   docker build -f infra/docker/api.Dockerfile -t orbitdesk-api:local .
   docker build -f infra/docker/web.Dockerfile -t orbitdesk-web:local .
   ```
2. **Set required production secrets** (Compose fails fast if `POSTGRES_PASSWORD` or `SESSION_COOKIE_SECRET` is unset):
   ```bash
   export POSTGRES_PASSWORD="<strong-db-password>"
   export SESSION_COOKIE_SECRET="<32+-byte-random-secret>"
   export ALLOWED_ORIGINS="https://orbitdesk.example.com"
   export NEXT_PUBLIC_APP_URL="https://orbitdesk.example.com"
   export SESSION_COOKIE_NAME="__Host-orbitdesk_session"
   ```
3. **Start the stack and verify readiness:**
   ```bash
   docker compose -f infra/docker/docker-compose.prod.yml up -d --wait
   curl -fsS http://127.0.0.1:3000/api/health/ready
   ```

### TLS Reverse Proxy (Caddy / Nginx / Traefik)

`web` listens on port `3000` (`WEB_PORT`) and proxies `/api/*` same-origin to `INTERNAL_API_ORIGIN=http://api:4000` (ADR-0003). Place a TLS-terminating reverse proxy in front of `127.0.0.1:3000`:

- **Caddy:**
  ```caddyfile
  orbitdesk.example.com {
      reverse_proxy 127.0.0.1:3000
  }
  ```
- **Nginx:** Proxy `/` (including `/api/*`) to `http://127.0.0.1:3000` with `Host`, `X-Forwarded-For`, and `X-Forwarded-Proto $scheme` headers preserved.
- **Traefik:** Route `Host(\`orbitdesk.example.com\`)` with TLS (`letsencrypt`) to the `web` service on port `3000`.
