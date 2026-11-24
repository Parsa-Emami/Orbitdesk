# Implementation Plan: Orbitdesk Phase 1 (30-Day Milestone — Foundation, Identity & Core Work Items)

Source specs: [`docs/ROADMAP.md`](../ROADMAP.md), [`docs/PRD.md`](../PRD.md), [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), [`docs/DATABASE.md`](../DATABASE.md), [`docs/API.md`](../API.md), [`docs/SECURITY.md`](../SECURITY.md), [`docs/DESIGN_SYSTEM.md`](../DESIGN_SYSTEM.md), [`docs/UX_FLOWS.md`](../UX_FLOWS.md), [`docs/TESTING.md`](../TESTING.md), [`GLOSSARY.md`](../../GLOSSARY.md)

## Overview

Phase 1 (Days 1–30) delivers the runnable vertical baseline of Orbitdesk: an `npm workspaces` monorepo with strict TypeScript, local PostgreSQL 16 and Redis 7 via Docker Compose, server-side opaque session authentication behind a same-origin `/api/*` Next.js proxy, workspace-scoped memberships and 7-day single-use invitations (`identity`), and the core `Work Item` (`Request` and `Task`) lifecycle (`open`, `in_progress`, `completed`, `cancelled`) with optimistic concurrency (`version`) and immutable `Audit Entry` records (`work-items`). The milestone concludes with automated integration tests, Playwright E2E journeys (verifying keyboard operability and cross-workspace denial), and a GitHub Actions CI pipeline.

## Architecture Decisions

- **Modular Monolith & PostgreSQL System of Record ([ADR-0001](../adr/0001-foundation.md)):** Keep all domain transactions and role policy checks inside `apps/api` (Express), separate from `apps/web` (Next.js), using Redis for auth rate limiting and session caching.
- **Kysely + Plain SQL Migrations ([ADR-0002](../adr/0002-kysely-and-sql-migrations.md)):** Author sequential SQL migrations in `db/migrations/` and execute typed queries and transactions with `Kysely` over `pg`.
- **Opaque Server Sessions + Same-Origin `/api/*` Proxy ([ADR-0003](../adr/0003-server-sessions-and-same-origin-proxy.md)):** Store `SHA-256` session token digests in PostgreSQL, deliver session IDs in `HttpOnly`, `SameSite=Lax` cookies, proxy `/api/*` through Next.js rewrites, and verify `Origin` headers on mutating endpoints.
- **Explicit `workspace_id` + Composite Foreign Keys ([ADR-0005](../adr/0005-explicit-workspace-scoping-and-composite-fks.md)):** Enforce tenant boundaries via composite foreign keys `(workspace_id, entity_id)` in PostgreSQL and URL-scoped workspace identifiers (`/w/[workspaceSlug]` and `/api/workspaces/:workspaceId/...`).
- **Zod Single Source of Truth + RFC 9457 Problem Details:** Validate all payloads via `packages/contracts` Zod schemas and return standardized `application/problem+json` error envelopes.

## Dependency Graph

```text
[Task 1-2: Monorepo, TSConfig, Lint & Vitest] ──┬──> [Task 3: Docker Compose (Postgres 16 & Redis 7)]
                                                │
                                                ├──> [Task 4: packages/contracts Base Envelopes & Enums]
                                                │          │
                                                │          ├──> [Task 5: apps/api DB Client, Migrator & Health Shell]
                                                │          │          │
                                                │          │          └──> [Task 7-9: Users/Sessions Schema + Auth & Session Slice]
                                                │          │                     │
                                                │          │                     ├──> [Task 10: Auth UI (/login, /register)]
                                                │          │                     │
                                                │          │                     └──> [Task 11-14: Workspaces, Memberships & Invitations API]
                                                │          │                                │
                                                │          │                                ├──> [Task 15: Workspace Layout, Switcher & Members UI]
                                                │          │                                │
                                                │          │                                └──> [Task 16-18: Work Items Schema, Seeds, CRUD & Lifecycle API]
                                                │          │                                           │
                                                │          │                                           └──> [Task 19: Work Item Queue, Creation & Detail UI]
                                                │          │                                                      │
                                                │          └──────────────────────────────────────────────────────┴──> [Task 20-21: Playwright E2E & GitHub Actions CI]
                                                │
                                                └──> [Task 6: packages/ui Primitives & apps/web Proxy Shell]
```

## Task List Summary

### Wave 1: Foundation, Tooling & Application Shells
- [x] **Task 1:** Bootstrap Root `npm workspaces` and Shared TypeScript Configuration
- [x] **Task 2:** Configure ESLint, Prettier, Vitest, and `.env.example`
- [x] **Task 3:** Configure Local Docker Compose for PostgreSQL 16 and Redis 7
- [x] **Checkpoint 1:** Monorepo Tooling & Local Infrastructure
- [x] **Task 4:** Define Base Envelopes, RFC 9457 Errors, and Domain Enums in `packages/contracts`
- [x] **Task 5:** Build Kysely Database Client, SQL Migration Runner, and Express Server Shell in `apps/api`
- [x] **Task 6:** Scaffold `packages/ui` Primitives and Next.js App Shell with `/api/*` Rewrite Proxy in `apps/web`
- [x] **Checkpoint 2:** Contracts, API Health & Same-Origin Web Proxy

### Wave 2: Identity & Session Vertical Slices
- [x] **Task 7:** Author SQL Migration `0001_users_and_sessions.sql` and Kysely Identity Types
- [x] **Task 8:** Implement User Registration and Login API with Server-Side Opaque Sessions
- [x] **Task 9:** Implement Session Auth Middleware, CSRF Origin Check, Logout, and Redis Rate Limiting
- [x] **Checkpoint 3:** Server-Side Session Lifecycle & Auth Security
- [x] **Task 10:** Build Accessible Login and Registration Pages in `apps/web`
- [x] **Task 11:** Author SQL Migration `0002_workspaces_memberships_audit.sql` and Audit Entry Repository
- [x] **Checkpoint 4:** End-to-End Authentication UI & Tenant Schema Foundation

