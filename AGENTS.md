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
- **Drills:** `npm run drill:restore`, `npm run drill:rollback`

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
- **Knowledge Graph (Graphify):** When `graphify-out/graph.json` exists in the project, use Graphify first (check [graphify-out/GRAPH_REPORT.md](./graphify-out/GRAPH_REPORT.md) or query `graphify-out/graph.json` via `/graphify query`) to explore codebase structure, module boundaries, and cross-document relationships before falling back to broad file searches.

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

## Vendored Project Skills (`.agents/skills/`)

| Skill | Path | Role in Orbitdesk |
| --- | --- | --- |
| `context-engineering` | `.agents/skills/context-engineering/SKILL.md` | Curates selective context loading (`AGENTS.md` → targeted `docs/*.md` → module files) to prevent context rot. |
| `codebase-design` | `.agents/skills/codebase-design/SKILL.md` | Guides deep module design, small public interfaces, and clean testing seams across `apps/api` and `packages/*`. |
| `postgresql` | `.agents/skills/postgresql/SKILL.md` | Guides PostgreSQL 16 schema design, data types (`TIMESTAMPTZ`, `TEXT`), manual FK indexes, partial unique indexes, and `TSVECTOR` + `GIN` search in `db/migrations/`. |
| `zod-validation-expert` | `.agents/skills/zod-validation-expert/SKILL.md` | Guides runtime Zod schemas, inferred TypeScript types, RFC 9457 error formatting, and env validation in `packages/contracts`. |
| `bullmq-specialist` | `.agents/skills/bullmq-specialist/SKILL.md` | Guides Redis-backed BullMQ queues, outbox relay workers, exponential backoff, graceful shutdown, and idempotent notification jobs in `apps/api/src/modules/notifications`. |
| `api-security-best-practices` | `.agents/skills/api-security-best-practices/SKILL.md` | Guides opaque session handling, live workspace membership predicates, CSRF protection, rate limiting, and `tests/security` negative checks. |
| `nextjs-app-router-patterns` | `.agents/skills/nextjs-app-router-patterns/SKILL.md` | Guides Next.js App Router layouts (`/w/[workspaceSlug]`), route handlers/rewrites (`/api/*`), and error/loading boundaries in `apps/web`. |
| `tailwind-design-system` | `.agents/skills/tailwind-design-system/SKILL.md` | Guides Tailwind CSS design tokens, component variants, and Radix UI primitives in `packages/ui`. |
| `better-accessibility` | `.agents/skills/better-accessibility/SKILL.md` | Enforces WCAG 2.2 AA compliance, keyboard-only navigation, `:focus-visible` rings, focus trapping, and accessible form errors (`aria-invalid`, `aria-describedby`). |
| `tdd` | `.agents/skills/tdd/SKILL.md` | Enforces vertical-slice Red-Green test-driven development at explicit module seams using domain vocabulary from `GLOSSARY.md`. |
| `e2e-testing-patterns` | `.agents/skills/e2e-testing-patterns/SKILL.md` | Guides deterministic Playwright browser journeys, role/alert locators, keyboard checks, and cross-workspace denial tests in `tests/e2e/`. |
| `k6-load-testing` | `.agents/skills/k6-load-testing/SKILL.md` | Guides controlled `k6` load scenarios and SLO threshold assertions (`p(95)<250`, error rate `<0.5%`) in `tests/load/`. |
| `diagnosing-bugs` | `.agents/skills/diagnosing-bugs/SKILL.md` | Enforces building a tight, deterministic red-capable feedback loop before hypothesizing or patching bugs. |
| `docker-compose` | `.agents/skills/docker-compose/SKILL.md` | Guides local multi-container setup (`postgres:16-alpine`, `redis:7-alpine`, OTel profile) in `infra/docker/docker-compose.yml`. |
| `terraform-aws-modules` | `.agents/skills/terraform-aws-modules/SKILL.md` | Guides modular AWS Terraform layout (`infra/terraform/modules/` + `envs/staging/`) and S3 remote state locking. |
| `aws-ecs-fargate` | `.agents/skills/aws-ecs-fargate/SKILL.md` | Guides AWS ECS Fargate task definitions (`web`, `api`, `worker`), ALB path routing (`/api/*`), and immutable image rollbacks. |
| `opentelemetry` | `.agents/skills/opentelemetry/SKILL.md` | Guides OpenTelemetry Node SDK, OTLP/HTTP export, and trace/log correlation (`traceId`, `requestId`, `workspaceId`). |
| `clean-code-guard` | `.agents/skills/clean-code-guard/SKILL.md` | Post-implementation guard pass checking SOLID/DRY/KISS/YAGNI and 15 LLM-specific code failure modes. |
| `verification-before-completion` | `.agents/skills/verification-before-completion/SKILL.md` | Mandatory gate requiring fresh command execution evidence (`test`, `lint`, `typecheck`, `build`) before claiming work is complete. |

