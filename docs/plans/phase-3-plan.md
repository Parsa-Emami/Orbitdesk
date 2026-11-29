# Implementation Plan: Orbitdesk Phase 3 (90-Day Milestone — Open-Source `v1.0.0`, Production Adapters, OpenTelemetry, Self-Hosting, AWS Blueprint & Operational Drills)

Source specs: [`docs/ROADMAP.md`](../ROADMAP.md), [`docs/PRD.md`](../PRD.md), [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), [`docs/DEPLOYMENT.md`](../DEPLOYMENT.md), [`docs/OBSERVABILITY.md`](../OBSERVABILITY.md), [`docs/ENVIRONMENT.md`](../ENVIRONMENT.md), [`docs/SECURITY.md`](../SECURITY.md), [`docs/TESTING.md`](../TESTING.md), [`docs/adr/0003-server-sessions-and-same-origin-proxy.md`](../adr/0003-server-sessions-and-same-origin-proxy.md), [`docs/adr/0006-ecs-fargate-staging-over-eks.md`](../adr/0006-ecs-fargate-staging-over-eks.md), [`GLOSSARY.md`](../../GLOSSARY.md)

## Overview

Phase 3 (Days 61–90) completes Orbitdesk's journey to its first public open-source release (`v1.0.0` under the MIT license). It upgrades the Phase 2 dev/test stubs into production-ready S3-compatible object storage (`@aws-sdk/client-s3` with optional `S3_ENDPOINT` for MinIO/R2) and outbound email (`ses` + `smtp`) adapters, adds opt-in OpenTelemetry tracing, metrics, and correlated `pino` logging verified locally via `grafana/otel-lgtm`, packages the monorepo into immutable multi-stage Docker images with a self-hosted `docker-compose.prod.yml` stack, delivers a parameterized modular AWS ECS Fargate Terraform blueprint (`us-east-1` default, zero hardcoded account/domain values), wires CI infrastructure validation and `ghcr.io` release publishing, executes reproducible database restore, image rollback, and `k6` SLO drills, and adds standard open-source community health files.

## Architecture Decisions

- **Open-Source Blueprint + Self-Host First (Zero Hardcoded Secrets/Accounts):** Keep AWS ECS Fargate Terraform modules (`infra/terraform/`) fully parameterized (`backend.hcl.example`, `terraform.tfvars.example`, default `aws_region = "us-east-1"`) while providing a first-class self-hosted production stack (`infra/docker/docker-compose.prod.yml`) that preserves same-origin `/api/*` routing via Next.js `INTERNAL_API_ORIGIN` ([ADR-0003](../adr/0003-server-sessions-and-same-origin-proxy.md)).
- **S3-Compatible Storage & Multi-Transport Email:** Implement `S3ObjectStorageAdapter` supporting native AWS S3 (IAM task roles) and S3-compatible endpoints (`S3_ENDPOINT` + `S3_FORCE_PATH_STYLE` for MinIO / Cloudflare R2), plus `ses` and `smtp` implementations behind the existing `EmailAdapter` interface.
- **Opt-In OpenTelemetry (`grafana/otel-lgtm` Local Profile):** Keep OpenTelemetry tracing and metrics gracefully **no-op** when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset so local dev, unit tests, and CI run cleanly without collector noise; activate full OTLP/HTTP export, `traceId`/`spanId` `pino` correlation, and custom invariant metrics automatically when configured.
- **Local Verification Profiles in Compose:** Keep default `docker compose up -d` fast (PostgreSQL 16 + Redis 7) and expose optional `--profile otel` (`grafana/otel-lgtm`), `--profile storage` (MinIO), and `--profile mail` (Mailpit) profiles for zero-AWS local verification.
- **Reproducible Operational Evidence:** Pair local runnable drill scripts (`pg_dump` snapshot/restore integrity verification + immutable SHA-tag container rollback) with documented AWS RDS PITR and ECS rollback runbooks (`docs/RUNBOOKS.md`).
- **Open-Source Community & Release Hygiene:** Ship under the **MIT** license with `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, root `SECURITY.md` (GitHub Private Vulnerability Reporting), GitHub Issue/PR templates, and `ghcr.io` publishing on `v*` tags (`v1.0.0`). Keep `infra/kubernetes/README.md` as an explicit deferred placeholder per [ADR-0006](../adr/0006-ecs-fargate-staging-over-eks.md).

## Dependency Graph

```text
[Wave 1: Tasks 1-4 — Env Schema, S3/SES/SMTP Adapters & Local Compose Profiles]
        │
        ├──> [Wave 2: Tasks 5-7 — Opt-In OTel SDK, Correlated Logs, Metrics & Web Tracing]
        │           │
        │           └──> [Wave 3: Tasks 8-9 — Multi-Stage Dockerfiles & docker-compose.prod.yml]
        │                       │
        │                       ├──> [Wave 5: Tasks 14-16 — CI/GHCR, Restore/Rollback Drills & SLO Evidence]
        │                       │
        ├──> [Wave 4: Tasks 10-13 — Modular AWS ECS Fargate Terraform Blueprint]
        │                       │
        │                       └──> (feeds Task 14 CI terraform validate)
        │
        └──> [Wave 6: Tasks 17-19 — Open-Source Community Files, GitHub Templates & v1.0.0 Release]
