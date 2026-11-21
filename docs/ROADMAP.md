# Orbitdesk Roadmap

**Schedule** — Full-stack track · 30/60/90 days.

| Stage | Implementation | Acceptance evidence |
|---|---|---|
| **30 days (`NOW`)** | Bootstrap monorepo, strict TypeScript, Compose and CI. Add sessions, membership and core work-item lifecycle. | A workspace member completes one authenticated core journey, with cross-workspace denial and keyboard checks. |
| **60 days (`NEXT`)** | Add comments, approvals, notifications, jobs, search, OpenAPI, Playwright and threat modeling. | Approval and membership rules pass integration and browser tests. Job retries and search scoping are demonstrable. |
| **90 days (`LATER`)** | Stage on AWS with Terraform, add OpenTelemetry, SLO, backups and rollback evidence. | A fresh deployment, restore drill and case-study walkthrough reproduce the critical flow and its operational evidence. |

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

## LATER — Milestone 3 (Days 61–90: AWS Staging, OpenTelemetry, SLOs & Operational Evidence)
- Build modular Terraform in `infra/terraform/` (`modules/` + `envs/staging/`) with S3 remote state and locking for AWS ECS Fargate (`web`, `api`, `worker`), ALB path-based routing (`/api/*`), RDS PostgreSQL, ElastiCache Redis, S3, and SES.
- Instrument `apps/api` (`server` & `worker`) and `apps/web` with OpenTelemetry SDK (OTLP/HTTP exporter) and correlated structured JSON logs (`requestId`, `traceId`, `workspaceId`).
- Verify staging SLO targets (`Availability >= 99.5%`, `p95 < 250ms`, `0` cross-tenant leaks or duplicate notifications).
- Execute and record RDS snapshot / PITR restore drill to a temporary instance and immutable container image-tag rollback drill.

## DEFERRED / NOT PLANNED
- Kubernetes (`infra/kubernetes/` / Amazon EKS) manifests and deployment (deferred beyond the 90-day cloud baseline per [ADR-0006](adr/0006-ecs-fargate-staging-over-eks.md)).
- Multi-step sequential or N-of-M quorum approval chains.
- External search clusters (Elasticsearch / OpenSearch / Meilisearch).
- Public uninvited self-join into existing workspaces.
- Hard deletion of `Work Item`s or `Audit Entry` records.

---

## Release Evidence
Record the exact commit, reproduction commands, synthetic fixture version and observed results. Link the architecture decision ([DECISIONS.md](DECISIONS.md)) and known limitations when publishing a release.