## Task-to-Skill Decision Matrix

| Task Category | Primary Skills to Load | Companion Project Docs |
| --- | --- | --- |
| **Planning & Module Design** | `context-engineering`, `codebase-design` | `GLOSSARY.md`, `docs/ARCHITECTURE.md`, `docs/DECISIONS.md` |
| **Database Schema & Migrations** | `postgresql`, `codebase-design` | `docs/DATABASE.md`, `docs/adr/0002-*.md`, `docs/adr/0005-*.md` |
| **Contracts & API Endpoints** | `zod-validation-expert`, `api-security-best-practices`, `codebase-design` | `docs/API.md`, `docs/SECURITY.md`, `docs/ERROR_HANDLING.md` |
| **Background Jobs & Notifications** | `bullmq-specialist`, `postgresql` | `docs/ARCHITECTURE.md`, `docs/adr/0004-*.md` |
| **Frontend UI & Accessibility** | `nextjs-app-router-patterns`, `tailwind-design-system`, `better-accessibility` | `docs/DESIGN_SYSTEM.md`, `docs/UX_FLOWS.md` |
| **Implementation (Feature / Fix)** | `tdd`, `clean-code-guard`, `verification-before-completion` | `docs/CODE_STYLE.md`, `docs/PRD.md` |
| **Debugging & Failures** | `diagnosing-bugs`, `verification-before-completion` | `docs/ERROR_HANDLING.md`, `docs/OBSERVABILITY.md` |
| **Testing (Unit / E2E / Security / Load)** | `tdd`, `e2e-testing-patterns`, `api-security-best-practices`, `k6-load-testing` | `docs/TESTING.md`, `docs/SECURITY.md` |
| **Docker, Cloud Staging & Observability** | `docker-compose`, `terraform-aws-modules`, `aws-ecs-fargate`, `opentelemetry` | `docs/DEPLOYMENT.md`, `docs/ENVIRONMENT.md`, `docs/OBSERVABILITY.md` |
| **Code Review & Quality Gate** | `clean-code-guard`, `better-accessibility`, `verification-before-completion` | `docs/CODE_STYLE.md`, `docs/SECURITY.md` |

## Skill Precedence & Progressive Disclosure
1. **Progressive Disclosure (Mandatory):** Do **not** preload all 19 skill files at session start. Consult the table above and read a skill's `SKILL.md` (and its referenced sub-files) **only** when starting a task that matches its domain.
2. **Precedence Hierarchy:**
   - **Level 1 (Highest):** Project-specific invariants in `AGENTS.md`, `GLOSSARY.md`, `docs/DECISIONS.md` (`docs/adr/0001..0006.md`), and `docs/*.md` always override generic examples inside vendored skills. (For example, follow [ADR-0002](./docs/adr/0002-kysely-and-sql-migrations.md) Kysely + raw SQL and [ADR-0005](./docs/adr/0005-explicit-workspace-scoping-and-composite-fks.md) explicit `workspace_id` + composite FKs even if a general skill mentions Prisma, JWTs, or RLS.)
   - **Level 2:** Domain-specific specialist skills (`better-accessibility` over `tailwind-design-system` on WCAG/focus/ARIA rules; `api-security-best-practices` over general backend patterns on auth/session/tenant checks; `tdd` over general testing skills on unit/integration seams).
   - **Level 3:** Cross-cutting quality gates (`clean-code-guard` and `verification-before-completion`) apply before finalizing any implementation or review turn.

## AI Reliability, Anti-Hallucination & Anti-Slop Guardrails
- **Architecture Check First:** Before editing or creating code, verify module boundaries in `docs/ARCHITECTURE.md`, schema rules in `docs/DATABASE.md`, and domain terms in `GLOSSARY.md`.
- **Zero Hallucinated Packages or APIs:** Only import packages present in `package.json` (or explicitly approved for installation) and verify TypeScript signatures via `npm run typecheck`.
- **No Silent Error Swallowing or Fake Passes:** Never catch-and-ignore errors, hardcode fixture responses to make tests pass, or bypass tenant/version checks (`clean-code-guard`).
- **No Speculative Overengineering (YAGNI):** Implement only what the active milestone in `docs/ROADMAP.md` and `docs/PRD.md` requires; introduce a seam only when two real adapters or an agreed test seam exist (`codebase-design`).
- **Evidence Before Completion Claims:** Always run the relevant verification commands (`npm test`, `npm run lint`, `npm run typecheck`, `npm run build`) and inspect the actual exit code and output before claiming any task is complete (`verification-before-completion`).
