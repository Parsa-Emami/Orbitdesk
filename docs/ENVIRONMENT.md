# Environment Configuration

## Public Variables (`apps/web`)
- `NEXT_PUBLIC_APP_URL=` — Public canonical origin of the web application (e.g., `http://localhost:3000` in dev; deployer-configured HTTPS origin such as `https://staging.example.com` in staging/self-hosted production).
- `NEXT_PUBLIC_APP_ENV=` — Runtime environment label (`development` | `test` | `staging` | `production`).

## Private Variables (`apps/api` & `apps/web` Server)
- `NODE_ENV=` — Node runtime mode (`development` | `test` | `production`).
- `API_PORT=` — HTTP port for `apps/api` server process (default `4000` locally).
- `WEB_PORT=` — HTTP port for `apps/web` Next.js process (default `3000` locally).
- `TRUST_PROXY_HOPS=` — Non-negative integer number of trusted reverse-proxy hops for Express `trust proxy` / rate-limit IP resolution (default `0`).
- `APP_URL=` — Optional canonical public base URL used by `apps/api` for generated links (falls back to the first `ALLOWED_ORIGINS` entry or `http://localhost:3000`).
- `INTERNAL_API_ORIGIN=` — Internal origin used by `apps/web` `/api/*` rewrite proxy to reach `apps/api` (`http://localhost:4000` locally; `http://api:4000` in self-hosted Docker Compose; ALB/internal service DNS in AWS ECS).
- Set `STORAGE_DRIVER` and the non-secret S3 bucket, region, and endpoint settings on the web service as well as the API. The web service uses these runtime settings to allow the configured upload origin in its Content Security Policy.
- `ALLOWED_ORIGINS=` — Comma-separated exact allowed `Origin` URL(s) enforced by Express CSRF/Origin verification (`http://localhost:3000` locally).
- `DATABASE_URL=` — PostgreSQL connection string (`postgresql://orbitdesk:orbitdesk@localhost:5432/orbitdesk`).
- `REDIS_URL=` — Redis connection string (`redis://localhost:6379`).
- `SESSION_COOKIE_NAME=` — Name of the opaque session cookie (default `orbitdesk_session`; `__Host-orbitdesk_session` over HTTPS in staging/prod).
- `SESSION_COOKIE_SECRET=` — 32+ byte secret used for cookie signing/HMAC alongside SHA-256 token hashing.
- `SESSION_TTL_HOURS=` — Session expiration window in hours (default `168` / 7 days).
- `EMAIL_TRANSPORT=` — Outbound notification email adapter (`stub` by default; `ses` for AWS SES; `smtp` for self-hosted/generic SMTP servers such as Mailpit locally). The worker selects the transport from validated environment settings at startup. SES uses the default AWS credential chain (including ECS task roles), independent of S3-compatible static keys and endpoint settings.
- `SES_FROM_EMAIL=` — Verified sender address when `EMAIL_TRANSPORT=ses` (e.g., `noreply@example.com`, configured per deployment).
- `SMTP_HOST=` — SMTP server hostname when `EMAIL_TRANSPORT=smtp` (e.g., `localhost` for local Mailpit profile).
- `SMTP_PORT=` — SMTP server port when `EMAIL_TRANSPORT=smtp` (default `587`; `1025` for local Mailpit).
- `SMTP_SECURE=` — Use implicit TLS (`true` | `false`, default `false`).
- `SMTP_USER=` — Optional SMTP authentication username.
- `SMTP_PASS=` — Optional SMTP authentication password.
- `SMTP_FROM=` — Sender address when `EMAIL_TRANSPORT=smtp` (e.g., `noreply@example.com`).
- `STORAGE_DRIVER=` — Attachment storage contract mode (`stub` in dev/test; `s3` for AWS S3 or S3-compatible object storage such as MinIO / Cloudflare R2).
- `LOCAL_STORAGE_DIR=` — Local filesystem directory used when `STORAGE_DRIVER=stub` (default `./tmp/uploads`).
- `ENABLE_API_DOCS=` — Mounts Scalar interactive OpenAPI UI at `GET /api/docs` (`true` in dev/test; `false` by default in production).
- `S3_BUCKET_NAME=` — S3 bucket name for attachment binaries when `STORAGE_DRIVER=s3` (deployer-configured, e.g., `orbitdesk-local-attachments` with local MinIO profile).
- `S3_REGION=` — AWS region for S3 and SES (default `us-east-1`, overridable per deployment).
- `S3_ENDPOINT=` — Optional custom S3-compatible endpoint URL (e.g., `http://localhost:9000` for MinIO or Cloudflare R2; omit for native AWS S3).
- `S3_FORCE_PATH_STYLE=` — Use path-style S3 URLs (`true` for MinIO/LocalStack, `false` default for AWS S3).
- `S3_ACCESS_KEY_ID=` — Optional static access key for S3-compatible endpoints (omit on AWS ECS Fargate where IAM task roles provide credentials).
- `S3_SECRET_ACCESS_KEY=` — Optional static secret key for S3-compatible endpoints (omit on AWS ECS Fargate where IAM task roles provide credentials).
- In S3 mode, configure both static credential fields or omit both to use the AWS default credential chain. `S3_ENDPOINT` must be reachable from both the API and uploading browsers because it appears in presigned URLs. The S3 adapter is selected by `STORAGE_DRIVER=s3`; the local stub upload route is available only in `stub` mode.
- `OTEL_SERVICE_NAME=` — OpenTelemetry service identifier (`orbitdesk-api`, `orbitdesk-worker`, `orbitdesk-web`).
- `OTEL_EXPORTER_OTLP_ENDPOINT=` — Optional OTLP/HTTP collector endpoint (e.g., `http://localhost:4318` when running the local `grafana/otel-lgtm` Docker Compose `otel` profile, or a deployer-configured cloud OTLP backend). When unset or empty, OpenTelemetry tracing/metrics export is gracefully disabled (no-op) so local dev, unit tests, and CI run cleanly without a collector.
- `LOG_LEVEL=` — Structured JSON logger level (`debug` | `info` | `warn` | `error`, default `info`).
- `ROLLBACK_DRILL_PORT=` — Local port used by `npm run drill:rollback` (`scripts/drills/image-rollback-drill.ts`, default `13000`).

## Configuration Rules
- `STORAGE_DRIVER=s3` requires `S3_BUCKET_NAME`; `EMAIL_TRANSPORT=ses` requires `SES_FROM_EMAIL`; `EMAIL_TRANSPORT=smtp` requires both `SMTP_HOST` and `SMTP_FROM`. Optional blank strings normalize to unset; configured sender addresses and endpoint URLs must be valid. SMTP ports must be integers from `1` through `65535`.
- Validate all environment variables at process startup using a strict Zod schema in `apps/api/src/config/env.ts`; fail fast on missing or invalid variables.
- Never commit `.env` files or real secrets to Git (maintain a committed `.env.example` with safe local defaults).
- Never expose private variables (`DATABASE_URL`, `REDIS_URL`, `SESSION_COOKIE_SECRET`, AWS credentials) to client-side code or `NEXT_PUBLIC_*` variables.
- Keep local (`infra/docker`), CI (`test`), staging (`infra/terraform/envs/staging`), and production configurations strictly isolated.
- Document every newly introduced variable in this file and in `.env.example`.
