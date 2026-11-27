# Orbitdesk Roadmap

**Schedule** — Full-stack track · 30/60/90 days.

| Stage | Status | Implementation | Acceptance evidence |
|---|---|---|---|
| **30 days (`NOW`)** | Completed | Bootstrap monorepo, strict TypeScript, Compose and CI. Add sessions, membership and core work-item lifecycle. | A workspace member completes one authenticated core journey, with cross-workspace denial and keyboard checks. |
| **60 days (`NEXT`)** | Completed | Add comments, approvals, notifications, jobs, search, OpenAPI, Playwright, threat model, security suite and k6 baseline. | Approval and membership rules pass integration, security and browser tests. Job retries and search scoping are demonstrable. |
| **90 days (`LATER` — `v1.0.0`)** | In Progress | Add S3/SES/SMTP adapters, OpenTelemetry (`grafana/otel-lgtm`), self-hosted Docker Compose, AWS ECS Fargate Terraform blueprint, CI/GHCR release pipeline, operational drills and open-source packaging. | Fresh self-hosted deployment, `terraform validate`, OTel + SLO verification, reproducible restore/rollback drills and open-source community files pass. |

---

## NOW — Milestone 1 (Days 1–30: Foundation, Identity & Core Work Items)
- Bootstrap `npm workspaces` monorepo (`apps/api`, `apps/web`, `packages/config`, `packages/contracts`, `packages/ui`).
- Configure strict TypeScript, ESLint, Prettier, Vitest, and GitHub Actions CI.
- Set up local `infra/docker/docker-compose.yml` for PostgreSQL 16 and Redis 7.
- Implement initial SQL migrations (`db/migrations/`) and synthetic seeds (`db/seeds/`) for `users`, `sessions`, `workspaces`, `memberships`, `invitations`, `work_items`, and `audit_entries` with composite foreign keys.
- Implement `identity` module (`register`, `login`, `logout`, server-side sessions, workspace creation, membership role policies, 7-day invitations, Last-Owner Guard).
- Implement core `work-items` lifecycle (`Request` & `Task` creation, queue listing, status transitions `open` / `in_progress` / `completed` / `cancelled`, optimistic concurrency `version`, immutable `Audit Entry` recording).
- Build accessible Next.js workspace views (`/w/[workspaceSlug]/work-items`) with Tailwind CSS + Radix UI primitives (`packages/ui`) and same-origin `/api/*` proxy.
- Deliver Playwright E2E and API integration tests proving the authenticated core journey, keyboard navigation, and cross-workspace denial (`403`).

## NEXT — Milestone 2 (Days 31–60: Atomic Approvals, Outbox Notifications, Search & Security)
- Implement single-stage atomic `Approval` lifecycle (`submit-approval` → `in_review` + `Pending`; `approval/decide` → `Approved` / `ChangesRequested` / `Rejected`) with self-approval prohibition and automatic `Approver` unassignment on member removal/downgrade.
- Add `Comment`s and `Attachment Metadata` (with S3 presigned upload contract and local dev/test stub).
- Implement workspace-scoped PostgreSQL Full-Text Search (`tsvector` + GIN index) on `work_items`.
- Implement `outbox_events`, `notifications`, and the `apps/api` BullMQ `worker` entrypoint with unique `idempotency_key` deduplication and pluggable email adapter.
- Generate OpenAPI 3.1 specification from `packages/contracts` Zod schemas (`GET /api/openapi.json`).
- Author STRIDE threat model (`docs/THREAT_MODEL.md`), complete negative security test suite (`tests/security/`), expand Playwright E2E coverage (`tests/e2e/`), and establish `k6` load baseline (`tests/load/`).

## LATER — Milestone 3 (Days 61–90: Open-Source `v1.0.0`, Self-Hosting, AWS Blueprint, OpenTelemetry & Operational Drills)
- Implement production object storage and email adapters in `apps/api`: real S3-compatible storage (`@aws-sdk/client-s3` with optional `S3_ENDPOINT` for MinIO/R2) and outbound email (`ses` via `@aws-sdk/client-ses` + generic `smtp`), wired through strict Zod env validation.
- Instrument `apps/api` (`server` & `worker`) and `apps/web` with OpenTelemetry SDK (OTLP/HTTP exporter, graceful no-op when `OTEL_EXPORTER_OTLP_ENDPOINT` is unset), correlated `pino` JSON logs (`requestId`, `traceId`, `spanId`, `workspaceId`), and custom invariant metrics.
- Expand `infra/docker/docker-compose.yml` with optional local verification profiles (`otel` using `grafana/otel-lgtm`, `storage` using MinIO, and `mail` using Mailpit), author multi-stage Dockerfiles (`web`, `api`), and add self-hosted `infra/docker/docker-compose.prod.yml` using Next.js same-origin `/api/*` routing.
- Build modular AWS ECS Fargate Terraform blueprint in `infra/terraform/` (`modules/` + `envs/staging/`) with parameterized S3 remote state (`backend.hcl.example`, `terraform.tfvars.example`, default `us-east-1`) for ECS Fargate (`web`, `api`, `worker`), ALB path routing (`/api/*`), RDS PostgreSQL, ElastiCache Redis, S3, and SES.
- Add GitHub Actions CI checks for `docker build` and `terraform fmt -check` / `terraform validate`, plus immutable container image publishing to `ghcr.io` on `v*` release tags.
- Deliver reproducible local database backup/restore (`pg_dump`) and immutable SHA-tag image rollback drill scripts/evidence (plus AWS RDS PITR runbook) and verify SLO targets (`Availability >= 99.5%`, `p95 < 250ms`, `0` cross-tenant leaks or duplicate notifications).
- Complete open-source release packaging for `v1.0.0`: MIT `LICENSE`, `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md`, root `SECURITY.md` (GitHub Private Vulnerability Reporting), GitHub Issue/PR templates, and refreshed public `README.md`.

## DEFERRED / NOT PLANNED
- Kubernetes (`infra/kubernetes/` / Amazon EKS) manifests and deployment (deferred beyond the 90-day cloud baseline per [ADR-0006](adr/0006-ecs-fargate-staging-over-eks.md)).
- Multi-step sequential or N-of-M quorum approval chains.
- External search clusters (Elasticsearch / OpenSearch / Meilisearch).
- Public uninvited self-join into existing workspaces.
- Hard deletion of `Work Item`s or `Audit Entry` records.

---

## Release Evidence
Record the exact commit, reproduction commands, synthetic fixture version and observed results. Link the architecture decision ([DECISIONS.md](DECISIONS.md)) and known limitations when publishing a release.