### Wave 3: Workspaces, Memberships & Invitations Vertical Slices
- [x] **Task 12:** Implement Workspace Creation API and URL-Scoped Workspace Membership Guard
- [x] **Task 13:** Implement Membership Listing, Role Updates, Member Removal, and Last-Owner Guard API
- [x] **Task 14:** Implement 7-Day Single-Use Invitation Creation, Revocation, and Acceptance API
- [x] **Checkpoint 5:** Multi-Tenant Workspace Isolation & Membership Governance
- [x] **Task 15:** Build Workspace Layout, Switcher, Onboarding, Invitation Acceptance, and Members UI in `apps/web`

### Wave 4: Core Work Items Lifecycle & Audit History Vertical Slices
- [x] **Task 16:** Author SQL Migration `0003_work_items.sql` with Composite Foreign Keys and Multi-Workspace Seed Script
- [x] **Task 17:** Implement Work Item Creation, Workspace-Scoped Queue Listing, and Detail API
- [x] **Checkpoint 6:** Workspace UI Shell & Core Work Item Persistence
- [x] **Task 18:** Implement Work Item Status Transitions, Optimistic Concurrency (`version`), and Audit History API
- [ ] **Task 19:** Build Accessible Work Item Queue, Creation Dialog, and Detail/Status/Audit View in `apps/web`
- [ ] **Checkpoint 7:** Full Work Item Vertical Slice

### Wave 5: End-to-End Verification & Continuous Integration
- [ ] **Task 20:** Implement Playwright E2E Suite for Authenticated Core Journey, Keyboard Navigation, and Cross-Workspace Denial
- [ ] **Task 21:** Configure GitHub Actions CI Workflow for Lint, Typecheck, Migrations, Tests, and Playwright E2E
- [ ] **Final Checkpoint:** Milestone 1 Complete

---

## Detailed Task Breakdown

## Task 1: Bootstrap Root `npm workspaces` and Shared TypeScript Configuration

**Description:** Initialize the root `package.json` with `npm workspaces` (`apps/*`, `packages/*`) and standard lifecycle scripts (`dev`, `build`, `test`, `test:security`, `test:e2e`, `lint`, `typecheck`), and create `packages/config` exporting the shared strict TypeScript configuration (`"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true`).

**Acceptance criteria:**
- [x] `npm install` succeeds at the repository root and links `@orbitdesk/config` as a workspace package.
- [x] `packages/config/tsconfig.base.json` enables strict TypeScript compiler flags required by `docs/CODE_STYLE.md`.
- [x] Root `tsconfig.json` references workspace packages and `npm run typecheck` executes cleanly with exit code `0`.

**Verification:**
- [x] Tests pass: `npm run typecheck`
- [x] Build succeeds: `npm run build --if-present`
- [x] Manual check: Verify `node_modules/@orbitdesk/config` is resolved by `npm ls @orbitdesk/config`.

**Dependencies:** None

**Files likely touched:**
- `package.json`
- `tsconfig.json`
- `packages/config/package.json`
- `packages/config/tsconfig.base.json`

**Estimated scope:** Medium: 3-5 files

---

## Task 2: Configure ESLint, Prettier, Vitest, and `.env.example`

**Description:** Set up the shared ESLint flat config (with TypeScript and `eslint-plugin-jsx-a11y` rules), Prettier formatting configuration, root Vitest workspace runner configuration, and a committed `.env.example` matching `docs/ENVIRONMENT.md`.

**Acceptance criteria:**
- [x] `npm run lint` runs ESLint and Prettier checks across `apps/*` and `packages/*` with exit code `0`.
- [x] `npm test` runs Vitest in one-shot mode (`vitest run`) and passes a smoke configuration test.
- [x] `.env.example` defines all local development variables documented in `docs/ENVIRONMENT.md` without real secrets.

**Verification:**
- [x] Tests pass: `npm test`
- [x] Build succeeds: `npm run lint`
- [x] Manual check: Inspect `.env.example` against `docs/ENVIRONMENT.md` to confirm all required keys are present.

**Dependencies:** Task 1

**Files likely touched:**
- `packages/config/eslint.config.mjs`
- `.prettierrc.json`
- `vitest.config.ts`
- `.env.example`

**Estimated scope:** Medium: 3-5 files

---

## Task 3: Configure Local Docker Compose for PostgreSQL 16 and Redis 7

**Description:** Create `infra/docker/docker-compose.yml` defining `postgres:16-alpine` (bound to `127.0.0.1:5432`) and `redis:7-alpine` (bound to `127.0.0.1:6379`) with named volumes and readiness healthchecks (`pg_isready` and `redis-cli ping`).

**Acceptance criteria:**
- [x] `docker compose -f infra/docker/docker-compose.yml config` validates the Compose file with zero errors.
- [x] Starting the stack brings both `postgres` and `redis` containers to `healthy` status.
- [x] Services bind exclusively to `127.0.0.1` ports matching `.env.example` connection URLs.

**Verification:**
- [x] Tests pass: `docker compose -f infra/docker/docker-compose.yml config -q`
- [x] Build succeeds: `docker compose -f infra/docker/docker-compose.yml up -d --wait`
- [x] Manual check: Run `docker compose -f infra/docker/docker-compose.yml ps` and confirm both services report `(healthy)`.

**Dependencies:** Task 2

**Files likely touched:**
- `infra/docker/docker-compose.yml`
- `infra/docker/README.md`

