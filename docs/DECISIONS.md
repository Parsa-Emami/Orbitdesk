# Architecture Decisions (ADR)

Individual ADR files live under [`docs/adr/`](adr/) and are consolidated below for quick reference.

---

## Decision 001 — Modular Monolith with a PostgreSQL System of Record
- **Date:** 2026-11-20
- **Status:** Accepted ([`docs/adr/0001-foundation.md`](adr/0001-foundation.md))
- **Context:** Orbitdesk is a multi-tenant workspace for team requests, tasks, and approvals. The system needs reproducible evidence that workspace membership, work-item state, approval transitions, and audit history remain strictly consistent.
- **Decision:** Place the Next.js frontend (`apps/web`) and modular Express API (`apps/api`) in separate applications of one monorepo, keep all domain transactions inside the Express API backed by PostgreSQL, and use Redis for explicit coordination, versioned caching, rate limiting, and job delivery.
- **Alternatives Considered:**
  - Early microservices split (separate identity, work-items, search, and notification services)
  - Next.js Server Actions directly mutating the database without a dedicated API boundary
- **Rationale:** Keeping membership, work-item state, approvals, and audit history in a single PostgreSQL transaction avoids distributed transaction anomalies while keeping role policies enforced at a single API boundary.
- **Consequences:**
  - **Positive:** Atomic ACID transactions across domain modules and simple local/CI reproduction.
  - **Tradeoff:** Extracting search or notification services later requires measurable operational justification and an explicit consistency contract.

---

## Decision 002 — Use Kysely and Raw SQL Migrations for PostgreSQL
- **Date:** 2026-11-22
- **Status:** Accepted ([`docs/adr/0002-kysely-and-sql-migrations.md`](adr/0002-kysely-and-sql-migrations.md))
- **Context:** PostgreSQL owns all core transactional state, composite tenant constraints, partial unique indexes, and `tsvector` search columns.
- **Decision:** Author schema migrations as plain SQL files in `db/migrations/` and use `Kysely` over `pg` as the typed query builder in `apps/api`.
- **Alternatives Considered:**
  - Prisma ORM
  - TypeORM / Sequelize
- **Rationale:** Plain SQL migrations keep `db/migrations/` framework-independent and support advanced PostgreSQL constraints (composite foreign keys, partial unique indexes, generated `tsvector` columns), while Kysely provides strict compile-time TypeScript safety without hidden ORM query behavior.
- **Consequences:**
  - **Positive:** Full control over SQL queries, locks, and index usage during load testing.
  - **Tradeoff:** Requires maintaining explicit SQL migration files and synced Kysely database interfaces.

---

## Decision 003 — Server-Side Opaque Sessions Behind a Same-Origin API Proxy
- **Date:** 2026-11-22
- **Status:** Accepted ([`docs/adr/0003-server-sessions-and-same-origin-proxy.md`](adr/0003-server-sessions-and-same-origin-proxy.md))
- **Context:** Security invariants require immediate revocation when a session ends or a user's workspace role changes, while `apps/web` and `apps/api` run as separate processes.
- **Decision:** Use server-side opaque sessions stored in PostgreSQL (with optional Redis cache) delivered via `HttpOnly`, `SameSite=Lax` cookies, and route browser API calls through a same-origin `/api/*` proxy (Next.js rewrites in dev; ALB path routing in AWS staging) with CSRF Origin checks on mutating methods.
- **Alternatives Considered:**
  - Stateless JWTs in headers or cookies with cross-origin CORS
- **Rationale:** Server-side sessions paired with live `Membership` lookups allow instant revocation on logout or role downgrade, and same-origin `/api/*` routing keeps cookies strictly first-party without third-party cookie or CORS preflight friction.
- **Consequences:**
  - **Positive:** Immediate permission revocation and strong browser cookie security.
  - **Tradeoff:** Ingress in every environment must preserve path-based routing for `/api/*`.

---

## Decision 004 — Transactional Outbox and BullMQ for Idempotent Notifications
- **Date:** 2026-11-22
- **Status:** Accepted ([`docs/adr/0004-transactional-outbox-for-notifications.md`](adr/0004-transactional-outbox-for-notifications.md))
- **Context:** Architecture invariants state that *"Notification retries preserve a single observable effect."* Enqueuing Redis jobs directly outside the PostgreSQL transaction risks lost notifications on process crash or phantom notifications on transaction rollback.
- **Decision:** Persist `outbox_events` with a deterministic `idempotency_key` inside the same PostgreSQL transaction as the domain mutation, and use a BullMQ worker on Redis (`apps/api` worker entrypoint) to relay and deliver notifications idempotently.
- **Alternatives Considered:**
  - Direct `queue.add()` call after PostgreSQL commit
  - PostgreSQL-only cron polling without Redis
