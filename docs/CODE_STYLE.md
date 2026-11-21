# Code Style & Conventions

## 1. General Principles
- Keep modules deep and boundaries explicit: complex business rules (`identity`, `work-items`, `notifications`) live behind clean service interfaces while HTTP handlers stay thin.
- Keep changes focused and minimal; avoid premature abstractions or unrelated refactors.
- Never duplicate request/response types between `apps/web` and `apps/api`; import shared schemas and inferred types from `packages/contracts`.
- Reuse accessible UI primitives from `packages/ui` before creating feature-specific components in `apps/web`.

## 2. Naming & Structure
- **Files / Folders:**
  - Directories and non-component TypeScript files: `kebab-case` (e.g., `work-items.service.ts`, `submit-approval.schema.ts`, `outbox-relay.worker.ts`).
  - React components in `packages/ui` and `apps/web`: `PascalCase.tsx` (or `kebab-case.tsx` matching Next.js App Router conventions `page.tsx`, `layout.tsx`, `error.tsx`, `loading.tsx`).
  - SQL migrations in `db/migrations/`: sequential prefix `0001_initial_schema.sql`, `0002_approvals_and_outbox.sql`.
- **Components / Types / Interfaces / Zod Schemas:**
  - Types & React Components: `PascalCase` (`WorkItem`, `ApprovalDecision`, `WorkspaceRole`).
  - Zod schemas: ` camelCase` with `Schema` suffix (`createWorkItemSchema`, `decideApprovalSchema`).
- **Functions / Variables / Constants:**
  - Functions & variables: `camelCase` (`submitWorkItemForApproval`, `activeWorkspaceId`).
  - Module-level immutable constants: `UPPER_SNAKE_CASE` (`SESSION_TTL_DAYS`, `MAX_ATTACHMENT_BYTES`).
- **Database Fields / API Routes:**
  - PostgreSQL tables and columns: `snake_case` (`work_items`, `workspace_id`, `requester_id`).
  - JSON payloads & query params in `packages/contracts`: `camelCase` (`workspaceId`, `workItemId`, `requesterId`).
  - API routes: plural `kebab-case` resource nouns (`/api/workspaces/:workspaceId/work-items/:workItemId/submit-approval`).
- **Imports & Module Boundaries:**
  - Use workspace package names (`@orbitdesk/contracts`, `@orbitdesk/ui`, `@orbitdesk/config`) across workspaces.
  - `apps/web` must never import from `apps/api`.
  - `packages/contracts` and `packages/ui` must never import from `apps/*`.
  - Always use canonical domain terminology from [GLOSSARY.md](../GLOSSARY.md) in identifiers (`WorkItem`, `Request`, `Task`, `Approval`, `Approver`, `Membership`, `Invitation`, `AuditEntry`, `Notification`).

## 3. Error Handling, Logging & Comments
- **Error Handling:**
  - Throw typed domain/application errors (e.g., `AppError` with `code`, `status`, `title`, `detail`) inside `apps/api` services and translate them in a single central Express error middleware into RFC 9457 (`application/problem+json`).
  - Never swallow errors silently or return raw `500` strings/HTML.
- **Logging:**
  - Use structured JSON logger (e.g., `pino`) in `apps/api` (`server` and `worker`), binding `requestId`, `traceId`, `workspaceId`, and `actorUserId` on request/job context.
  - Do not use `console.log` in production application code.
- **Comments:**
  - Explain *why* (invariants, concurrency locks, security guardrails, ADR references), not *what* the code obviously does.

## 4. Tooling
- **TypeScript:** Strict mode (`"strict": true`, `"noUncheckedIndexedAccess": true`, `"exactOptionalPropertyTypes": true`) shared via `packages/config/tsconfig.base.json`.
- **Linter:** ESLint (flat config in `packages/config`) enforcing TypeScript strictness, import boundaries, and `eslint-plugin-jsx-a11y` on `apps/web` and `packages/ui`.
- **Formatter:** Prettier + `.editorconfig` (`UTF-8`, `LF`, `2` spaces, final newline).
