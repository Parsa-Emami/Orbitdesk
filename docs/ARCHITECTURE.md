# Architecture

## 1. System Overview & Pattern
- **Overview:** Orbitdesk is a multi-tenant workspace platform where authenticated users manage requests, tasks, comments, and atomic approvals within strict workspace boundaries.
- **Pattern:** Modular Monolith in a single monorepo (`apps/web` + `apps/api` + `packages/*`) with PostgreSQL as the single system of record and Redis for bounded coordination, caching, rate limiting, and background job delivery.
- **Rationale:** Keeping workspace membership, work-item state, approval decisions, audit history, and transactional outbox entries inside one PostgreSQL transaction guarantees atomic invariants without distributed transaction complexity (see [ADR-0001](adr/0001-foundation.md) and [DECISIONS.md](DECISIONS.md)).

## 2. Technology Stack
- **Frontend / UI:** Next.js (App Router) + React, strict TypeScript, Tailwind CSS, Radix UI primitives (`packages/ui`)
- **Backend / Runtime:** Node.js (`v24.x`) + Express, strict TypeScript (`apps/api` with `server` HTTP entrypoint and `worker` BullMQ entrypoint)
- **Database / Storage:** PostgreSQL (via `Kysely` + `pg` and raw SQL migrations in `db/migrations/`), Redis (session cache, auth rate limiting, BullMQ job queues), S3-compatible object storage for attachment blobs (presigned URL contract; local stub in dev/test)
- **Contracts & Validation:** Zod schemas in `packages/contracts` (runtime validation, shared TypeScript types, and OpenAPI 3.1 generation)
- **Testing, Infra & Observability:** Vitest, Supertest, Playwright (`tests/e2e`), k6 (`tests/load`), Docker Compose (`infra/docker`), AWS ECS Fargate + ALB + RDS + ElastiCache + Terraform (`infra/terraform`), OpenTelemetry SDK (OTLP exporter + structured JSON logs)

## 3. System Components & Data Flow
- **Components & Responsibilities:**
  - `apps/web`: Next.js frontend serving accessible workspace views under `/w/[workspaceSlug]/*` and proxying `/api/*` requests same-origin to `apps/api`.
  - `apps/api` (`server`): Express HTTP server enforcing session authentication, CSRF/Origin checks, workspace membership & role policies, and executing transactional domain mutations across `identity`, `work-items`, and `notifications` modules.
  - `apps/api` (`worker`): Background process polling/relaying PostgreSQL transactional outbox rows into BullMQ on Redis and executing idempotent notification deliveries.
  - `packages/contracts`: Shared Zod request/response schemas, RFC 9457 Problem Details schemas, and OpenAPI 3.1 generator.
  - `packages/ui`: Shared accessible React + Radix UI + Tailwind components.
  - `packages/config`: Shared strict `tsconfig`, ESLint, and Prettier configurations.
- **Data Flow (Step-by-step for an Atomic Approval Decision):**
  1. Browser sends `POST /api/workspaces/:workspaceId/work-items/:workItemId/approval/decide` with `HttpOnly` session cookie and payload `{ decision, rationale, version }`.
  2. Next.js proxies `/api/*` same-origin to Express (`apps/api`).
  3. Express middleware validates CSRF/Origin, loads active `Session`, verifies the user's current `Membership` and `Role` in `:workspaceId`, and validates body against `packages/contracts` Zod schema.
  4. `work-items` service opens a single PostgreSQL transaction via Kysely:
     - Locks and verifies `Work Item` (`workspace_id`, `id`, `version`, `status = 'in_review'`) and ensures `requester_id != actor_user_id` (no self-approval).
     - Verifies actor is an authorized `Approver` (`Owner`, `Admin`, or the designated `approver_id`).
     - Updates `Approval` status from `pending` to `approved` | `changes_requested` | `rejected`.
     - Updates `Work Item` status (`completed` | `open` | `rejected`) and increments `version`.
     - Inserts an immutable `Audit Entry` and a transactional outbox record with a deterministic `idempotency_key`.
  5. Transaction commits and API returns `200 OK` with updated resource.
  6. Background worker relays the outbox entry to BullMQ/Redis and delivers the `Notification` idempotently.

## 4. Project Structure
```text
.
├── AGENTS.md
├── CODE_OF_CONDUCT.md
├── CONTRIBUTING.md
├── GLOSSARY.md
├── LICENSE
├── README.md
├── SECURITY.md
├── apps/
│   ├── api/
│   │   └── src/
│   │       └── modules/
│   │           ├── identity/        # Session lifecycle, membership and workspace role policies
│   │           ├── notifications/   # Background notifications, outbox relay, audit links and idempotency
│   │           └── work-items/      # Requests, tasks, comments, attachments, search and approvals
│   └── web/
│       └── src/
│           └── features/
│               ├── work-items/      # Accessible work queues, detail, comments and approval UI
│               └── workspace/       # Workspace header, switcher, members and notifications UI
├── packages/
│   ├── config/                      # Shared TypeScript and lint configuration
│   ├── contracts/                   # Zod schemas, RFC 9457 errors, OpenAPI 3.1 schemas & shared types
│   └── ui/                          # Accessible reusable Radix + Tailwind components
├── db/
│   ├── migrations/                  # Plain SQL workspace-scoped PostgreSQL tables, constraints & migrations
│   └── seeds/                       # Synthetic teams, memberships and sample work items
├── infra/
│   ├── docker/                      # Local Compose (Postgres, Redis, optional otel/storage/mail), prod Compose & Dockerfiles
│   ├── terraform/                   # Modular AWS blueprint (ECS Fargate, ALB, RDS, ElastiCache, S3, SES)
│   └── kubernetes/                  # Optional later manifests (deferred beyond 90-day roadmap per ADR-0006)
├── scripts/
│   └── drills/                      # Reproducible DB restore (`drill:restore`) & image rollback (`drill:rollback`) scripts
├── tests/
│   ├── e2e/                         # Playwright core work journeys, keyboard paths and decision states
│   ├── load/                        # k6 controlled API and database load baseline
│   └── security/                    # Negative tests for workspace isolation, role changes & session revocation
└── docs/                            # Production documentation suite and ADRs (docs/adr/)
```