- **Rationale:** Eliminates dual-write inconsistency between PostgreSQL and Redis and guarantees at-least-once delivery with strict database-enforced deduplication on `idempotency_key`.
- **Consequences:**
  - **Positive:** Zero lost or duplicate notifications even under worker crashes and retries.
  - **Tradeoff:** Requires running the `worker` entrypoint alongside the HTTP `server` entrypoint.

---

## Decision 005 — Explicit Workspace Scoping and Composite Foreign Keys Over PostgreSQL RLS
- **Date:** 2026-11-22
- **Status:** Accepted ([`docs/adr/0005-explicit-workspace-scoping-and-composite-fks.md`](adr/0005-explicit-workspace-scoping-and-composite-fks.md))
- **Context:** Orbitdesk must enforce strict tenant isolation (`Cross-workspace denial`) across all queries and relational references under pooled database connections.
- **Decision:** Require an explicit `workspace_id` column on every tenant-owned table, enforce composite foreign keys `(workspace_id, entity_id)` in PostgreSQL, and require `workspaceId` in all Kysely repository helpers rather than relying on PostgreSQL Row-Level Security (`SET LOCAL`) session variables.
- **Alternatives Considered:**
  - PostgreSQL Row-Level Security (RLS) with transaction-local GUC variables
- **Rationale:** Composite foreign keys make cross-workspace relational links impossible at the database constraint level, while explicit `workspace_id` predicates remain transparent to connection pools and query planners.
- **Consequences:**
  - **Positive:** Connection-pool safe, index-friendly, and structurally immune to cross-tenant foreign-key references.
  - **Tradeoff:** Every tenant table and repository method must carry `workspace_id` explicitly.

---

## Decision 006 — Deploy AWS Staging on ECS Fargate Instead of EKS
- **Date:** 2026-11-22
- **Status:** Accepted ([`docs/adr/0006-ecs-fargate-staging-over-eks.md`](adr/0006-ecs-fargate-staging-over-eks.md))
- **Context:** The 90-day milestone requires staging Orbitdesk on AWS with Terraform, OpenTelemetry, SLO verification, database backups, and rollback evidence. Both `infra/terraform/` and `infra/kubernetes/` exist in the repository scaffold.
- **Decision:** Deploy staging on AWS ECS Fargate behind an Application Load Balancer (`web`, `api`, and `worker` services) with RDS PostgreSQL, ElastiCache Redis, S3, and SES via modular Terraform in `infra/terraform/`, keeping `infra/kubernetes/` deferred beyond the 90-day roadmap.
- **Alternatives Considered:**
  - Amazon EKS (`infra/kubernetes/`)
- **Rationale:** ECS Fargate + ALB satisfies same-origin `/api/*` routing, container immutability, and staging rollback requirements with lower cost and operational complexity than an EKS control plane.
- **Consequences:**
  - **Positive:** Faster, simpler Terraform provisioning and lower AWS staging cost.
  - **Tradeoff:** `infra/kubernetes/` remains an optional placeholder for future post-90-day expansion.

---

## Decision 007 — Transactional Approver and Assignee Cleanup on Membership Downgrade/Removal
- **Date:** 2026-11-26
- **Status:** Accepted
- **Context:** When a workspace member is downgraded from `Owner`/`Admin` to `Member` or removed from a workspace, leaving them assigned as `approver_id` on `pending` approvals or as `assignee_id` on `work_items` would leave dangling or unauthorized assignments.
- **Decision:** In the same PostgreSQL transaction as a role downgrade (`Owner`/`Admin` → `Member`) or member removal (`membership.service.ts`), unassign `approver_id = null` on all `pending` approvals in that workspace, and on member removal also clear `assignee_id = null` on `work_items` in that workspace.
- **Rationale:** Atomic cleanup inside the membership mutation transaction guarantees no stale approver or assignee references remain for removed or demoted members.
- **Consequences:**
  - **Positive:** Consistent governance state without background cleanup lag.
  - **Tradeoff:** `membership.service.ts` invokes transactional cleanup hooks provided by `approvals.service.ts`.
