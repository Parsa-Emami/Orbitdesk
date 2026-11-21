# Project Agent Rules

## Project Overview
- **Goal:** Orbitdesk is a multi-tenant workspace platform for small and mid-sized teams to manage requests, tasks (`Work Item`s), comments, and atomic single-stage `Approval`s with full immutable `Audit Entry` history and idempotent `Notification`s.
- **Stack:** TypeScript (strict), Node.js (`v24.x`) / Express (`apps/api` with `server` & `worker` entrypoints), Next.js / React + Tailwind CSS + Radix UI (`apps/web` & `packages/ui`), Zod + OpenAPI 3.1 (`packages/contracts`), PostgreSQL 16 (`Kysely` + `pg` + plain SQL migrations in `db/migrations/`), Redis 7 (`BullMQ` + rate limiting + session cache), Vitest + Supertest + Playwright + k6, Docker Compose, AWS ECS Fargate / Terraform, OpenTelemetry, managed via `npm workspaces`.

## Commands
- **Install:** `npm install`
- **Dev:** `npm run dev` (with local services via `docker compose -f infra/docker/docker-compose.yml up -d`)
- **Test:** `npm test` (unit/integration), `npm run test:security`, `npm run test:e2e`, `npm run test:load`
- **Lint / Typecheck:** `npm run lint` / `npm run typecheck`
- **Build:** `npm run build`

## Working Conventions
- Keep changes focused and minimal; do not refactor unrelated code.
- Run tests, linter, and typechecker before claiming a task is done.
- Never commit secrets, `.env` files, or credentials.
- Preserve existing comments and docstrings unless they are inaccurate.
- Use canonical domain terminology from [GLOSSARY.md](./GLOSSARY.md) (`Workspace`, `User`, `Membership`, `Role`, `Invitation`, `Session`, `Work Item`, `Request`, `Task`, `Approval`, `Approver`, `Comment`, `Attachment Metadata`, `Audit Entry`, `Notification`).

## Documentation (Source of Truth)
- Read [GLOSSARY.md](./GLOSSARY.md) and the relevant `docs/*.md` files before making non-trivial changes.
- Treat `docs/`, [GLOSSARY.md](./GLOSSARY.md), and this root `AGENTS.md` as the single source of truth; do not invent undefined requirements, schemas, or APIs, and ask if requirements conflict.
- Keep `AGENTS.md` at the project root only (never create `docs/AGENTS.md`).
- After implementation changes, update affected `docs/*.md` files (and this `AGENTS.md` if commands, conventions, or architecture notes changed).

## Architecture Notes
- **Key Directories:**
  - `apps/api/src/modules/`: Modular Express backend (`identity`, `work-items`, `notifications`) with `server` (HTTP) and `worker` (BullMQ/outbox) entrypoints.
  - `apps/web/src/features/`: Next.js frontend routed under `/w/[workspaceSlug]/*` and proxying `/api/*` same-origin to `apps/api`.
  - `packages/contracts/`: Shared Zod schemas, RFC 9457 (`application/problem+json`) error contracts, and OpenAPI 3.1 generator.
  - `packages/ui/`: Accessible Radix UI + Tailwind CSS primitives.
  - `packages/config/`: Shared strict `tsconfig`, ESLint, and Prettier config.
  - `db/migrations/` & `db/seeds/`: Plain SQL migrations and synthetic multi-workspace seed fixtures.
  - `infra/docker/` & `infra/terraform/`: Local Docker Compose stack and modular AWS ECS Fargate Terraform configuration (`infra/kubernetes/` is deferred beyond the 90-day roadmap).
  - `tests/e2e/`, `tests/security/`, `tests/load/`: Playwright E2E/keyboard journeys, negative security isolation tests, and `k6` load baselines.
- **Important Constraints & Gotchas:**
  - **Tenant Isolation:** Every tenant table requires `workspace_id` and enforces composite foreign keys `(workspace_id, entity_id)` in PostgreSQL (no RLS `SET LOCAL`; see [ADR-0005](./docs/adr/0005-explicit-workspace-scoping-and-composite-fks.md)). Active workspace is carried in the URL (`/w/[workspaceSlug]` and `/api/workspaces/:workspaceId/...`), never in mutable session state.
  - **Auth & Sessions:** Server-side opaque sessions stored hashed (`SHA-256`) in PostgreSQL, delivered via `HttpOnly`, `SameSite=Lax` cookies behind same-origin `/api/*` routing with CSRF Origin checks ([ADR-0003](./docs/adr/0003-server-sessions-and-same-origin-proxy.md)).
  - **Atomic Approvals & Concurrency:** All `Work Item` and `Approval` mutations require optimistic concurrency (`version`), forbid physical deletion (use `status = 'cancelled'`), forbid self-approval (`requester_id != actor_user_id`), enforce Last-Owner Guard on workspaces, and write `audit_entries` + `outbox_events` (`idempotency_key`) in the same PostgreSQL transaction ([ADR-0004](./docs/adr/0004-transactional-outbox-for-notifications.md)).