**Estimated scope:** Small: 1-2 files

---

## Checkpoint 1: After Tasks 1-3 (Monorepo Tooling & Local Infrastructure)
- [x] `npm install`, `npm run lint`, `npm run typecheck`, and `npm test` pass
- [x] PostgreSQL 16 and Redis 7 containers start and report healthy via Docker Compose
- [x] Review with human if any local port or tooling conflicts arise

---

## Task 4: Define Base Envelopes, RFC 9457 Errors, and Domain Enums in `packages/contracts`

**Description:** Bootstrap `@orbitdesk/contracts` with Zod schemas and inferred TypeScript types for canonical domain enums from `GLOSSARY.md` (`WorkspaceRole`, `WorkItemKind`, `WorkItemStatus`, `WorkItemPriority`), standard `{ data, meta: { requestId } }` response envelopes, and RFC 9457 Problem Details (`application/problem+json`) error payloads.

**Acceptance criteria:**
- [x] `@orbitdesk/contracts` exports Zod schemas for `WorkspaceRole` (`owner` | `admin` | `member`), `WorkItemKind` (`request` | `task`), and `WorkItemStatus` (`open` | `in_progress` | `in_review` | `completed` | `rejected` | `cancelled`).
- [x] `problemDetailsSchema` validates RFC 9457 error objects (`type`, `title`, `status`, `detail`, `code`, `requestId`, optional `errors`).
- [x] Unit tests in `packages/contracts` verify valid and invalid enum and error payloads.