```

## Task List Summary

### Wave 1: Production Config, S3/SES/SMTP Adapters & Local Profiles
- [x] **Task 1:** Expand Zod Environment Schema (`apps/api/src/config/env.ts`) for S3, SES, SMTP & Opt-In OTel
- [x] **Task 2:** Implement S3-Compatible `ObjectStorageAdapter` (`S3ObjectStorageAdapter`) with Presigned Upload & Download
- [x] **Task 3:** Implement AWS SES & Generic SMTP `EmailAdapter` Implementations and Wire in Worker
- [x] **Task 4:** Add Optional Local Docker Compose Verification Profiles (`otel`, `storage`, `mail`)
- [x] **Checkpoint 1:** Production Adapters, Config Validation & Optional Local Compose Profiles

### Wave 2: OpenTelemetry Instrumentation, Correlated Logs & Invariant Metrics
- [x] **Task 5:** Build Opt-In OpenTelemetry SDK Bootstrap & `traceId`/`spanId` Correlated `pino` Logger (`apps/api`)
- [x] **Task 6:** Instrument Custom Invariant Metrics (`cross_workspace_denials`, `outbox_pending_age`, `notification_retry`)
- [x] **Task 7:** Add Opt-In OpenTelemetry Instrumentation to `apps/web` (`instrumentation.ts`)
- [x] **Checkpoint 2:** End-to-End OpenTelemetry Traces, Correlated Logs & Custom Metrics

### Wave 3: Multi-Stage Containerization & Self-Hosted Production Compose
- [ ] **Task 8:** Author Multi-Stage Production Dockerfiles (`api.Dockerfile`, `web.Dockerfile`) and `.dockerignore`
- [ ] **Task 9:** Author Self-Hosted Production Stack (`infra/docker/docker-compose.prod.yml`)
- [ ] **Checkpoint 3:** Immutable Container Builds & Fresh Self-Hosted Stack Verification

### Wave 4: Modular AWS ECS Fargate Terraform Blueprint
- [ ] **Task 10:** Build Terraform Network & Data Modules (`network`, `rds`, `redis`)
- [ ] **Task 11:** Build Terraform Storage, Messaging & Registry Modules (`storage`, `ses`, `ecr`)
- [ ] **Task 12:** Build Terraform Compute & Ingress Module (`ecs-alb`) for `web`, `api`, `worker` & `migrate`
- [ ] **Task 13:** Assemble `envs/staging` Composition with Parameterized S3 Backend & Example Files
- [ ] **Checkpoint 4:** Terraform Formatting & Validation (`terraform fmt` / `terraform validate`)

### Wave 5: CI/CD Release Pipeline, Operational Drills & SLO Evidence
- [ ] **Task 14:** Add CI `docker build` / `terraform validate` Jobs and `ghcr.io` Release Workflow
- [ ] **Task 15:** Author Reproducible Database Backup/Restore Drill Script & Operational Runbook (`docs/RUNBOOKS.md`)
- [ ] **Task 16:** Execute Immutable Image Rollback Drill, `k6` SLO Baseline & Record Release Evidence
- [ ] **Checkpoint 5:** CI Pipelines, Operational Drills & SLO Verification Evidence

### Wave 6: Open-Source `v1.0.0` Community Packaging & Final Release Prep
- [ ] **Task 17:** Add Open-Source Root Community Files (`LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, root `SECURITY.md`)
- [ ] **Task 18:** Add GitHub Issue & Pull Request Templates (`.github/`)
- [ ] **Task 19:** Finalize `v1.0.0` Release Metadata, Docs Sync (`README.md`, `CHANGELOG.md`, `ROADMAP.md`, `AGENTS.md`) & Full Verification Gate
- [ ] **Final Checkpoint:** Milestone 3 (`v1.0.0` Open-Source Release) Complete

---

## Detailed Task Breakdown

## Task 1: Expand Zod Environment Schema (`apps/api/src/config/env.ts`) for S3, SES, SMTP & Opt-In OTel

**Description:** Extend `apiEnvSchema` in `apps/api/src/config/env.ts` to validate all Milestone 3 configuration variables documented in `docs/ENVIRONMENT.md`: `EMAIL_TRANSPORT` (`stub` | `ses` | `smtp`, default `stub`), `SES_FROM_EMAIL`, `SMTP_HOST`, `SMTP_PORT` (default `587`), `SMTP_SECURE` (default `false`), `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`, `S3_BUCKET_NAME`, `S3_REGION` (default `us-east-1`), `S3_ENDPOINT` (optional URL), `S3_FORCE_PATH_STYLE` (default `false`), `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, and optional `OTEL_EXPORTER_OTLP_ENDPOINT` (treating empty string as `undefined` for graceful no-op). Add `superRefine` cross-field guards so invalid driver/transport combinations fail fast at startup.

**Acceptance criteria:**
- [x] `STORAGE_DRIVER=s3` fails fast if `S3_BUCKET_NAME` is missing; `STORAGE_DRIVER=stub` passes without any `S3_*` variables.
- [x] `EMAIL_TRANSPORT=ses` requires `SES_FROM_EMAIL`; `EMAIL_TRANSPORT=smtp` requires `SMTP_HOST` and `SMTP_FROM`; `EMAIL_TRANSPORT=stub` passes with minimal local defaults.
- [x] Blank or unset `OTEL_EXPORTER_OTLP_ENDPOINT` parses cleanly to `undefined`; invalid URL strings fail fast with a clear Zod error.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/config/env.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Verify `parseEnv` accepts `.env.example` defaults with zero errors.

**Dependencies:** None

**Files likely touched:**
- `apps/api/src/config/env.ts`
- `apps/api/src/config/env.test.ts`

**Estimated scope:** Small: 2 files

---

## Task 2: Implement S3-Compatible `ObjectStorageAdapter` (`S3ObjectStorageAdapter`) with Presigned Upload & Download

**Description:** Install `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` in `apps/api`. Implement `S3ObjectStorageAdapter` inside `apps/api/src/modules/work-items/storage-adapter.ts` supporting both native AWS S3 (default credential chain / ECS IAM task roles) and custom S3-compatible endpoints (`S3_ENDPOINT`, `S3_FORCE_PATH_STYLE`, optional static keys for MinIO/R2). `createUploadTarget` generates a short-lived presigned `PUT` URL bound to `ContentType` and `ContentLength` (`<= 10 MB`); `getObject` streams bytes (returning `null` on `NoSuchKey`/`404`), and `putObject`/`deleteObject` execute validated S3 commands. Wire `S3ObjectStorageAdapter` in `apps/api/src/server.ts` when `env.STORAGE_DRIVER === 's3'`.

**Acceptance criteria:**
- [x] `S3ObjectStorageAdapter.createUploadTarget()` validates `storageKey` (path-traversal safe) and returns a presigned `PUT` URL honoring `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE` when configured.
- [x] `getObject()` returns a `Buffer` for existing objects and `null` for `NoSuchKey` / `404` without leaking raw AWS SDK errors.
- [x] `server.ts` constructs `S3ObjectStorageAdapter` when `STORAGE_DRIVER=s3` and keeps `PUT /api/storage/stub/:storageKey` unmounted in S3 mode.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/work-items/storage-adapter.test.ts apps/api/src/modules/work-items/attachments.integration.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Inspect presigned URL generated for a mock `S3_ENDPOINT=http://localhost:9000` + `S3_FORCE_PATH_STYLE=true` configuration, and verify live MinIO (`cgr.dev/chainguard/minio:latest`) presigned PUT/GET, CORS preflight, and STS/ECS credential-chain (`AWS_CONTAINER_CREDENTIALS_FULL_URI`) behavior (live AWS S3 cloud verification deferred until AWS staging deployment).

**Dependencies:** Task 1

**Files likely touched:**
- `apps/api/package.json`
- `apps/api/src/modules/work-items/storage-adapter.ts`
- `apps/api/src/modules/work-items/storage-adapter.test.ts`
- `apps/api/src/server.ts`

**Estimated scope:** Medium: 4 files

---

## Task 3: Implement AWS SES & Generic SMTP `EmailAdapter` Implementations and Wire in Worker