### Directory Responsibilities Index

| Directory | Responsibility |
|---|---|
| [`apps/web/src/features/work-items/`](../apps/web/src/features/work-items/README.md) | Accessible work queues, detail, comments and approval UI. |
| `apps/web/src/features/workspace/` | Workspace header, notifications dialog, and workspace-scoped UI helpers. |
| [`apps/api/src/modules/identity/`](../apps/api/src/modules/identity/README.md) | Session lifecycle, membership and workspace role policies. |
| [`apps/api/src/modules/work-items/`](../apps/api/src/modules/work-items/README.md) | Requests, tasks, comments, deadlines and approvals. |
| [`apps/api/src/modules/notifications/`](../apps/api/src/modules/notifications/README.md) | Background notifications, audit links and idempotency. |
| [`packages/contracts/`](../packages/contracts/README.md) | OpenAPI schemas and shared runtime-validated types. |
| [`packages/config/`](../packages/config/README.md) | Shared TypeScript and lint configuration. |
| [`packages/ui/`](../packages/ui/README.md) | Accessible reusable components and visual primitives. |
| [`db/migrations/`](../db/migrations/README.md) | Workspace-scoped PostgreSQL tables, constraints and migrations. |
| [`db/seeds/`](../db/seeds/README.md) | Synthetic teams and sample work items. |
| [`infra/docker/`](../infra/docker/README.md) | Local Compose services and image build context. |
| [`infra/terraform/`](../infra/terraform/README.md) | AWS infrastructure, state plan and staged rollback. |
| [`infra/kubernetes/`](../infra/kubernetes/README.md) | Optional later manifests after cloud baseline. |
| [`tests/e2e/`](../tests/e2e/README.md) | Core work journeys, keyboard paths and decision states. |
| [`tests/load/`](../tests/load/README.md) | Controlled API and database load baseline. |
| [`tests/security/`](../tests/security/README.md) | Workspace isolation, role changes and session verification. |

## 5. Dependency Rules
- `apps/web` must **never** import from `apps/api` or connect directly to PostgreSQL or Redis; all runtime communication goes over HTTP via contracts defined in `packages/contracts`.
- `packages/ui` must remain pure UI/presentation and must **never** import domain services or API clients.
- `packages/contracts` has zero dependency on `apps/web` or `apps/api` and serves as the shared boundary contract.
- Inside `apps/api`, cross-module mutations (e.g., member removal unassigning pending `Approver`s, or approval decisions writing outbox notifications) must coordinate through explicit application/domain service interfaces within a shared Kysely transaction context.
- Every tenant-owned database query must require an explicit `workspaceId` parameter (enforced by repository helpers and composite foreign keys in PostgreSQL).

## 6. Key Technical Decisions & Constraints
- **Invariants to Verify:**
  1. A member can act only within an authorized workspace.
  2. Approval transitions are validated and atomic.
  3. Core journeys support keyboard use and provide accessible error and loading states.
  4. Notification retries preserve a single observable effect.
- **Architectural Decisions:** See [DECISIONS.md](DECISIONS.md) and `docs/adr/0001..0006.md` for full rationale on Modular Monolith (`0001`), Kysely + raw SQL (`0002`), Server Sessions + Same-Origin Proxy (`0003`), Transactional Outbox + BullMQ (`0004`), Explicit `workspace_id` + Composite FKs (`0005`), and ECS Fargate Staging (`0006`).
- **Performance & Scalability Targets:** Availability `>= 99.5%`, core API read/write `p95 < 250ms` under the controlled `k6` load baseline (`tests/load`), zero cross-tenant leaks, and zero duplicate notification deliveries.

## 7. Failure Scenarios
- **PostgreSQL Unavailable:** API health readiness (`/api/health/ready`) returns `503 Service Unavailable` (`application/problem+json`); no partial mutations or phantom notifications occur because outbox records share the DB transaction.
- **Redis Unavailable:** Core synchronous PostgreSQL reads/writes and transactional outbox persistence continue to succeed; session lookup falls back to PostgreSQL; background outbox relay pauses and drains automatically once Redis recovers.
- **Concurrent Modification / Stale Version (`409`):** Conditional `UPDATE ... WHERE version = $expected` affects 0 rows, rolls back the transaction, and returns RFC 9457 `409 Conflict` (`VERSION_CONFLICT`) instructing the client to refresh state.
- **Session Revoked or Role Downgraded Mid-Session:** Because membership and role are checked against authoritative server state on every workspace request, unauthorized actions fail immediately with `401` or `403`.