**Verification:**
- [x] Tests pass: `npm test -- packages/contracts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Confirm exported types match `GLOSSARY.md` and `docs/ERROR_HANDLING.md`.

**Dependencies:** Task 1, Task 2

**Files likely touched:**
- `packages/contracts/package.json`
- `packages/contracts/tsconfig.json`
- `packages/contracts/src/common.ts`
- `packages/contracts/src/index.ts`
- `packages/contracts/src/common.test.ts`

**Estimated scope:** Medium: 3-5 files

---

## Task 5: Build Kysely Database Client, SQL Migration Runner, and Express Server Shell in `apps/api`

**Description:** Bootstrap `apps/api` with Zod environment validation, structured `pino` JSON logging with `requestId` correlation, Kysely PostgreSQL and `ioredis` connections, a deterministic plain-SQL migration runner reading `db/migrations/*.sql`, a central RFC 9457 error handler, and `/api/health/live` + `/api/health/ready` endpoints.

**Acceptance criteria:**
- [x] `GET /api/health/live` and `GET /api/health/ready` return `200 OK` with `{ data: { status: "ok", postgres: "up", redis: "up" }, meta: { requestId } }` when Postgres and Redis are up.
- [x] Unhandled or `AppError` exceptions return `application/problem+json` matching `@orbitdesk/contracts` `problemDetailsSchema` with `X-Request-Id`.
- [x] The SQL migration runner executes `.sql` files in lexical order within a transaction and tracks applied migrations in a `schema_migrations` table.

**Verification:**
- [x] Tests pass: `npm test -- apps/api`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Run `GET /api/health/ready` via Supertest or curl and confirm `200 OK` JSON response.

**Dependencies:** Task 3, Task 4

**Files likely touched:**
- `apps/api/package.json`
- `apps/api/tsconfig.json`
- `apps/api/src/db/client.ts`
- `apps/api/src/db/migrate.ts`
- `apps/api/src/server.ts`

**Estimated scope:** Medium: 3-5 files

---

## Task 6: Scaffold `packages/ui` Primitives and Next.js App Shell with `/api/*` Rewrite Proxy in `apps/web`

**Description:** Initialize `@orbitdesk/ui` with Tailwind CSS tokens and accessible `Button` and `Alert` components (`docs/DESIGN_SYSTEM.md`), and scaffold `apps/web` (Next.js App Router) configured with a same-origin `/api/:path*` rewrite proxy pointing to `INTERNAL_API_ORIGIN` (`http://localhost:4000`) and security headers (`docs/SECURITY.md`).

**Acceptance criteria:**
- [x] `@orbitdesk/ui` exports keyboard-accessible `Button` (supporting `aria-busy="true"` loading state and `:focus-visible` ring) and `Alert` (`role="alert"`).
- [x] `apps/web/next.config.mjs` proxies `/api/:path*` to `INTERNAL_API_ORIGIN/api/:path*` and attaches security headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`).
- [x] `apps/web` builds and typechecks cleanly with strict TypeScript.

**Verification:**
- [x] Tests pass: `npm test -- packages/ui`
- [x] Build succeeds: `npm run build`
- [x] Manual check: Verify `Button` renders `aria-busy="true"` when `isLoading` is set.

**Dependencies:** Task 1, Task 4

**Files likely touched:**
- `packages/ui/package.json`
- `packages/ui/tsconfig.json`
- `packages/ui/src/index.tsx`
- `apps/web/package.json`
- `apps/web/next.config.mjs`

**Estimated scope:** Medium: 3-5 files

---

## Checkpoint 2: After Tasks 4-6 (Contracts, API Health & Same-Origin Web Proxy)
- [x] `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build` pass across all workspaces
- [x] `apps/api` connects to Docker PostgreSQL & Redis and passes `/api/health/ready`
- [x] `apps/web` compiles with `@orbitdesk/ui` and `@orbitdesk/contracts` linked

---

## Task 7: Author SQL Migration `0001_users_and_sessions.sql` and Kysely Identity Types

**Description:** Create `db/migrations/0001_users_and_sessions.sql` defining the `users` and `sessions` tables with `TIMESTAMPTZ` timestamps, lowercased unique email constraint, `token_hash` unique index, and foreign key indexes (`docs/DATABASE.md`), and declare the corresponding Kysely table interfaces in `apps/api/src/db/types.ts`.

**Acceptance criteria:**
- [x] Running the migration runner applies `0001_users_and_sessions.sql` idempotently against PostgreSQL 16.
- [x] `users` enforces unique email and `sessions` enforces unique `token_hash` plus an index on `sessions(user_id)`.
- [x] `apps/api/src/db/types.ts` defines strict Kysely types for `users` and `sessions`.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/db`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Verify `users` and `sessions` columns match `docs/DATABASE.md` section 3.

**Dependencies:** Task 5

**Files likely touched:**
- `db/migrations/0001_users_and_sessions.sql`
- `apps/api/src/db/types.ts`
- `apps/api/src/db/migrate.test.ts`

**Estimated scope:** Small: 1-3 files

---

## Task 8: Implement User Registration and Login API with Server-Side Opaque Sessions

**Description:** Define Zod auth contracts in `packages/contracts/src/auth.ts` and implement `POST /api/auth/register` and `POST /api/auth/login` in `apps/api/src/modules/identity`. Hash passwords using `scrypt`/`Argon2id`, generate 32-byte cryptographically random opaque session tokens, store only `SHA-256` `token_hash` in PostgreSQL `sessions`, and set the `HttpOnly`, `SameSite=Lax` session cookie.

**Acceptance criteria:**
- [x] `POST /api/auth/register` creates a user with hashed password, creates a server session (`token_hash`), sets the `HttpOnly`, `SameSite=Lax` cookie, and returns `201`.
- [x] `POST /api/auth/login` verifies credentials in constant time, rotates/creates a fresh session ID, sets the cookie, and rejects wrong credentials with `401 INVALID_CREDENTIALS` (`application/problem+json`).
- [x] Raw passwords and raw session tokens are never stored in `users` or `sessions` or emitted in logs.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/identity/auth.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Verify `Set-Cookie` header includes `HttpOnly` and `SameSite=Lax` and DB stores `token_hash != rawToken`.

**Dependencies:** Task 4, Task 7

**Files likely touched:**
- `packages/contracts/src/auth.ts`
- `apps/api/src/modules/identity/password.ts`
- `apps/api/src/modules/identity/auth.service.ts`
- `apps/api/src/modules/identity/auth.routes.ts`
- `apps/api/src/modules/identity/auth.integration.test.ts`

**Estimated scope:** Medium: 3-5 files

---

## Task 9: Implement Session Auth Middleware, CSRF Origin Check, Logout, and Redis Rate Limiting

**Description:** Add Express middleware for authenticating the `HttpOnly` session cookie against `sessions` (checking `revoked_at IS NULL AND expires_at > now()`), verifying `Origin`/`Referer` on mutating requests (`CSRF_ORIGIN_MISMATCH`), enforcing Redis-backed rate limiting on auth routes (`429 RATE_LIMIT_EXCEEDED`), and implementing `POST /api/auth/logout` and `GET /api/auth/me`.

**Acceptance criteria:**
- [x] `POST /api/auth/logout` marks `revoked_at = now()` on the session and immediately causes subsequent `GET /api/auth/me` calls with the old cookie to fail with `401`.
- [x] Mutating requests (`POST`/`PATCH`/`DELETE`) with a mismatched `Origin` header are rejected with `403 CSRF_ORIGIN_MISMATCH`.
- [x] Exceeding the login rate limit returns `429 Too Many Requests` with `Retry-After` header and RFC 9457 body.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/identity/session.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Confirm revoked session cookie cannot access `GET /api/auth/me`.

**Dependencies:** Task 8

**Files likely touched:**
- `apps/api/src/middleware/session-auth.ts`
- `apps/api/src/middleware/csrf-origin.ts`
- `apps/api/src/middleware/rate-limit.ts`
- `apps/api/src/modules/identity/session.integration.test.ts`

**Estimated scope:** Medium: 3-5 files

---

## Checkpoint 3: After Tasks 7-9 (Server-Side Session Lifecycle & Auth Security)
- [x] All integration tests for registration, login, session revocation, CSRF origin check, and Redis rate limiting pass against real Postgres & Redis
- [x] Zero raw tokens or password hashes leaked in API responses or logs

---

## Task 10: Build Accessible Login and Registration Pages in `apps/web`

**Description:** Create an accessible `FormField` primitive in `packages/ui` (wiring `<label>`, `aria-invalid`, and `aria-describedby`), a typed browser API client in `apps/web/src/lib/api-client.ts` that parses RFC 9457 errors, and the `/login` and `/register` pages in `apps/web` matching Flow 1 of `docs/UX_FLOWS.md`.

**Acceptance criteria:**
- [x] Every input on `/login` and `/register` has an explicit `<label>`, links field validation errors via `aria-describedby` and `aria-invalid="true"`, and supports keyboard submission (`Enter`).
- [x] API failures (`401`, `422`, `429`) render an accessible `role="alert"` banner and move focus to the first invalid input.
- [x] Successful sign-in or registration redirects to `/w/[lastWorkspaceSlug]` or `/workspaces/new`.

**Verification:**
- [x] Tests pass: `npm test -- packages/ui apps/web`
- [x] Build succeeds: `npm run build`
- [x] Manual check: Tab through `/login` and `/register` with keyboard only and verify focus order and error announcement attributes.

**Dependencies:** Task 6, Task 9

**Files likely touched:**
- `packages/ui/src/form-field.tsx`
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/app/layout.tsx`
- `apps/web/src/app/(auth)/login/page.tsx`
- `apps/web/src/app/(auth)/register/page.tsx`

**Estimated scope:** Medium: 3-5 files

---

## Task 11: Author SQL Migration `0002_workspaces_memberships_audit.sql` and Audit Entry Repository

**Description:** Create `db/migrations/0002_workspaces_memberships_audit.sql` defining `workspaces`, `memberships` (with `UNIQUE (workspace_id, user_id)` and `role IN ('owner', 'admin', 'member')`), `invitations`, and append-only `audit_entries` (`docs/DATABASE.md`), update Kysely DB types, and add an `appendAuditEntry` repository helper for transactional audit logging.

**Acceptance criteria:**
- [x] Migration `0002_workspaces_memberships_audit.sql` applies cleanly and enforces `UNIQUE (workspace_id, user_id)` on `memberships` and `UNIQUE (token_hash)` on `invitations`.
- [x] `audit_entries` repository exposes only `insert` and `listByWorkspace` methods (no `update` or `delete` methods exist).
- [x] Kysely types in `apps/api/src/db/types.ts` match all columns and check constraints of the 4 new tables.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/db`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Verify `memberships(workspace_id, user_id)` unique constraint exists for downstream composite foreign keys.

**Dependencies:** Task 7

**Files likely touched:**
- `db/migrations/0002_workspaces_memberships_audit.sql`
- `apps/api/src/db/types.ts`
- `apps/api/src/modules/identity/audit.repo.ts`

**Estimated scope:** Small: 1-3 files

---

## Checkpoint 4: After Tasks 10-11 (End-to-End Auth UI & Tenant Schema Foundation)
- [x] `db/migrations/0001` and `0002` apply cleanly from scratch
- [x] Auth pages build and pass unit/component checks
- [x] `npm test`, `npm run lint`, `npm run typecheck`, and `npm run build` pass

---

## Task 12: Implement Workspace Creation API and URL-Scoped Workspace Membership Guard

**Description:** Define workspace contracts in `packages/contracts/src/workspaces.ts`, implement `POST /api/workspaces` (creating the `Workspace`, initial `Owner` `Membership`, and `Audit Entry` in a single Kysely transaction), update `GET /api/auth/me` to include the user's workspace memberships, and implement the `requireWorkspaceMember` middleware for `/api/workspaces/:workspaceId/*`.

**Acceptance criteria:**
- [x] `POST /api/workspaces` atomically inserts the `workspaces` row, an `owner` row in `memberships`, and a `workspace.created` row in `audit_entries`.
- [x] `requireWorkspaceMember` queries the caller's live `memberships` row for `:workspaceId` on every request and rejects non-members with `403 WORKSPACE_ACCESS_DENIED`.
- [x] Duplicate workspace slugs return `409 DUPLICATE_WORKSPACE_SLUG` in RFC 9457 format.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/identity/workspace.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Confirm a user from Workspace A receives `403 WORKSPACE_ACCESS_DENIED` when requesting `/api/workspaces/:workspaceBId/members`.

**Dependencies:** Task 9, Task 11

**Files likely touched:**
- `packages/contracts/src/workspaces.ts`
- `apps/api/src/middleware/workspace-guard.ts`
- `apps/api/src/modules/identity/workspace.service.ts`
- `apps/api/src/modules/identity/workspace.routes.ts`
- `apps/api/src/modules/identity/workspace.integration.test.ts`

**Estimated scope:** Medium: 3-5 files

---

## Task 13: Implement Membership Listing, Role Updates, Member Removal, and Last-Owner Guard API

**Description:** Implement `GET /api/workspaces/:workspaceId/members`, `PATCH /api/workspaces/:workspaceId/members/:userId`, and `DELETE /api/workspaces/:workspaceId/members/:userId` in `apps/api/src/modules/identity`. Enforce role hierarchy (`Owner`/`Admin`), write an `Audit Entry` on every change, and enforce the Last-Owner Guard (`409 LAST_OWNER_PROTECTED`) inside a transaction lock.

**Acceptance criteria:**
- [x] Attempting to remove or downgrade the sole `Owner` of a workspace fails atomically with `409 LAST_OWNER_PROTECTED`.
- [x] When a member's role is downgraded to `member` or their membership is deleted, their immediately subsequent request uses the new/revoked membership state without requiring session logout.
- [x] Every role update or member removal records an immutable `Audit Entry` in the same transaction.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/identity/membership.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Verify `Member` cannot call `PATCH` or `DELETE` on other workspace members (`403 INSUFFICIENT_ROLE`).

**Dependencies:** Task 12

**Files likely touched:**
- `apps/api/src/modules/identity/membership.service.ts`
- `apps/api/src/modules/identity/membership.routes.ts`
- `apps/api/src/modules/identity/membership.integration.test.ts`

**Estimated scope:** Small: 1-3 files

---

## Task 14: Implement 7-Day Single-Use Invitation Creation, Revocation, and Acceptance API

**Description:** Define invitation contracts in `packages/contracts/src/invitations.ts` and implement `POST /api/workspaces/:workspaceId/invitations`, `DELETE /api/workspaces/:workspaceId/invitations/:invitationId` (revoke), and `POST /api/invitations/:token/accept`. Store only `SHA-256` `token_hash` with a 7-day expiry and verify that the accepting user's email matches `invitation.email`.

**Acceptance criteria:**
- [x] Only workspace `Owner` or `Admin` can create or revoke invitations (`Member` receives `403 INSUFFICIENT_ROLE`).
- [x] `POST /api/invitations/:token/accept` creates the `Membership`, sets `accepted_at = now()`, and writes an `Audit Entry` in one transaction when the authenticated user's email matches `invitation.email`.
- [x] Expired (`> 7 days`), revoked, already-accepted, or email-mismatched tokens are rejected with `422`/`410` RFC 9457 problem responses.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/identity/invitation.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Verify accepting an invitation a second time fails with `409`/`422`.

**Dependencies:** Task 13

**Files likely touched:**
- `packages/contracts/src/invitations.ts`
- `apps/api/src/modules/identity/invitation.service.ts`
- `apps/api/src/modules/identity/invitation.routes.ts`
- `apps/api/src/modules/identity/invitation.integration.test.ts`

**Estimated scope:** Medium: 3-5 files

---

## Checkpoint 5: After Tasks 12-14 (Multi-Tenant Workspace Isolation & Membership Governance)
- [x] Workspace creation, live membership guard, Last-Owner Guard, role downgrade immediacy, and 7-day invitations pass all integration tests
- [x] Every identity mutation records an `Audit Entry` in PostgreSQL

---

## Task 15: Build Workspace Layout, Switcher, Onboarding, Invitation Acceptance, and Members UI in `apps/web`

**Description:** Create an accessible Radix `Dialog` wrapper in `packages/ui/src/dialog.tsx` and build the `/workspaces/new` onboarding view, `/invitations/[token]` acceptance view, `/w/[workspaceSlug]/layout.tsx` shell (with keyboard-accessible workspace switcher and navigation), and `/w/[workspaceSlug]/members` management page.

**Acceptance criteria:**
- [x] Users with no workspaces can create a workspace at `/workspaces/new` and are routed to `/w/[workspaceSlug]/work-items`.
- [x] The workspace header displays the active URL-scoped `Workspace` and `Role`, allows keyboard switching between authorized workspaces, and renders an accessible `"Access Denied"` state on unauthorized `/w/[otherSlug]` routes.
- [x] `Owner` and `Admin` can invite members and manage roles on `/w/[workspaceSlug]/members` with accessible dialogs and `role="alert"` error feedback.

**Verification:**
- [x] Tests pass: `npm test -- packages/ui apps/web`
- [x] Build succeeds: `npm run build`
- [x] Manual check: Verify opening two tabs on different `/w/[workspaceSlug]` URLs maintains independent workspace context without cross-tab interference.

**Dependencies:** Task 10, Task 14

**Files likely touched:**
- `packages/ui/src/dialog.tsx`
- `apps/web/src/app/workspaces/new/page.tsx`
- `apps/web/src/app/invitations/[token]/page.tsx`
- `apps/web/src/app/w/[workspaceSlug]/layout.tsx`
- `apps/web/src/app/w/[workspaceSlug]/members/page.tsx`

**Estimated scope:** Medium: 3-5 files

---

## Task 16: Author SQL Migration `0003_work_items.sql` with Composite Foreign Keys and Multi-Workspace Seed Script

**Description:** Create `db/migrations/0003_work_items.sql` defining the `work_items` table (`kind IN ('request', 'task')`, 6 canonical statuses, `priority`, `version >= 1`, generated `search_vector` `TSVECTOR` + GIN index, `UNIQUE (workspace_id, id)`, and composite foreign keys `(workspace_id, requester_id)` and `(workspace_id, assignee_id)` referencing `memberships(workspace_id, user_id)` per [ADR-0005](../adr/0005-explicit-workspace-scoping-and-composite-fks.md)), update Kysely DB types, and write `db/seeds/seed.ts` for two synthetic workspaces (`acme-ops` and `beta-studio`).

**Acceptance criteria:**
- [x] PostgreSQL composite foreign keys reject inserting or updating a `work_items` row whose `requester_id` or `assignee_id` does not belong to the same `workspace_id` in `memberships`.
- [x] `work_items` has indexes on `(workspace_id, status, updated_at DESC)`, `(workspace_id, assignee_id, status)`, and `GIN (search_vector)`.
- [x] Running the seed script populates deterministic users, memberships, and sample `Request`s and `Task`s across `acme-ops` and `beta-studio`.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/db`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Run `db/seeds/seed.ts` twice and verify idempotent seeding of both synthetic workspaces.

**Dependencies:** Task 11

**Files likely touched:**
- `db/migrations/0003_work_items.sql`
- `apps/api/src/db/types.ts`
- `db/seeds/seed.ts`

**Estimated scope:** Small: 1-3 files

---

## Task 17: Implement Work Item Creation, Workspace-Scoped Queue Listing, and Detail API

**Description:** Define `Work Item` contracts in `packages/contracts/src/work-items.ts` and implement `POST /api/workspaces/:workspaceId/work-items`, `GET /api/workspaces/:workspaceId/work-items` (with `kind`, `status`, `assigneeId`, `requesterId` filters and cursor pagination), and `GET /api/workspaces/:workspaceId/work-items/:workItemId` (returning item details + its `audit_entries`) in `apps/api/src/modules/work-items`.

**Acceptance criteria:**
- [x] `POST /api/workspaces/:workspaceId/work-items` creates a `Work Item` (`kind`: `request` | `task`) with `status: "open"`, `version: 1`, and writes a `work_item.created` `Audit Entry` in one transaction.
- [x] All repository methods in `work-items.repo.ts` require an explicit `workspaceId` parameter and scope every SQL `WHERE` clause by `workspace_id`.
- [x] Requesting or listing work items across workspace boundaries returns `403 WORKSPACE_ACCESS_DENIED` (if not a member) or `404 RESOURCE_NOT_FOUND` (if the `workItemId` belongs to another workspace).

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/work-items/work-items.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Verify `POST` with a cross-workspace `assigneeId` is rejected with `422`.

**Dependencies:** Task 12, Task 16

**Files likely touched:**
- `packages/contracts/src/work-items.ts`
- `apps/api/src/modules/work-items/work-items.repo.ts`
- `apps/api/src/modules/work-items/work-items.service.ts`
- `apps/api/src/modules/work-items/work-items.routes.ts`
- `apps/api/src/modules/work-items/work-items.integration.test.ts`

**Estimated scope:** Medium: 3-5 files

---

## Checkpoint 6: After Tasks 15-17 (Workspace UI Shell & Core Work Item Persistence)
- [x] Composite foreign keys on `work_items` are enforced at the PostgreSQL constraint level
- [x] Work item creation, workspace-scoped queue queries, and detail endpoints pass integration tests
- [x] Synthetic multi-workspace seed script (`acme-ops` and `beta-studio`) executes cleanly

---

## Task 18: Implement Work Item Status Transitions, Optimistic Concurrency (`version`), and Audit History API

**Description:** Implement `PATCH /api/workspaces/:workspaceId/work-items/:workItemId` and `GET /api/workspaces/:workspaceId/audit-entries`. Enforce allowed Milestone 1 lifecycle transitions (`open` → `in_progress` → `completed` and cancellation to `cancelled`; no hard-delete route exists), enforce atomic optimistic concurrency (`UPDATE work_items SET ..., version = version + 1 WHERE workspace_id = $1 AND id = $2 AND version = $3`), and append an `Audit Entry` recording previous and new values inside the same transaction.

**Acceptance criteria:**
- [x] Updating a `Work Item` with a stale `version` affects 0 rows, rolls back the transaction, and returns `409 VERSION_CONFLICT` (`application/problem+json`).
- [x] Disallowed transitions (e.g., mutating a `cancelled` item back to `in_progress` or bypassing `/submit-approval` to set `in_review` via `PATCH`) return `422 INVALID_STATUS_TRANSITION`.
- [x] Every successful update increments `version` by `1` and inserts an `Audit Entry` with the exact field diff in `metadata`.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/work-items/work-items-concurrency.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Execute two concurrent `PATCH` requests with `version: 1` and verify exactly one returns `200` (`version: 2`) and the other returns `409 VERSION_CONFLICT`.

**Dependencies:** Task 17

**Files likely touched:**
- `apps/api/src/modules/work-items/work-item-transitions.ts`
- `apps/api/src/modules/work-items/work-items.service.ts`
- `apps/api/src/modules/work-items/work-items-concurrency.integration.test.ts`

**Estimated scope:** Small: 1-3 files

---

## Task 19: Build Accessible Work Item Queue, Creation Dialog, and Detail/Status/Audit View in `apps/web`

**Description:** Add an accessible `Badge` component (pairing color with text/icon cues per `docs/DESIGN_SYSTEM.md`) in `packages/ui/src/badge.tsx`, and implement the `/w/[workspaceSlug]/work-items` queue view (with `kind`/`status` filters, loading skeletons with `role="status"`, empty states, and `"New Work Item"` Radix Dialog) and `/w/[workspaceSlug]/work-items/[workItemId]` detail view (displaying fields, keyboard-accessible status transition controls, `409 VERSION_CONFLICT` reload banner, and the `Audit Entry` timeline).

**Acceptance criteria:**
- [ ] Members can filter the queue, open the `"New Work Item"` dialog, create a `Request` or `Task`, and navigate to its detail view using only the keyboard (`Tab`, `Shift+Tab`, `Enter`, `Space`, `Escape`).
- [ ] Status transitions (`open` → `in_progress` → `completed` / `cancelled`) send the current `version`, update the badge and `Audit Entry` timeline on success, and surface a `"Reload latest state"` alert on `409 VERSION_CONFLICT`.
- [ ] Loading (`role="status"`, `aria-live="polite"`), empty, and error (`role="alert"`) states conform to `docs/DESIGN_SYSTEM.md` and `docs/UX_FLOWS.md`.

**Verification:**
- [ ] Tests pass: `npm test -- packages/ui apps/web`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: Complete the entire create → view → transition → audit check flow in the browser without using a mouse.

**Dependencies:** Task 15, Task 18

**Files likely touched:**
- `packages/ui/src/badge.tsx`
- `apps/web/src/features/work-items/work-item-queue.tsx`
- `apps/web/src/features/work-items/create-work-item-dialog.tsx`
- `apps/web/src/app/w/[workspaceSlug]/work-items/page.tsx`
- `apps/web/src/app/w/[workspaceSlug]/work-items/[workItemId]/page.tsx`

**Estimated scope:** Medium: 3-5 files

---

## Checkpoint 7: After Tasks 18-19 (Full Work Item Vertical Slice)
- [ ] All unit and integration tests pass across `packages/contracts`, `packages/ui`, `apps/api`, and `apps/web`
- [ ] Full browser flow from login → workspace queue → create work item → transition status → view audit entry works end-to-end

---

## Task 20: Implement Playwright E2E Suite for Authenticated Core Journey, Keyboard Navigation, and Cross-Workspace Denial

**Description:** Configure Playwright in `playwright.config.ts` and author E2E tests in `tests/e2e/` covering the 30-day acceptance evidence from `docs/ROADMAP.md`: (1) an authenticated workspace member completes the core `Work Item` creation and status lifecycle journey, (2) core queue and creation modal flows succeed via keyboard-only interaction with visible focus rings and accessible error/loading states, and (3) attempting to access another workspace (`/w/beta-studio` and `/api/workspaces/:betaId/work-items` while authenticated as an `acme-ops`-only member) is strictly denied (`403`).

**Acceptance criteria:**
- [ ] `npm run test:e2e` runs all 3 Playwright specs headless against seeded local `apps/web` + `apps/api` and passes with 0 retries needed.
- [ ] `keyboard-and-a11y.spec.ts` completes work-item creation and status transition using `page.keyboard.press` (`Tab`, `Enter`, `Escape`) and passes `@axe-core/playwright` WCAG 2.1/2.2 AA checks.
- [ ] `cross-workspace-denial.spec.ts` proves both UI navigation and direct `/api/workspaces/:otherWorkspaceId/work-items` calls return `403 WORKSPACE_ACCESS_DENIED` with zero data leakage.

**Verification:**
- [ ] Tests pass: `npm run test:e2e`
- [ ] Build succeeds: `npm run typecheck`
- [ ] Manual check: Inspect Playwright report to confirm zero flaky retries and zero axe-core AA violations.

**Dependencies:** Task 16, Task 19

**Files likely touched:**
- `playwright.config.ts`
- `tests/e2e/core-journey.spec.ts`
- `tests/e2e/keyboard-and-a11y.spec.ts`
- `tests/e2e/cross-workspace-denial.spec.ts`

**Estimated scope:** Medium: 3-5 files

---

## Task 21: Configure GitHub Actions CI Workflow for Lint, Typecheck, Migrations, Tests, and Playwright E2E

**Description:** Create `.github/workflows/ci.yml` running on push and pull requests to `main` with `postgres:16-alpine` and `redis:7-alpine` service containers, executing `npm ci`, `npm run lint`, `npm run typecheck`, SQL migrations + seeds, `npm test` (unit + integration), `npm run build`, and `npm run test:e2e` (Playwright).

**Acceptance criteria:**
- [ ] `.github/workflows/ci.yml` defines valid GitHub Actions jobs with health-checked PostgreSQL 16 and Redis 7 service containers.
- [ ] Every verification command listed in `AGENTS.md` and `docs/TESTING.md` (`lint`, `typecheck`, `test`, `build`, `test:e2e`) runs in CI in deterministic order.
- [ ] Failure in any migration, test, lint rule, or Playwright spec fails the CI workflow with a non-zero exit code and uploads Playwright trace artifacts on failure.

**Verification:**
- [ ] Tests pass: `npm run lint && npm run typecheck && npm test && npm run build && npm run test:e2e`
- [ ] Build succeeds: `npm run build`
- [ ] Manual check: Validate `.github/workflows/ci.yml` syntax and environment variable parity with `docs/ENVIRONMENT.md`.

**Dependencies:** Task 20

**Files likely touched:**
- `.github/workflows/ci.yml`
- `package.json`

**Estimated scope:** Small: 1-2 files

---

## Final Checkpoint: Milestone 1 Complete (After Tasks 20-21)
- [ ] All acceptance criteria for the 30-day milestone in `docs/ROADMAP.md` and `docs/PRD.md` are met
- [ ] `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, and `npm run test:e2e` pass with zero errors
- [ ] Release evidence (commit SHA, reproduction commands, synthetic fixture version, observed results) is ready for human review before starting Milestone 2 (60-day track)

---

## Parallelization Opportunities

When executing with multiple agents or parallel sessions:
- **Wave 1 (After Task 4 completes):**
  - **Agent A** can build **Task 5** (`apps/api` Kysely DB client, migration runner, Express health shell).
  - **Agent B** can build **Task 6** (`packages/ui` primitives and `apps/web` Next.js `/api/*` proxy shell) simultaneously because neither touches the other's workspace.
- **Wave 2 (After Task 9 completes):**
  - **Agent A** can author **Task 11–14** (`workspaces`, `memberships`, `invitations` SQL migration and API slice).
  - **Agent B** can build **Task 10** (`apps/web` `/login` and `/register` UI) against the settled `packages/contracts/src/auth.ts` contract.
- **Wave 3/4 (After Task 14 completes):**
  - **Agent A** can build **Task 16–18** (`work_items` SQL migration, seeds, and CRUD/concurrency API slice).
  - **Agent B** can build **Task 15** (`apps/web` workspace layout, switcher, onboarding, and members UI).
- **Must remain sequential:** SQL migrations (`Task 7` → `Task 11` → `Task 16`) and final Playwright E2E integration (`Task 20` after both `Task 18` API and `Task 19` UI complete).

## Risks and Mitigations

| Risk | Impact | Mitigation |
|---|---|---|
| Cross-workspace foreign key reference (`assignee_id` not in `workspace_id`) | High | Enforce PostgreSQL composite foreign keys `(workspace_id, requester_id)` and `(workspace_id, assignee_id)` referencing `memberships(workspace_id, user_id)` in `Task 16` ([ADR-0005](../adr/0005-explicit-workspace-scoping-and-composite-fks.md)). |
| Cross-tab workspace confusion when a user opens two workspaces simultaneously | High | Never store `active_workspace_id` in mutable session state; carry active workspace in the URL (`/w/[workspaceSlug]` and `/api/workspaces/:workspaceId/...`) in `Task 12` & `Task 15`. |
| Session cookie blocked or lost between Next.js (`:3000`) and Express (`:4000`) | High | Proxy `/api/*` same-origin through Next.js rewrites in `Task 6` so cookies remain strictly first-party `HttpOnly`, `SameSite=Lax` ([ADR-0003](../adr/0003-server-sessions-and-same-origin-proxy.md)). |
| Concurrent edits overwriting `Work Item` status silently | Medium | Require `version` integer on all `PATCH` requests and use atomic `WHERE workspace_id = $1 AND id = $2 AND version = $3` updates in `Task 18`. |
| Sole `Owner` accidentally leaving or being downgraded, locking a workspace | Medium | Wrap role updates and member deletes in a transaction that counts remaining `owner` rows and rejects with `409 LAST_OWNER_PROTECTED` in `Task 13`. |

## Open Questions

- None blocking Phase 1 implementation. (Custom brand palette tokens beyond the default WCAG AA Slate/Indigo tokens in `docs/DESIGN_SYSTEM.md` and AWS staging domain details in `docs/ENVIRONMENT.md` remain non-blocking `[TBD]` items for later phases.)
