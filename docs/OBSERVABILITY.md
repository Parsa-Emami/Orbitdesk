# Observability

## 1. Logging
- **Format & Library:** Structured JSON logs via `pino` across `apps/api` (`server` and `worker`).
- **Correlation Fields (Every Log Entry):**
  - `timestamp` (ISO 8601 UTC)
  - `level` (`debug` | `info` | `warn` | `error`)
  - `service` (`orbitdesk-api` | `orbitdesk-worker` | `orbitdesk-web`)
  - `requestId` (generated or propagated via `X-Request-Id` header and returned in all API responses and RFC 9457 error payloads)
  - `traceId` & `spanId` (injected automatically from active OpenTelemetry context)
  - `workspaceId` & `actorUserId` (present on all authenticated workspace requests and outbox jobs)
- **What to Log:**
  - HTTP request completion (`method`, `path`, `status`, `durationMs`)
  - Authentication & security events (login success/failure, session revocation, rate-limit `429` triggers, cross-workspace `403` denials, self-approval rejections)
  - Domain state transitions (`Work Item` status changes, `Approval` decisions, `Membership`/`Invitation` changes, outbox job retries/failures)
  - Unhandled exceptions and dependency failures (`5xx`)
- **Never Log:**
  - Passwords, `password_hash`, raw session cookies, raw invitation tokens, secret env vars, or full file attachment contents.

## 2. Metrics, Tracing, Monitoring & Alerts
- **OpenTelemetry Instrumentation:**
  - Standard OpenTelemetry Node SDK exporting traces and metrics over **OTLP/HTTP** (`OTEL_EXPORTER_OTLP_ENDPOINT`).
  - **Opt-In / Graceful No-Op Default:** When `OTEL_EXPORTER_OTLP_ENDPOINT` is unset or empty, the SDK remains cleanly disabled (no-op) so local development, unit tests, and CI run without collector connection errors while `pino` structured JSON logging remains active. When configured, OTLP/HTTP export and automatic `traceId`/`spanId` log correlation activate across `orbitdesk-api`, `orbitdesk-worker`, and `orbitdesk-web`.
  - **Bootstrap & ESM Import Order (`apps/api`):** Both `apps/api/src/server.ts` and `apps/api/src/worker.ts` MUST initialize `initTelemetry()` **before** dynamically importing (`await import(...)`) Express, PostgreSQL (`pg`/`Kysely`), Redis (`ioredis`), or BullMQ so OpenTelemetry auto-instrumentations attach before those modules load. `worker.ts` resolves `OTEL_SERVICE_NAME` via `resolveWorkerServiceName()` so an explicit `orbitdesk-worker` value is not double-suffixed, and both entrypoints call `telemetry.shutdown()` on `SIGINT`/`SIGTERM`.
  - **Next.js Bootstrap (`apps/web`):** `apps/web/next.config.mjs` enables `experimental.instrumentationHook: true`, and `apps/web/src/instrumentation.ts` exports `register()` to initialize OTLP/HTTP tracing (`OTEL_SERVICE_NAME || 'orbitdesk-web'`) strictly when `NEXT_RUNTIME === 'nodejs'` and `OTEL_EXPORTER_OTLP_ENDPOINT` is non-empty (no-op otherwise).
  - **Local Verification:** Optional Docker Compose profile (`--profile otel` in `infra/docker/docker-compose.yml`) running `grafana/otel-lgtm` (all-in-one OTel Collector + Tempo traces + Prometheus metrics + Loki logs + Grafana UI).
  - **Cloud / Self-Hosted Production Verification:** Exports to any deployer-configured OTLP/HTTP backend (e.g., Grafana Cloud, AWS CloudWatch/X-Ray, or self-hosted OTel Collector).
- **Traced Boundaries:**
  - Incoming HTTP requests (`apps/web` → `apps/api`)
  - PostgreSQL queries and transactions executed via `Kysely` / `pg`
  - Redis commands and BullMQ job enqueue/process lifecycles
  - Outbox relay lag (`created_at` → `delivered_at`)
- **Key Metrics & SLO Targets:**
  - **Availability SLO:** `>= 99.5%` successful responses (non-`5xx`) on authenticated API endpoints.
  - **Latency SLO:** `p95 < 250ms` (and `p99 < 500ms`) for core `Work Item` and `Approval` reads/writes under the controlled `k6` load baseline (`tests/load`).
  - **Correctness / Invariant Counters:**
    - `orbitdesk_cross_workspace_denials_total` (monitored for anomalous spikes)
    - `orbitdesk_outbox_pending_age_seconds` & `orbitdesk_notification_retry_total` (with `0` duplicate side effects verified by unique `idempotency_key`)
- **Health Endpoints & Alerts:**
  - `GET /api/health/live`: Process liveness probe (`200 OK`).
  - `GET /api/health/ready`: Checks active `SELECT 1` on PostgreSQL and `PING` on Redis; returns `503` if primary dependencies fail.
  - **Alert Thresholds (Staging / Production):**
    - `5xx` error rate `> 0.5%` over 5 minutes
    - Core API `p95` latency `> 250ms` over 10 minutes
    - Outbox oldest `pending` event age `> 120 seconds` or failed outbox event count `> 0`