**Description:** Install `@aws-sdk/client-ses` and `nodemailer` (plus `@types/nodemailer`) in `apps/api`. Extend `apps/api/src/modules/notifications/email-adapter.ts` with `createSesEmailAdapter` (sending via `SendEmailCommand` with `SES_FROM_EMAIL` and `S3_REGION`), `createSmtpEmailAdapter` (using `nodemailer.createTransport` with `SMTP_*` settings), and a factory `createEmailAdapterFromEnv(env, logger)` selecting `stub` | `ses` | `smtp`. Wire the factory into `apps/api/src/worker.ts` (preserving `overrides.emailAdapter` for deterministic tests).

**Acceptance criteria:**
- [x] `createSesEmailAdapter` sends `Source`, `Destination.ToAddresses`, `Message.Subject`, and `Text`/`Html` bodies and returns the SES `MessageId`.
- [x] `createSmtpEmailAdapter` dispatches via `nodemailer` with configured host/port/secure/auth/from and never logs `SMTP_PASS`.
- [x] `startWorkerRuntime()` selects the adapter from validated env when no override is supplied and preserves existing stub behavior in tests.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/notifications/email-adapter.test.ts apps/api/src/modules/notifications/outbox-worker.integration.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Confirm `REDACT_PATHS` in `apps/api/src/lib/logger.ts` covers SMTP/S3 secret keys if passed in error metadata, and verify live SMTP delivery against `axllent/mailpit:latest` (live AWS SES cloud verification deferred until AWS staging deployment).

**Dependencies:** Task 1

**Files likely touched:**
- `apps/api/package.json`
- `apps/api/src/modules/notifications/email-adapter.ts`
- `apps/api/src/modules/notifications/email-adapter.test.ts`
- `apps/api/src/worker.ts`

**Estimated scope:** Medium: 4 files

---

## Task 4: Add Optional Local Docker Compose Verification Profiles (`otel`, `storage`, `mail`)

**Description:** Extend `infra/docker/docker-compose.yml` while keeping default `docker compose up -d` strictly PostgreSQL 16 + Redis 7. Add three optional profiles:
1. `otel`: `grafana/otel-lgtm` exposing OTLP/HTTP (`127.0.0.1:4318`) and Grafana UI (`127.0.0.1:3001`, avoiding clash with Next.js on `3000`).
2. `storage`: `${MINIO_IMAGE:-cgr.dev/chainguard/minio:latest}` (`127.0.0.1:9000` S3 API, `127.0.0.1:9001` Console — overrideable for environments where Docker Hub `minio/minio` mirrors return `502`) + one-shot `minio-init` creating `orbitdesk-local-attachments`.
3. `mail`: `axllent/mailpit` (`127.0.0.1:1025` SMTP, `127.0.0.1:8025` Web UI).
Update `infra/docker/README.md` with profile commands and matching `.env` overrides.

**Acceptance criteria:**
- [x] `docker compose -f infra/docker/docker-compose.yml config` validates cleanly with zero syntax or port-conflict errors.
- [x] Running `docker compose -f infra/docker/docker-compose.yml up -d` starts **only** `postgres` and `redis` (default profile untouched).
- [x] Running with `--profile otel --profile storage --profile mail` starts `otel-lgtm`, `minio` (+ bucket init), and `mailpit` bound strictly to `127.0.0.1`.

**Verification:**
- [x] Config check: `docker compose -f infra/docker/docker-compose.yml --profile otel --profile storage --profile mail config --quiet`
- [x] Lint succeeds: `npm run lint`
- [x] Manual check: Verify `infra/docker/README.md` documents local test commands for MinIO (`STORAGE_DRIVER=s3`) and Mailpit (`EMAIL_TRANSPORT=smtp`).

**Dependencies:** None

**Files likely touched:**
- `infra/docker/docker-compose.yml`
- `infra/docker/README.md`

**Estimated scope:** Small: 2 files

---

## Checkpoint 1: After Tasks 1–4
- [x] `npm test -- apps/api/src/config/env.test.ts apps/api/src/modules/work-items/storage-adapter.test.ts apps/api/src/modules/notifications/email-adapter.test.ts` pass
- [x] `docker compose -f infra/docker/docker-compose.yml --profile otel --profile storage --profile mail config --quiet` succeeds
- [x] `npm run lint && npm run typecheck && npm run build` pass

---

## Task 5: Build Opt-In OpenTelemetry SDK Bootstrap & `traceId`/`spanId` Correlated `pino` Logger (`apps/api`)

**Description:** Install `@opentelemetry/api`, `@opentelemetry/sdk-node`, `@opentelemetry/exporter-trace-otlp-http`, `@opentelemetry/exporter-metrics-otlp-http`, `@opentelemetry/auto-instrumentations-node` (or targeted HTTP/Express/pg/ioredis instrumentations), and `@opentelemetry/resources` in `apps/api`. Create `apps/api/src/lib/telemetry.ts` exporting `initTelemetry({ serviceName, otlpEndpoint, logger })`: returns an immediate no-op handle when `otlpEndpoint` is `undefined`, and starts OTLP/HTTP trace + metric exporters with graceful `shutdown()` when configured. Update `apps/api/src/lib/logger.ts` with a `pino` mixin injecting `traceId` and `spanId` from `trace.getActiveSpan()`, and wire `initTelemetry` + shutdown into `apps/api/src/server.ts` and `apps/api/src/worker.ts` (fixing `worker.ts` service naming so explicit `OTEL_SERVICE_NAME=orbitdesk-worker` is not double-suffixed).

**Acceptance criteria:**
- [x] When `OTEL_EXPORTER_OTLP_ENDPOINT` is unset, `initTelemetry()` performs no network I/O and returns a clean no-op `shutdown()`.
- [x] When an active OpenTelemetry span exists, `createLogger()` emits `traceId` and `spanId` fields on every JSON log line while preserving `REDACT_PATHS`.
- [x] Both `server.ts` and `worker.ts` call `telemetry.shutdown()` during `SIGINT`/`SIGTERM` graceful shutdown.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/lib/telemetry.test.ts apps/api/src/app.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Start `--profile otel` and verify traces + correlated `traceId` logs appear in `apps/api` output and Grafana (`http://localhost:3001`).

**Dependencies:** Task 1, Task 4

**Files likely touched:**
- `apps/api/package.json`
- `apps/api/src/lib/telemetry.ts`
- `apps/api/src/lib/telemetry.test.ts`
- `apps/api/src/lib/logger.ts`
- `apps/api/src/server.ts`
- `apps/api/src/worker.ts`

**Estimated scope:** Medium: 5-6 files

---

