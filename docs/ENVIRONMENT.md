# Environment Configuration

## Public Variables (`apps/web`)
- `NEXT_PUBLIC_APP_URL=` — Public canonical origin of the web application (e.g., `http://localhost:3000` in dev; `[TBD — needs decision]` for staging custom domain).
- `NEXT_PUBLIC_APP_ENV=` — Runtime environment label (`development` | `test` | `staging` | `production`).

## Private Variables (`apps/api` & `apps/web` Server)
- `NODE_ENV=` — Node runtime mode (`development` | `test` | `production`).
- `API_PORT=` — HTTP port for `apps/api` server process (default `4000` locally).
- `WEB_PORT=` — HTTP port for `apps/web` Next.js process (default `3000` locally).
- `INTERNAL_API_ORIGIN=` — Internal origin used by `apps/web` `/api/*` rewrite proxy to reach `apps/api` (`http://localhost:4000` locally; ALB/internal service DNS in AWS staging).
- `ALLOWED_ORIGINS=` — Exact allowed `Origin` URL(s) enforced by Express CSRF/Origin verification (`http://localhost:3000` locally).
- `DATABASE_URL=` — PostgreSQL connection string (`postgresql://orbitdesk:orbitdesk@localhost:5432/orbitdesk`).
- `REDIS_URL=` — Redis connection string (`redis://localhost:6379`).
- `SESSION_COOKIE_NAME=` — Name of the opaque session cookie (default `orbitdesk_session`; `__Host-orbitdesk_session` over HTTPS in staging/prod).
- `SESSION_COOKIE_SECRET=` — 32+ byte secret used for cookie signing/HMAC alongside SHA-256 token hashing.
- `SESSION_TTL_HOURS=` — Session expiration window in hours (default `168` / 7 days).
- `EMAIL_TRANSPORT=` — Outbound notification email adapter (`stub` in dev/test; `ses` in AWS staging/production).
- `SES_FROM_EMAIL=` — Verified sender address for Amazon SES (`[TBD — needs decision]` for staging domain).
- `STORAGE_DRIVER=` — Attachment storage contract mode (`stub` in dev/test; `s3` in AWS staging/production).
- `LOCAL_STORAGE_DIR=` — Local filesystem directory used when `STORAGE_DRIVER=stub` (default `./tmp/uploads`).
- `ENABLE_API_DOCS=` — Mounts Scalar interactive OpenAPI UI at `GET /api/docs` (`true` in dev/test; `false` by default in production).
- `S3_BUCKET_NAME=` — S3 bucket for attachment binaries (`[TBD — needs decision]` for staging bucket name).
- `S3_REGION=` — AWS region for S3 and SES (e.g., `us-east-1` or `[TBD — needs decision]`).
- `OTEL_SERVICE_NAME=` — OpenTelemetry service identifier (`orbitdesk-api`, `orbitdesk-worker`, `orbitdesk-web`).
- `OTEL_EXPORTER_OTLP_ENDPOINT=` — OTLP/HTTP collector endpoint (`http://localhost:4318` with local Docker OTel profile; `[TBD — needs decision]` for staging OTLP collector/backend).
- `LOG_LEVEL=` — Structured JSON logger level (`debug` | `info` | `warn` | `error`, default `info`).

## Configuration Rules
- Validate all environment variables at process startup using a strict Zod schema in `packages/config` / `apps/api`; fail fast on missing or invalid variables.
- Never commit `.env` files or real secrets to Git (maintain a committed `.env.example` with safe local defaults).
- Never expose private variables (`DATABASE_URL`, `REDIS_URL`, `SESSION_COOKIE_SECRET`, AWS credentials) to client-side code or `NEXT_PUBLIC_*` variables.
- Keep local (`infra/docker`), CI (`test`), staging (`infra/terraform/envs/staging`), and production configurations strictly isolated.
- Document every newly introduced variable in this file and in `.env.example`.
