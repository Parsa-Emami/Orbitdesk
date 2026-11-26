# Changelog

All notable changes to Orbitdesk are documented in this file.

## [Unreleased]

### Added
- Approval panel on the Work Item detail page: `Request Approval` with an optional `Approver` selector (requester excluded), a `Pending` badge and requester/approver summary while `in_review`, and `Approve` / `Request Changes` / `Reject` decisions with a rationale that is required client-side for the last two; decisions merge the returned `Approval` and `Audit Entry` into the page, `409`/`403` responses surface a `role="alert"` with `Reload latest state`, and requesters see disabled controls explaining that they cannot approve their own Work Item.
- Workspace search on the Work Items queue: a `300ms`-debounced `type="search"` input that syncs the active query to `?q=` (shallow `history.replaceState`, no route refetch) and calls `GET /api/workspaces/:workspaceId/work-items?q=`, announces *"Searching work items..."* through the existing polite `role="status"` region, and renders a distinct *"No work items found matching your search query."* state with a `Clear search` action.
- Gated Scalar interactive API reference at `GET /api/docs` (`@scalar/express-api-reference`), mounted only when `ENABLE_API_DOCS=true` (dev/test default; off in production) and backed by `/api/openapi.json`; the route carries its own CSP while every other API route keeps the strict `helmet` defaults.
- OpenAPI 3.1 document generated from the `packages/contracts` Zod schemas (`createOpenApiDocument()` in `packages/contracts/src/openapi.ts`) with named DTO components, the `sessionCookie` security scheme, RFC 9457 `application/problem+json` error responses on every operation, and all Phase 1/Phase 2 routes; it is served publicly at `GET /api/openapi.json`. `docs/API.md` now also documents `GET`/`DELETE /api/workspaces/:workspaceId/invitations`.
- `POST /api/workspaces/:workspaceId/work-items/:workItemId/submit-approval`, which atomically transitions an `open`/`in_progress` work item to `in_review` (`version + 1`), creates one `pending` approval, writes an `approval.submitted` audit entry, and enqueues `approval.submitted` outbox events for the designated approver or the workspace `Owner`/`Admin` members (requester excluded). Generic `PATCH` mutations on `in_review` items now return `409 WORK_ITEM_IN_REVIEW_LOCKED`, and both transition tables no longer advertise `cancelled` from `in_review`.
- `0005_approvals.sql` migration defining `approvals` with `UNIQUE (workspace_id, id)`, a composite `work_items` foreign key, the `approvals_one_pending_per_work_item_idx` partial unique index, and a pending-dashboard index, plus Kysely `approvals` types and Approval Zod contracts (`submitApprovalBodySchema`, `decideApprovalBodySchema`, and the `approvals` array in the work item detail response).
- Workspace-scoped Notifications API (`GET`, `POST .../read`, `POST .../read-all`) and transactional `invitation.created` outbox events for email-only invitation delivery.
- Domain vocabulary glossary in [GLOSSARY.md](../GLOSSARY.md) defining canonical terms for `Workspace`, `User`, `Membership`, `Role`, `Invitation`, `Session`, `Work Item`, `Request`, `Task`, `Approval`, `Approver`, `Comment`, `Attachment Metadata`, `Audit Entry`, and `Notification`.
- Architecture Decision Records (`0002` through `0006`) in `docs/adr/` and consolidated [docs/DECISIONS.md](DECISIONS.md) covering Kysely + raw SQL migrations, server-side opaque sessions behind a same-origin proxy, transactional outbox + BullMQ notifications, explicit `workspace_id` scoping with composite foreign keys, and AWS ECS Fargate staging.
- Production documentation suite under `docs/` (`PRD.md`, `DESIGN_SYSTEM.md`, `ARCHITECTURE.md`, `UX_FLOWS.md`, `DATABASE.md`, `API.md`, `SECURITY.md`, `CODE_STYLE.md`, `TESTING.md`, `ENVIRONMENT.md`, `ERROR_HANDLING.md`, `DEPLOYMENT.md`, `OBSERVABILITY.md`, `DECISIONS.md`, `ROADMAP.md`, `CHANGELOG.md`) and updated root [AGENTS.md](../AGENTS.md).

### Changed
- Moved root `ROADMAP.md` to [docs/ROADMAP.md](ROADMAP.md), expanded with `NOW` (30-day), `NEXT` (60-day), `LATER` (90-day), and `DEFERRED` milestone breakdowns, and updated repository README links.

## [0.0.1] - 2026-11-20

### Added
- Initial repository scaffold, directory tree guides (`apps/`, `packages/`, `db/`, `infra/`, `tests/`), initial architecture overview, and foundational ADR ([`docs/adr/0001-foundation.md`](adr/0001-foundation.md)).