## Task 6: Instrument Custom Invariant Metrics (`cross_workspace_denials`, `outbox_pending_age`, `notification_retry`)

**Description:** Create `apps/api/src/lib/metrics.ts` using `@opentelemetry/api` `metrics.getMeter('orbitdesk')` to define and export the three observability invariants from `docs/OBSERVABILITY.md`:
1. `orbitdesk_cross_workspace_denials_total` (Counter, incremented in `apps/api/src/middleware/workspace-guard.ts` whenever cross-workspace access is denied with `403`).
2. `orbitdesk_outbox_pending_age_seconds` (Histogram/Gauge recording outbox relay lag `delivered_at - created_at` and oldest pending outbox event age during worker poll ticks).
3. `orbitdesk_notification_retry_total` (Counter, incremented in `apps/api/src/modules/notifications/notification-worker.ts` on job retry attempts).
Ensure all metric helpers remain completely safe no-ops when the OTel SDK is disabled.

**Acceptance criteria:**
- [x] Cross-workspace `403` denials increment `orbitdesk_cross_workspace_denials_total` without adding high-cardinality `userId` labels.
- [x] Worker polls and job deliveries record `orbitdesk_outbox_pending_age_seconds` and `orbitdesk_notification_retry_total` inside traced BullMQ spans.
- [x] Unit tests assert metric recording via an in-memory `MeterProvider` / mock meter and verify zero errors when OTel is no-op.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/lib/metrics.test.ts apps/api/src/modules/notifications/outbox-worker.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Confirm metric names match `docs/OBSERVABILITY.md` character-for-character.

**Dependencies:** Task 5

**Files likely touched:**
- `apps/api/src/lib/metrics.ts`
- `apps/api/src/lib/metrics.test.ts`
- `apps/api/src/middleware/workspace-guard.ts`
- `apps/api/src/modules/notifications/notification-worker.ts`

**Estimated scope:** Medium: 4 files

---

## Task 7: Add Opt-In OpenTelemetry Instrumentation to `apps/web` (`instrumentation.ts`)

**Description:** Add OpenTelemetry Node instrumentation for Next.js (`apps/web`): enable `experimental: { instrumentationHook: true }` in `apps/web/next.config.mjs` (Next 14.2), install `@opentelemetry/sdk-node` + `@opentelemetry/exporter-trace-otlp-http` + `@opentelemetry/instrumentation-http` in `apps/web`, and create `apps/web/src/instrumentation.ts` that registers `orbitdesk-web` tracing strictly when `process.env.NEXT_RUNTIME === 'nodejs'` and `process.env.OTEL_EXPORTER_OTLP_ENDPOINT` is non-empty (no-op otherwise).

**Acceptance criteria:**
- [x] When `OTEL_EXPORTER_OTLP_ENDPOINT` is unset, `register()` in `apps/web/src/instrumentation.ts` returns immediately without initializing exporters.
- [x] When `OTEL_EXPORTER_OTLP_ENDPOINT` is set on the Node.js runtime, `register()` configures OTLP/HTTP trace export with `service.name = OTEL_SERVICE_NAME || 'orbitdesk-web'`.
- [x] `npm run build --workspace=@orbitdesk/web` and existing web unit tests pass cleanly with `instrumentationHook: true`.

**Verification:**
- [x] Tests pass: `npm test -- apps/web/src/instrumentation.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Verify `/w/[workspaceSlug]/work-items` → `/api/*` rewrite propagates trace context to `apps/api` when `--profile otel` is running.

**Dependencies:** Task 5

**Files likely touched:**
- `apps/web/package.json`
- `apps/web/next.config.mjs`
- `apps/web/src/instrumentation.ts`
- `apps/web/src/instrumentation.test.ts`

**Estimated scope:** Medium: 4 files

---

## Checkpoint 2: After Tasks 5–7
- [x] `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` pass with `OTEL_EXPORTER_OTLP_ENDPOINT` unset (zero collector warnings)
- [x] With `--profile otel` running, traces across `orbitdesk-web` → `orbitdesk-api` → PostgreSQL/Redis → `orbitdesk-worker` and custom metrics appear in Grafana (`http://localhost:3001`)

---

## Task 8: Author Multi-Stage Production Dockerfiles (`api.Dockerfile`, `web.Dockerfile`) and `.dockerignore`

**Description:** Configure `output: 'standalone'` in `apps/web/next.config.mjs` for minimal Next.js runtime images. Author root `.dockerignore` (excluding `node_modules`, `.git`, `.env`, `tmp`, `graphify-out`, `playwright-report`, `test-results`) and two non-root `node:24-alpine` multi-stage Dockerfiles under `infra/docker/`:
- `infra/docker/api.Dockerfile`: installs workspace production deps + `tsx`, copies `apps/api`, `packages/contracts`, `packages/config`, and `db/migrations/`, exposes port `4000`, includes a `HEALTHCHECK` against `/api/health/live`, and defaults to `server.ts` while supporting command overrides for `worker.ts` and `db/migrate.ts`.
- `infra/docker/web.Dockerfile`: builds `@orbitdesk/web` standalone output (`NEXT_PUBLIC_APP_URL` / `NEXT_PUBLIC_APP_ENV` build args), copies `.next/standalone` + `.next/static`, runs as non-root `node` user on port `3000`, and includes a `HEALTHCHECK`.

**Acceptance criteria:**
- [ ] `docker build -f infra/docker/api.Dockerfile -t orbitdesk-api:local .` and `docker build -f infra/docker/web.Dockerfile -t orbitdesk-web:local .` succeed cleanly from a clean repo context.
- [ ] Both images run as non-root (`USER node`), contain zero `.env` or secret files, and include `db/migrations/*.sql` inside `orbitdesk-api`.
- [ ] `orbitdesk-api:local` executes `server`, `worker`, and `db:migrate` entrypoints cleanly via container command override.

**Verification:**
- [ ] Docker build check: `docker build -f infra/docker/api.Dockerfile -t orbitdesk-api:local .` and `docker build -f infra/docker/web.Dockerfile -t orbitdesk-web:local .`
- [ ] Build succeeds: `npm run build && npm run typecheck`
- [ ] Manual check: Inspect image non-root user via `docker run --rm --entrypoint id orbitdesk-api:local`.

**Dependencies:** Task 2, Task 3, Task 5, Task 7

**Files likely touched:**
- `.dockerignore`
- `apps/web/next.config.mjs`
- `apps/api/package.json`
- `infra/docker/api.Dockerfile`
- `infra/docker/web.Dockerfile`

**Estimated scope:** Medium: 5 files

---

## Task 9: Author Self-Hosted Production Stack (`infra/docker/docker-compose.prod.yml`)

**Description:** Create `infra/docker/docker-compose.prod.yml` orchestrating the complete self-hostable Orbitdesk stack: `postgres` (16-alpine with persistent volume & healthcheck), `redis` (7-alpine with persistent volume & healthcheck), one-shot `migrate` service (`orbitdesk-api:${ORBITDESK_IMAGE_TAG:-local}` running `db:migrate`), `api` (`depends_on: migrate` `service_completed_successfully`), `worker`, and `web` (`INTERNAL_API_ORIGIN=http://api:4000` preserving ADR-0003 same-origin `/api/*` proxy behind port `3000`), plus optional `otel` (`grafana/otel-lgtm`) and `storage` (MinIO) profiles. Update `infra/docker/README.md` with self-hosting instructions and TLS reverse proxy notes (Caddy/Nginx/Traefik).

**Acceptance criteria:**
- [ ] `docker compose -f infra/docker/docker-compose.prod.yml config --quiet` validates cleanly with configurable `ORBITDESK_IMAGE_TAG` for immutable SHA deploys/rollbacks.
- [ ] Starting the stack from empty volumes runs `migrate` to completion, boots `api`, `worker`, and `web`, and returns `200 OK` on `http://localhost:3000/api/health/ready`.
- [ ] `SESSION_COOKIE_SECRET` and `POSTGRES_PASSWORD` fail fast via Compose required variable syntax (`${VAR:?...}`) rather than silently using insecure defaults in production.

**Verification:**
- [ ] Config check: `docker compose -f infra/docker/docker-compose.prod.yml config --quiet`
- [ ] Lint succeeds: `npm run lint`
- [ ] Manual check: Boot `docker-compose.prod.yml` locally and verify `GET http://localhost:3000/api/health/ready` returns `{ data: { status: "ok", postgres: "up", redis: "up" } }`.

**Dependencies:** Task 8

**Files likely touched:**
- `infra/docker/docker-compose.prod.yml`
- `infra/docker/README.md`

**Estimated scope:** Small: 2 files

---

## Checkpoint 3: After Tasks 8–9
- [ ] Both multi-stage Docker images build cleanly and run as non-root
- [ ] Fresh `infra/docker/docker-compose.prod.yml` startup runs migrations, passes `/api/health/ready` via `web` same-origin proxy, and processes a test workflow with `worker` active

---

## Task 10: Build Terraform Network & Data Modules (`network`, `rds`, `redis`)

**Description:** Create the foundational AWS Terraform modules under `infra/terraform/modules/`:
- `modules/network/`: VPC, 2 public subnets (ALB), 2 private subnets (ECS/RDS/Redis), Internet Gateway, NAT Gateway (configurable single NAT for staging cost control), route tables, and least-privilege security groups (`alb`, `ecs`, `rds`, `redis`).
- `modules/rds/`: Amazon RDS PostgreSQL 16 instance in private subnets with storage encryption, automated backup retention (`>= 7` days for PITR), deletion protection variable, and Secrets Manager-friendly outputs.
- `modules/redis/`: Amazon ElastiCache Redis 7 replication group in private subnets with encryption at rest and in transit.

**Acceptance criteria:**
- [ ] Each module defines strict `variables.tf`, `main.tf`, and `outputs.tf` with zero hardcoded CIDR conflicts, account IDs, or passwords.
- [ ] RDS and ElastiCache security groups allow ingress **strictly** from the ECS security group on ports `5432` and `6379` respectively.
- [ ] `terraform fmt -check -recursive infra/terraform/modules` passes cleanly.

**Verification:**
- [ ] Format check: `terraform fmt -check -recursive infra/terraform/modules`
- [ ] Security check: Review security group rules and encryption flags (`storage_encrypted = true`, `at_rest_encryption_enabled = true`, `transit_encryption_enabled = true`).
- [ ] Manual check: Verify module outputs expose all IDs/endpoints needed by `ecs-alb` and `envs/staging`.

**Dependencies:** None (parallelizable after Wave 1 or immediately)

**Files likely touched:**
- `infra/terraform/modules/network/main.tf` (+ `variables.tf`, `outputs.tf`)
- `infra/terraform/modules/rds/main.tf` (+ `variables.tf`, `outputs.tf`)
- `infra/terraform/modules/redis/main.tf` (+ `variables.tf`, `outputs.tf`)

**Estimated scope:** Medium (3 focused modules)

---

## Task 11: Build Terraform Storage, Messaging & Registry Modules (`storage`, `ses`, `ecr`)

**Description:** Create three focused AWS Terraform modules under `infra/terraform/modules/`:
- `modules/storage/`: Private Amazon S3 bucket for attachment blobs with `block_public_acls`/`block_public_policy`/`ignore_public_acls`/`restrict_public_buckets`, versioning, SSE-S3 encryption, and scoped CORS allowing browser `PUT` presigned uploads from `var.allowed_origins`.
- `modules/ses/`: Amazon SES domain/email identity configuration and scoped IAM policy ARN allowing `ses:SendEmail` / `ses:SendRawEmail` from the verified sender.
- `modules/ecr/`: Amazon ECR repositories for `orbitdesk-api` and `orbitdesk-web` with `image_tag_mutability = "IMMUTABLE"`, scan-on-push enabled, and lifecycle retention policy.

**Acceptance criteria:**
- [ ] S3 bucket blocks all public access and enforces encryption + versioning by default.
- [ ] ECR repositories enforce `IMMUTABLE` image tags so commit-SHA rollback targets cannot be overwritten.
- [ ] Modules export bucket ARN/name, SES IAM policy ARN, and ECR repository URLs cleanly.

**Verification:**
- [ ] Format check: `terraform fmt -check -recursive infra/terraform/modules`
- [ ] Manual check: Verify S3 CORS allows only `PUT` from `var.allowed_origins` (no wildcard `*` origin).

**Dependencies:** None

**Files likely touched:**
- `infra/terraform/modules/storage/main.tf` (+ `variables.tf`, `outputs.tf`)
- `infra/terraform/modules/ses/main.tf` (+ `variables.tf`, `outputs.tf`)
- `infra/terraform/modules/ecr/main.tf` (+ `variables.tf`, `outputs.tf`)

**Estimated scope:** Medium (3 focused modules)

---

## Task 12: Build Terraform Compute & Ingress Module (`ecs-alb`) for `web`, `api`, `worker` & `migrate`

**Description:** Create `infra/terraform/modules/ecs-alb/` implementing [ADR-0006](../adr/0006-ecs-fargate-staging-over-eks.md) and [ADR-0003](../adr/0003-server-sessions-and-same-origin-proxy.md):
- Application Load Balancer with HTTPS listener (ACM cert variable; optional HTTP→HTTPS redirect) and path-based listener rules routing `/api/*` → `orbitdesk-api` target group (health check `/api/health/ready`) and `/*` → `orbitdesk-web` target group.
- ECS Cluster with Container Insights, CloudWatch Log Groups, least-privilege IAM Execution Role (ECR + Secrets Manager + logs) and Task Role (S3 bucket + SES send policy).
- Fargate Task Definitions & Services for `orbitdesk-web`, `orbitdesk-api`, and `orbitdesk-worker`, plus a one-off `orbitdesk-migrate` task definition, all pinned to immutable `var.image_tag` and injecting secrets via Secrets Manager (`DATABASE_URL`, `REDIS_URL`, `SESSION_COOKIE_SECRET`).

**Acceptance criteria:**
- [ ] ALB listener rules route `/api/*` strictly to `orbitdesk-api` and default `/*` to `orbitdesk-web` on the same origin.
- [ ] `orbitdesk-api`, `orbitdesk-worker`, `orbitdesk-web`, and `orbitdesk-migrate` all consume `var.image_tag` (zero `:latest` references) and never embed plaintext secrets in task definition `environment` blocks.
- [ ] `OTEL_EXPORTER_OTLP_ENDPOINT` is passed as an optional variable (omitted/empty when deployer runs without a cloud OTLP backend).

**Verification:**
- [ ] Format check: `terraform fmt -check -recursive infra/terraform/modules/ecs-alb`
- [ ] Manual check: Verify `orbitdesk-api` target group health check targets `/api/health/ready` with `200` matcher.

**Dependencies:** Task 10, Task 11

**Files likely touched:**
- `infra/terraform/modules/ecs-alb/main.tf`
- `infra/terraform/modules/ecs-alb/ecs.tf`
- `infra/terraform/modules/ecs-alb/iam.tf`
- `infra/terraform/modules/ecs-alb/variables.tf`
- `infra/terraform/modules/ecs-alb/outputs.tf`

**Estimated scope:** Medium: 5 files

---

## Task 13: Assemble `envs/staging` Composition with Parameterized S3 Backend & Example Files

**Description:** Create `infra/terraform/envs/staging/` composing `network`, `rds`, `redis`, `storage`, `ses`, `ecr`, and `ecs-alb`:
- `versions.tf`: Terraform `>= 1.9`, AWS provider `~> 5.0`, and partial `backend "s3" {}` (initialized via `terraform init -backend-config=backend.hcl`).
- `variables.tf`: Default `aws_region = "us-east-1"`, deployer-supplied `app_domain`, `ses_from_email`, `acm_certificate_arn`, `image_tag`, optional `otel_exporter_otlp_endpoint`, and Secrets Manager ARNs.
- `backend.hcl.example` and `terraform.tfvars.example`: Safe placeholder values (`staging.example.com`, `noreply@example.com`, `sha-0000000`) with zero personal account IDs.
- Update `infra/terraform/README.md` with exact `init`, `plan`, `apply`, and SHA-tag rollback commands.

**Acceptance criteria:**
- [ ] `terraform -chdir=infra/terraform/envs/staging init -backend=false` and `terraform -chdir=infra/terraform/envs/staging validate` exit `0` without AWS credentials.
- [ ] `terraform fmt -check -recursive infra/terraform` exits `0`.
- [ ] Zero hardcoded AWS account IDs, real domains, or secret strings exist anywhere under `infra/terraform/`.

**Verification:**
- [ ] Terraform checks: `terraform fmt -check -recursive infra/terraform && terraform -chdir=infra/terraform/envs/staging init -backend=false && terraform -chdir=infra/terraform/envs/staging validate`
- [ ] Lint check: `npm run lint`
- [ ] Manual check: Review `backend.hcl.example` and `terraform.tfvars.example` for clarity and zero sensitive values.

**Dependencies:** Task 12

**Files likely touched:**
- `infra/terraform/envs/staging/versions.tf`
- `infra/terraform/envs/staging/main.tf`
- `infra/terraform/envs/staging/variables.tf`
- `infra/terraform/envs/staging/outputs.tf`
- `infra/terraform/envs/staging/backend.hcl.example`
- `infra/terraform/envs/staging/terraform.tfvars.example`
- `infra/terraform/README.md`

**Estimated scope:** Medium (config & example files in one env folder)

---

## Checkpoint 4: After Tasks 10–13
- [ ] `terraform fmt -check -recursive infra/terraform` passes
- [ ] `terraform -chdir=infra/terraform/envs/staging init -backend=false && terraform -chdir=infra/terraform/envs/staging validate` passes
- [ ] `infra/kubernetes/README.md` remains intact as the explicit deferred placeholder ([ADR-0006](../adr/0006-ecs-fargate-staging-over-eks.md))

---

## Task 14: Add CI `docker build` / `terraform validate` Jobs and `ghcr.io` Release Workflow

**Description:** Update `.github/workflows/ci.yml` to add two parallel infrastructure validation jobs alongside the existing test/E2E job:
1. `docker`: Builds `infra/docker/api.Dockerfile` and `infra/docker/web.Dockerfile` on every PR and `main` push (using Buildx GHA cache, `push: false`).
2. `terraform`: Runs `hashicorp/setup-terraform`, `terraform fmt -check -recursive infra/terraform`, `terraform init -backend=false`, and `terraform validate` in `infra/terraform/envs/staging`.
Also create `.github/workflows/release.yml` triggered on `v*` git tags (and manual `workflow_dispatch`) to build and push immutable `orbitdesk-api` and `orbitdesk-web` images to `ghcr.io/${{ github.repository_owner }}/...` tagged with both semver (`v1.0.0`) and `sha-<short>` using `GITHUB_TOKEN` with minimal `packages: write` permissions.

**Acceptance criteria:**
- [ ] `.github/workflows/ci.yml` validates Dockerfiles and Terraform on every pull request without requiring AWS credentials.
- [ ] `.github/workflows/release.yml` uses least-privilege `permissions` (`contents: read`, `packages: write`) and tags images immutably by release tag and commit SHA.
- [ ] Both workflow YAML files pass Prettier formatting and schema inspection with zero invalid expressions.

**Verification:**
- [ ] Lint check: `npm run lint`
- [ ] Manual check: Validate workflow YAML structure, pinned action major versions, and non-secret `OTEL_EXPORTER_OTLP_ENDPOINT` removal from CI test env (now opt-in no-op).

**Dependencies:** Task 8, Task 13

**Files likely touched:**
- `.github/workflows/ci.yml`
- `.github/workflows/release.yml`

**Estimated scope:** Small: 2 files

---

## Task 15: Author Reproducible Database Backup/Restore Drill Script & Operational Runbook (`docs/RUNBOOKS.md`)

**Description:** Create an automated, cross-platform database backup/restore drill script (`scripts/drills/db-restore-drill.ts`, wired to `npm run drill:restore` in root `package.json`) that connects to the local PostgreSQL container, takes a custom-format snapshot (`pg_dump -Fc`), creates an isolated temporary database (`orbitdesk_restore_drill_<ts>`), restores the dump via `pg_restore`, runs integrity verification queries comparing row counts and composite FK invariants across `workspaces`, `work_items`, `approvals`, and `audit_entries`, prints measured RTO in milliseconds, and drops the temporary database. Author `docs/RUNBOOKS.md` covering both the local reproducible drills and the AWS RDS PITR + ECS rollback procedures, and link it from `docs/DEPLOYMENT.md`.

**Acceptance criteria:**
- [ ] `npm run drill:restore` completes end-to-end against local Docker Compose PostgreSQL, asserts identical counts on `workspaces`, `work_items`, `approvals`, and `audit_entries`, prints RTO, and leaves no stray drill database behind.
- [ ] Drill script exits non-zero if any row count or integrity check diverges.
- [ ] `docs/RUNBOOKS.md` provides copy-pasteable runbooks for local restore, AWS RDS PITR restore, self-hosted image rollback, and AWS ECS task-definition rollback.

**Verification:**
- [ ] Drill execution: `npm run drill:restore` (against seeded Docker Compose PostgreSQL)
- [ ] Lint & typecheck: `npm run lint && npm run typecheck`
- [ ] Manual check: Verify `docs/DEPLOYMENT.md` links cleanly to `docs/RUNBOOKS.md`.

**Dependencies:** Task 9

**Files likely touched:**
- `scripts/drills/db-restore-drill.ts`
- `docs/RUNBOOKS.md`
- `docs/DEPLOYMENT.md`
- `package.json`

**Estimated scope:** Medium: 4 files

---

## Task 16: Execute Immutable Image Rollback Drill, `k6` SLO Baseline & Record Release Evidence

**Description:** Create a repeatable immutable image-tag rollback verification script (`scripts/drills/image-rollback-drill.ts`, wired to `npm run drill:rollback`) that verifies deploying two immutable tags (`vA` and `vB`) on `infra/docker/docker-compose.prod.yml`, rolling back from `vB` to `vA`, confirming `/api/health/ready` returns `200 OK`, and passing a critical-flow authenticated smoke check. Execute the full operational verification pass (database restore drill, image rollback drill, `k6 run tests/load/baseline.js` SLO check, and local `grafana/otel-lgtm` OTel check) and record exact commit SHA, synthetic fixture version, commands, and observed results in `docs/RELEASE_EVIDENCE.md`.

**Acceptance criteria:**
- [ ] `npm run drill:rollback` proves rollback to a prior immutable image tag restores `/api/health/ready` (`200 OK`) and critical authenticated flow cleanly.
- [ ] `docs/RELEASE_EVIDENCE.md` records concrete, observed outputs (commit SHA, `db:migrate` + seed fixture version, restore drill RTO, rollback drill result, `k6` `p95` latency & error rate, and OTel trace/metric verification).
- [ ] Zero cross-tenant leaks (`403` verified) and zero duplicate notifications observed during verification.

**Verification:**
- [ ] Drills & load: `npm run drill:restore`, `npm run drill:rollback`, `npm run test:load`
- [ ] Lint & typecheck: `npm run lint && npm run typecheck`
- [ ] Manual check: Verify every recorded figure in `docs/RELEASE_EVIDENCE.md` matches actual command output (zero fabricated metrics).

**Dependencies:** Task 6, Task 7, Task 9, Task 15

**Files likely touched:**
- `scripts/drills/image-rollback-drill.ts`
- `docs/RELEASE_EVIDENCE.md`
- `package.json`

**Estimated scope:** Medium: 3 files

---

## Checkpoint 5: After Tasks 14–16
- [ ] CI workflow checks (`docker build`, `terraform validate`) and `release.yml` (`ghcr.io`) are committed and validated
- [ ] `docs/RUNBOOKS.md` and `docs/RELEASE_EVIDENCE.md` contain reproducible, verified evidence for restore, rollback, OTel, and `k6` SLOs

---

## Task 17: Add Open-Source Root Community Files (`LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, root `SECURITY.md`)

**Description:** Add standard open-source repository governance and community files at the repository root:
- `LICENSE`: Full MIT License text.
- `CONTRIBUTING.md`: Contributor onboarding (prerequisites Node 24 + Docker, local quickstart, canonical domain glossary reference, TDD & verification commands `typecheck`/`lint`/`test`/`test:security`/`test:e2e`, commit conventions, and PR expectations).
- `CODE_OF_CONDUCT.md`: Contributor Covenant v2.1.
- `SECURITY.md`: Supported versions (`1.x`) and vulnerability disclosure instructions using **GitHub Private Vulnerability Reporting (Security Advisories)** (no personal email exposed), linking to `docs/SECURITY.md` and `docs/THREAT_MODEL.md`.

**Acceptance criteria:**
- [ ] `LICENSE` contains the standard MIT license header and terms.
- [ ] `CONTRIBUTING.md` commands match `package.json` and `AGENTS.md` 100%.
- [ ] Root `SECURITY.md` routes vulnerability reports to GitHub Private Vulnerability Reporting and links cleanly to `docs/SECURITY.md` and `docs/THREAT_MODEL.md`.

**Verification:**
- [ ] Lint & link check: `npm run lint` and verify all relative links resolve.
- [ ] Manual check: Confirm zero personal emails or private credentials appear in any community file.

**Dependencies:** None (parallelizable with Waves 1–5)

**Files likely touched:**
- `LICENSE`
- `CONTRIBUTING.md`
- `CODE_OF_CONDUCT.md`
- `SECURITY.md`

**Estimated scope:** Medium: 4 files

---

## Task 18: Add GitHub Issue & Pull Request Templates (`.github/`)

**Description:** Add structured GitHub community templates so open-source bug reports, feature requests, and pull requests stay high-signal and aligned with Orbitdesk's invariants:
- `.github/ISSUE_TEMPLATE/bug_report.yml` (YAML issue form: version/commit, environment `local`/`docker-compose`/`aws-ecs`, reproduction steps, expected vs actual, logs/requestId).
- `.github/ISSUE_TEMPLATE/feature_request.yml` (YAML issue form: problem statement, proposed workflow, alignment with `GLOSSARY.md` / non-goals in `docs/PRD.md`).
- `.github/ISSUE_TEMPLATE/config.yml` (links to `SECURITY.md` advisories and docs).
- `.github/pull_request_template.md` (summary, linked issue, verification checklist: `lint`, `typecheck`, `test`, `test:security`, docs updated, zero cross-tenant regressions).

**Acceptance criteria:**
- [ ] Issue forms use valid GitHub YAML form syntax (`name`, `description`, `body`) and route security issues away from public issues to `SECURITY.md`.
- [ ] `pull_request_template.md` mirrors Orbitdesk's Definition of Done (`docs/PRD.md` & `AGENTS.md`).
- [ ] All templates pass Prettier formatting (`npm run lint`).

**Verification:**
- [ ] Lint check: `npm run lint`
- [ ] Manual check: Review each template for clarity and zero broken references.

**Dependencies:** Task 17

**Files likely touched:**
- `.github/ISSUE_TEMPLATE/bug_report.yml`
- `.github/ISSUE_TEMPLATE/feature_request.yml`
- `.github/ISSUE_TEMPLATE/config.yml`
- `.github/pull_request_template.md`

**Estimated scope:** Medium: 4 files

---

## Task 19: Finalize `v1.0.0` Release Metadata, Docs Sync & Full Verification Gate

**Description:** Bump workspace versions from `0.1.0` to `1.0.0` (root and workspace `package.json` manifests, or keep lockfile synced cleanly), update `README.md` to link the newly created `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, root `SECURITY.md`, `docs/RUNBOOKS.md`, and `docs/RELEASE_EVIDENCE.md`, mark Milestone 3 as `Completed` in `docs/ROADMAP.md`, move Phase 3 changes into `## [1.0.0]` in `docs/CHANGELOG.md`, and update `AGENTS.md` `Commands` if `drill:restore`/`drill:rollback` were added (keeping `AGENTS.md <= 200` lines). Run the complete end-to-end verification gate before tagging `v1.0.0`.

**Acceptance criteria:**
- [ ] Root `package.json` version is `1.0.0` and `README.md`, `docs/ROADMAP.md`, `docs/CHANGELOG.md`, and `AGENTS.md` have zero drift or broken links.
- [ ] Full verification suite passes: `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:security`, `npm run build`, `npm run test:e2e`, `docker build` (`api` & `web`), and `terraform validate`.
- [ ] `AGENTS.md` stays `<= 200` lines with no duplicate `docs/AGENTS.md`.

**Verification:**
- [ ] Full gate: `npm run lint && npm run typecheck && npm test && npm run test:security && npm run build && npm run test:e2e`
- [ ] Infra gate: `terraform fmt -check -recursive infra/terraform && terraform -chdir=infra/terraform/envs/staging validate`
- [ ] Manual check: Run a final read-only `/my-docs-audit` pass confirming `Verdict: PASS` before cutting the `v1.0.0` tag.

**Dependencies:** Task 14, Task 16, Task 18

**Files likely touched:**
- `package.json` (and workspace `package.json` version fields)
- `README.md`
- `docs/ROADMAP.md`
- `docs/CHANGELOG.md`
- `AGENTS.md`

**Estimated scope:** Medium: 5 files

---

## Final Checkpoint: Milestone 3 (`v1.0.0` Open-Source Release) Complete (After Tasks 17–19)
- [ ] All Phase 3 tasks (Tasks 1–19) completed and verified
- [ ] Real S3-compatible storage (`S3_ENDPOINT`), SES/SMTP email adapters, opt-in OpenTelemetry (`grafana/otel-lgtm`), multi-stage Dockerfiles, self-hosted `docker-compose.prod.yml`, modular AWS ECS Fargate Terraform blueprint, CI/GHCR workflows, reproducible operational drills, and MIT open-source community files are complete
- [ ] All quality gates (`lint`, `typecheck`, `test`, `test:security`, `test:e2e`, `build`, `docker build`, `terraform validate`, `k6` baseline) pass and `docs/RELEASE_EVIDENCE.md` is recorded
- [ ] Ready for human review and `git tag v1.0.0`

---

## Parallelization Opportunities

When executing with multiple agents or parallel sessions:
- **Immediately at Phase 3 start (no shared files):**
  - **Agent A** executes **Wave 1 (Tasks 1–3: Env schema, S3 & SES/SMTP adapters)**,
  - **Agent B** executes **Task 4 (Local Compose profiles)** + **Wave 4 (Tasks 10–13: AWS Terraform modules)**,
  - **Agent C** executes **Wave 6 partial (Tasks 17–18: Open-source root files & GitHub templates)**.
- **After Wave 1 (Task 1–3) completes:**
  - **Agent A** executes **Wave 2 (Tasks 5–7: OpenTelemetry API, metrics & Web)** sequentially (shared `telemetry.ts` foundation).
- **After Wave 2 (Task 7) completes:**
  - **Agent A** executes **Wave 3 (Tasks 8–9: Dockerfiles & `docker-compose.prod.yml`)**, then **Tasks 15–16 (Drills & Release Evidence)**, while **Agent B** executes **Task 14 (CI & GHCR workflows)** once Tasks 8 and 13 finish.
- **Must stay sequential:** Task 1 → Tasks 2 & 3 → Task 5 → Tasks 6 & 7 → Task 8 → Task 9 → Tasks 15 & 16 → Task 19.

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| OpenTelemetry SDK slowing down tests or logging connection errors when no collector runs | High | Enforce strict opt-in no-op when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset/empty (Task 5 & Task 7) and verify in unit tests + CI. |
| Presigned S3 URLs failing against MinIO/R2 due to virtual-hosted vs path-style DNS | High | Support explicit `S3_ENDPOINT` and `S3_FORCE_PATH_STYLE` in `S3ObjectStorageAdapter` (Task 2) and test locally against `--profile storage` MinIO (Task 4). |
| Monorepo TypeScript workspace resolution breaking inside slim production Docker containers | High | Use Next.js `output: 'standalone'` for `web.Dockerfile` and verify `api.Dockerfile` cleanly resolves `@orbitdesk/contracts` + `db/migrations/*.sql` across `server`, `worker`, and `db:migrate` (Task 8). |
| Leaking sensitive credentials (`SMTP_PASS`, `S3_SECRET_ACCESS_KEY`, `SESSION_COOKIE_SECRET`) in logs or Compose defaults | High | Extend `pino` redaction paths, require mandatory secrets in `docker-compose.prod.yml` via `${VAR:?...}`, and never commit real credentials in Terraform examples (Tasks 3, 9, 13). |
| Terraform modules drifting from AWS provider syntax or failing validation without credentials | Medium | Run `terraform fmt -check -recursive` and `terraform init -backend=false && terraform validate` on every PR in CI (Tasks 13–14). |
| Unreproducible operational drills or fabricated SLO numbers | Medium | Provide runnable `npm run drill:restore` and `npm run drill:rollback` scripts and record only directly observed command outputs in `docs/RELEASE_EVIDENCE.md` (Tasks 15–16). |
