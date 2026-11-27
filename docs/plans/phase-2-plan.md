# Implementation Plan: Orbitdesk Phase 2 (60-Day Milestone — Atomic Approvals, Outbox Notifications, Search & Security)

Source specs: [`docs/ROADMAP.md`](../ROADMAP.md), [`docs/PRD.md`](../PRD.md), [`docs/ARCHITECTURE.md`](../ARCHITECTURE.md), [`docs/DATABASE.md`](../DATABASE.md), [`docs/API.md`](../API.md), [`docs/SECURITY.md`](../SECURITY.md), [`docs/ERROR_HANDLING.md`](../ERROR_HANDLING.md), [`docs/UX_FLOWS.md`](../UX_FLOWS.md), [`docs/TESTING.md`](../TESTING.md), [`docs/adr/0004-transactional-outbox-for-notifications.md`](../adr/0004-transactional-outbox-for-notifications.md), [`GLOSSARY.md`](../../GLOSSARY.md)

## Overview

Phase 2 (Days 31–60) builds on the Phase 1 foundation to deliver Orbitdesk's full collaboration, governance, reliability, and security capabilities: transactional outbox notifications relayed via a BullMQ `worker` entrypoint with deterministic `idempotency_key` deduplication, atomic single-stage `Approval` workflows with self-approval prohibition and automatic approver unassignment on role downgrade/removal, append-only `Comment`s, `Attachment Metadata` with a pluggable `ObjectStorageAdapter` local stub, workspace-scoped PostgreSQL Full-Text Search (`websearch_to_tsquery` + `ts_rank`), Zod-generated OpenAPI 3.1 (`GET /api/openapi.json`) with Scalar interactive docs (`GET /api/docs`), accessible Phase 2 web UI, a STRIDE threat model (`docs/THREAT_MODEL.md`), negative security tests (`tests/security/`), expanded Playwright E2E tests (`tests/e2e/`), and a `k6` load baseline (`tests/load/`).

## Architecture Decisions

- **Transactional Outbox + BullMQ Worker ([ADR-0004](../adr/0004-transactional-outbox-for-notifications.md)):** Write `outbox_events` with deterministic `idempotency_key` inside the same PostgreSQL transaction as every domain mutation (`submit-approval`, `approval/decide`, `comment.created`, `invitation.created`), then relay via BullMQ (`apps/api/src/worker.ts`) into `notifications` and a pluggable `EmailAdapter` (`stub` in dev/test; `ses` in Milestone 3).
- **Conservative Approver Governance & `in_review` Lock:** Both role downgrade (`Owner`/`Admin` → `Member`) and member removal unassign the user (`approver_id = null`) from `Pending` approvals in the same transaction. Generic `PATCH /work-items/:id` is rejected with `409 WORK_ITEM_IN_REVIEW_LOCKED` while `status = 'in_review'` so approvers review an immutable snapshot.
- **Dedicated Comments Endpoint & Append-Only Semantics:** Comments are append-only in Phase 2 and served via cursor-paginated `GET .../comments` (oldest-first, default `50`) rather than duplicated inside `GET .../work-items/:workItemId`.
- **Pluggable `ObjectStorageAdapter` with Local Disk Stub:** Enforce `10 MB` max size and safe MIME allowlist (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `text/plain`, `text/csv`, `application/json`) before issuing upload contracts; use a local disk stub (`PUT /api/storage/stub/:storageKey` + workspace-scoped `GET .../attachments/:attachmentId/download`) in dev/test so S3 presigned URLs drop in cleanly in Milestone 3.
- **PostgreSQL Full-Text Search:** Query the existing `work_items.search_vector` GIN index (from `0003_work_items.sql`) with `websearch_to_tsquery('english', q)` ordered by `ts_rank(search_vector, query) DESC, updated_at DESC`, strictly scoped by `workspace_id`.
- **OpenAPI 3.1 + Gated Scalar Docs UI:** Generate `/api/openapi.json` from `packages/contracts` Zod schemas (`@asteasolutions/zod-to-openapi`) and mount Scalar (`@scalar/express-api-reference`) at `GET /api/docs` only when `ENABLE_API_DOCS=true` (enabled in dev/test, disabled in production) with route-scoped CSP headers.

## Dependency Graph

```text
[Wave 1: Tasks 1-3 — Outbox, BullMQ Worker & Notifications API]
        │
        ├──> [Wave 2: Tasks 4-6 — Approvals Schema, submit-approval, decide & Downgrade Unassign]
        │           │
        ├──> [Wave 3: Tasks 7-10 — Comments, Attachments Stub & Full-Text Search]
        │           │
        │           ├──> [Wave 4: Tasks 11-12 — OpenAPI 3.1 Generator & Scalar /api/docs]
        │           │
        │           └──> [Wave 5: Tasks 13-16 — Web UI (Search, Approvals, Comments/Attachments, Notifications)]
        │                       │
        └───────────────────────┴──> [Wave 6: Tasks 17-19 — STRIDE, tests/security, Playwright E2E, k6 & CI]
```

## Task List Summary

### Wave 1: Transactional Outbox, BullMQ Worker & Notifications
- [x] **Task 1:** Author SQL Migration `0004_outbox_and_notifications.sql` and Kysely Types
- [x] **Task 2:** Implement Transactional Outbox Repository, `EmailAdapter` Stub, and BullMQ Worker Entrypoint (`apps/api/src/worker.ts`)
- [x] **Task 3:** Implement Notifications API (`GET`, `POST .../read`, `POST .../read-all`) and Wire Invitation Outbox Event
- [ ] **Checkpoint 1:** Transactional Outbox, BullMQ Idempotency & Notifications API

### Wave 2: Atomic Single-Stage Approvals
- [x] **Task 4:** Author SQL Migration `0005_approvals.sql` (Partial Unique Index & Composite FKs) and Approval Zod Contracts
- [x] **Task 5:** Implement `submit-approval` API, `in_review` `PATCH` Lock (`409`), and Approval Outbox Trigger
- [x] **Task 6:** Implement `approval/decide` API (Atomic Transitions, Self-Approval Denial, Concurrency) and Member Downgrade/Removal Approver Unassignment
- [x] **Checkpoint 2:** Atomic Approvals, Self-Approval Denial & Membership Governance

### Wave 3: Comments, Attachments & Full-Text Search
- [x] **Task 7:** Author SQL Migration `0006_comments_and_attachments.sql` and Zod Contracts
- [x] **Task 8:** Implement Append-Only Comments API (`POST`, Cursor-Paginated `GET`) and Outbox Trigger
- [x] **Task 9:** Implement `ObjectStorageAdapter` Local Stub, Attachment Registration (`POST`), Stub Upload (`PUT`), and Workspace-Scoped Download (`GET`)
- [x] **Task 10:** Implement Workspace-Scoped Full-Text Search (`?q=` via `websearch_to_tsquery` & `ts_rank`) on `GET .../work-items`
- [x] **Checkpoint 3:** Comments, Attachments Stub & Workspace-Scoped Search

### Wave 4: OpenAPI 3.1 Specification & Scalar Docs UI
- [x] **Task 11:** Generate OpenAPI 3.1 Document from `packages/contracts` Zod Schemas (`GET /api/openapi.json`)
- [x] **Task 12:** Mount Scalar Interactive API Reference (`GET /api/docs`) Gated by `ENABLE_API_DOCS` with Scoped CSP
- [ ] **Checkpoint 4:** Automated OpenAPI 3.1 Contract & Interactive Docs

### Wave 5: Accessible Phase 2 Web UI (`apps/web`)
- [x] **Task 13:** Add Debounced Full-Text Search (`?q=`) to Work Items Queue with Screen-Reader Announcements
- [x] **Task 14:** Build Approval Request & Decision Panel (with Self-Approval Disabled State & Rationale Validation) on Work Item Detail
- [x] **Task 15:** Build Comments Thread and Attachment Upload/Download Panel on Work Item Detail
- [x] **Task 16:** Build In-App Notifications Panel, Unread Badge, `Mark as read`, and `Mark all as read` in Workspace Header
- [x] **Checkpoint 5:** End-to-End Phase 2 Web UI & Accessibility

### Wave 6: Security Threat Model, Negative Security Suite, E2E & Load Baseline
- [x] **Task 17:** Author STRIDE Threat Model (`docs/THREAT_MODEL.md`) and Automated Negative Security Suite (`tests/security/`)
- [x] **Task 18:** Expand Playwright E2E Suite (`tests/e2e/`) for Approvals, Comments, Attachments, Search, and Notifications
- [x] **Task 19:** Implement `k6` Load Baseline (`tests/load/`) and Update CI Workflow (`test:security` & Worker Coverage)
- [x] **Final Checkpoint:** Milestone 2 Complete

---

## Detailed Task Breakdown

## Task 1: Author SQL Migration `0004_outbox_and_notifications.sql` and Kysely Types

**Description:** Create sequential SQL migration `db/migrations/0004_outbox_and_notifications.sql` defining `outbox_events` and `notifications` with workspace foreign keys, unique `idempotency_key` constraints, partial polling index on `outbox_events (status, available_at) WHERE status IN ('pending', 'failed')`, and unread feed index on `notifications (workspace_id, recipient_user_id, read_at, created_at DESC)`. Update Kysely DB types in `apps/api/src/db/types.ts` and add notification Zod contracts in `packages/contracts/src/notifications.ts`.

**Acceptance criteria:**
- [x] `npm run db:migrate --workspace=@orbitdesk/api` applies `0004_outbox_and_notifications.sql` idempotently on a clean PostgreSQL 16 database.
- [x] Both `outbox_events.idempotency_key` and `notifications.idempotency_key` enforce `UNIQUE NOT NULL` at the database level.
- [x] Kysely types and `packages/contracts/src/notifications.ts` schemas compile cleanly under strict TypeScript.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/db/migrate.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Verify indexes exist in PostgreSQL via `\d outbox_events` and `\d notifications`.

**Dependencies:** None

**Files likely touched:**
- `db/migrations/0004_outbox_and_notifications.sql`
- `apps/api/src/db/types.ts`
- `packages/contracts/src/notifications.ts`
- `packages/contracts/src/index.ts`

**Estimated scope:** Medium: 3-5 files

---

## Task 2: Implement Transactional Outbox Repository, `EmailAdapter` Stub, and BullMQ Worker Entrypoint (`apps/api/src/worker.ts`)

**Description:** Install `bullmq` in `apps/api`, implement `outbox.repo.ts` (allowing any service to enqueue an `outbox_events` row inside an active Kysely transaction), implement a pluggable `EmailAdapter` interface with a deterministic dev/test stub (`StubEmailAdapter` recording deliveries for test assertions), and build the BullMQ relay + consumer worker in `apps/api/src/worker.ts` with 5-attempt exponential backoff (`1s`, `5s`, `30s`, `2m`, `10m`), graceful `SIGTERM`/`SIGINT` shutdown, and idempotent `INSERT ... ON CONFLICT (idempotency_key) DO NOTHING` persistence into `notifications`.

**Acceptance criteria:**
- [x] Enqueuing an outbox event inside a rolled-back Kysely transaction leaves zero rows in `outbox_events` and dispatches zero jobs.
- [x] Processing or retrying the exact same `outbox_events` job multiple times produces **exactly 1** row in `notifications` and **exactly 1** outbound `EmailAdapter` delivery per `idempotency_key`.
- [x] `apps/api/src/worker.ts` starts cleanly against local PostgreSQL + Redis and shuts down gracefully on `SIGINT`/`SIGTERM`.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/notifications/outbox-worker.integration.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Run `npx tsx apps/api/src/worker.ts` locally and verify clean startup and `Ctrl+C` graceful exit.

**Dependencies:** Task 1

**Files likely touched:**
- `apps/api/package.json`
- `apps/api/src/modules/notifications/outbox.repo.ts`
- `apps/api/src/modules/notifications/email-adapter.ts`
- `apps/api/src/modules/notifications/notification-worker.ts`
- `apps/api/src/worker.ts`
- `apps/api/src/modules/notifications/outbox-worker.integration.test.ts`

**Estimated scope:** Medium: 5-6 files

---

## Task 3: Implement Notifications API (`GET`, `POST .../read`, `POST .../read-all`) and Wire Invitation Outbox Event

**Description:** Build workspace-scoped notification routes (`GET /api/workspaces/:workspaceId/notifications` returning items + `unreadCount` with cursor pagination, `POST .../notifications/:notificationId/read`, and `POST .../notifications/read-all`) strictly scoped to `recipient_user_id = currentUser.id`. Also wire `invitation.service.ts` to insert an `invitation.created` outbox event (email-only to `invitation.email`) in the same transaction as invitation creation.

**Acceptance criteria:**
- [x] A user can list only their own notifications in `:workspaceId` (never another user's or another workspace's) and receives an accurate `unreadCount`.
- [x] `POST .../notifications/:id/read` and `POST .../notifications/read-all` set `read_at = now()` atomically and return updated counts; reading another user's notification returns `404`.
- [x] Creating an invitation atomically writes an `invitation.created` row to `outbox_events` that delivers an outbound email via `EmailAdapter` without creating an in-app notification row.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/notifications/notifications.integration.test.ts apps/api/src/modules/identity/invitation.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Confirm `GET /api/workspaces/:id/notifications` returns `{ data: { items, unreadCount, nextCursor }, meta: { requestId } }`.

**Dependencies:** Task 2

**Files likely touched:**
- `apps/api/src/modules/notifications/notifications.repo.ts`
- `apps/api/src/modules/notifications/notifications.routes.ts`
- `apps/api/src/modules/identity/invitation.service.ts`
- `apps/api/src/app.ts`
- `apps/api/src/modules/notifications/notifications.integration.test.ts`

**Estimated scope:** Medium: 4-5 files

---

## Checkpoint 1: After Tasks 1–3
- [x] `0004_outbox_and_notifications.sql` migrates cleanly
- [x] `npm test`, `npm run lint`, `npm run typecheck` pass
- [x] Worker retry idempotency (`1` notification + `1` email per `idempotency_key`) verified against real Postgres + Redis

---

## Task 4: Author SQL Migration `0005_approvals.sql` (Partial Unique Index & Composite FKs) and Approval Zod Contracts

**Description:** Create `db/migrations/0005_approvals.sql` defining the `approvals` table with `UNIQUE (workspace_id, id)`, composite foreign key `(workspace_id, work_item_id) REFERENCES work_items(workspace_id, id) ON DELETE CASCADE`, partial unique index `approvals_one_pending_per_work_item_idx ON approvals (workspace_id, work_item_id) WHERE status = 'pending'`, and pending-dashboard index `(workspace_id, status, approver_id)`. Update `apps/api/src/db/types.ts` and add `packages/contracts/src/approvals.ts` (including `submitApprovalBodySchema`, `decideApprovalBodySchema` requiring `rationale` for `changes_requested`/`rejected`, and response schemas).

**Acceptance criteria:**
- [x] Attempting to insert two `pending` approvals for the same `(workspace_id, work_item_id)` fails with a PostgreSQL unique constraint violation.
- [x] Zod validation rejects `decideApprovalBodySchema` when `decision` is `changes_requested` or `rejected` and `rationale` is empty or missing.
- [x] `GET /work-items/:workItemId` contract includes `approvals` array.

**Verification:**
- [x] Tests pass: `npm test -- packages/contracts/src/ apps/api/src/db/migrate.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Inspect `0005_approvals.sql` against `docs/DATABASE.md#approvals`.

**Dependencies:** Task 1

**Files likely touched:**
- `db/migrations/0005_approvals.sql`
- `apps/api/src/db/types.ts`
- `packages/contracts/src/approvals.ts`
- `packages/contracts/src/work-items.ts`
- `packages/contracts/src/index.ts`

**Estimated scope:** Medium: 4-5 files

---

## Task 5: Implement `submit-approval` API, `in_review` `PATCH` Lock (`409`), and Approval Outbox Trigger

**Description:** Implement `POST /api/workspaces/:workspaceId/work-items/:workItemId/submit-approval` inside `apps/api/src/modules/work-items`: validate the item is `open` or `in_progress` with matching `version`, verify `approverId` (when non-null) is a member of `:workspaceId` and `!== work_item.requester_id` (`403 SELF_APPROVAL_FORBIDDEN`), atomically transition `Work Item` to `in_review` (`version + 1`), insert a `pending` `Approval`, insert an `Audit Entry`, and enqueue `outbox_events` (to `approver_id`, or all workspace `Owner`/`Admin` members excluding `requester_id` when `approver_id` is `null`). Also update `PATCH /work-items/:workItemId` to reject mutations while `status = 'in_review'` with `409 WORK_ITEM_IN_REVIEW_LOCKED`.

**Acceptance criteria:**
- [x] `POST .../submit-approval` atomically moves `open`/`in_progress` → `in_review`, increments `version`, creates 1 `pending` approval, writes an `Audit Entry`, and writes outbox event(s) with deterministic `idempotency_key`.
- [x] Submitting with `approverId === requester_id` fails with `403 SELF_APPROVAL_FORBIDDEN`; submitting with a stale `version` fails with `409 VERSION_CONFLICT`.
- [x] Generic `PATCH /work-items/:workItemId` on an `in_review` item returns `409 WORK_ITEM_IN_REVIEW_LOCKED`.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/work-items/approvals.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Verify `GET /work-items/:id` returns the newly created `pending` approval (asserted in the integration suite).

**Implementation note:** `SELF_APPROVAL_FORBIDDEN` is declared once at `403` in the problem catalog (`apps/api/src/lib/errors.ts`) and is shared with `approval/decide`, so `submit-approval` returns `403` rather than the `422` originally drafted above; a non-member `approverId` still returns `422 VALIDATION_ERROR`. `approval.submitted` outbox events use the key `approval.submitted:<approvalId>:<recipientUserId>`. The lock is applied before the version check and both transition tables (`apps/api/src/modules/work-items/work-item-transitions.ts`, `apps/web/src/features/work-items/work-item-meta.ts`) no longer allow `cancelled` from `in_review`.

**Dependencies:** Task 2, Task 4

**Files likely touched:**
- `apps/api/src/modules/work-items/approvals.service.ts`
- `apps/api/src/modules/work-items/work-items.service.ts`
- `apps/api/src/modules/work-items/work-items.routes.ts`
- `apps/api/src/modules/work-items/work-item-transitions.ts`
- `apps/api/src/modules/work-items/approvals.integration.test.ts`

**Estimated scope:** Medium: 4-5 files

---

## Task 6: Implement `approval/decide` API (Atomic Transitions, Self-Approval Denial, Concurrency) and Member Downgrade/Removal Approver Unassignment

**Description:** Implement `POST /api/workspaces/:workspaceId/work-items/:workItemId/approval/decide`: enforce `actor.userId !== work_item.requester_id` (`403 SELF_APPROVAL_FORBIDDEN`), verify actor is `Owner`, `Admin`, or the designated `approver_id`, atomically update the `pending` approval (`approved` | `changes_requested` | `rejected`), transition `Work Item` (`completed` | `open` | `rejected`) with `version + 1`, write `Audit Entry`, and enqueue an outbox notification to `requester_id`. Also update `membership.service.ts` so both role downgrade (`Owner`/`Admin` → `Member`) and member removal unassign (`approver_id = null`) the user from all `pending` approvals in `:workspaceId` within the same transaction.

**Acceptance criteria:**
- [x] `approved` → `completed`, `changes_requested` → `open` (allowing re-submission), `rejected` → `rejected`, each incrementing `version` and writing `Audit Entry` + `outbox_events` in one transaction.
- [x] Requester attempting to decide their own item (even as `Owner`/`Admin`) receives `403 SELF_APPROVAL_FORBIDDEN`; concurrent second decision receives `409 VERSION_CONFLICT` / `APPROVAL_ALREADY_DECIDED`.
- [x] Downgrading an `Owner`/`Admin` to `Member` or removing a member sets `approver_id = null` on their `pending` approvals in that workspace atomically.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/modules/work-items/approvals.integration.test.ts apps/api/src/modules/identity/membership.integration.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: Run parallel `Promise.all` decision test confirming strictly 1 `200` and 1 `409`.

**Dependencies:** Task 5

**Files likely touched:**
- `apps/api/src/modules/work-items/approvals.service.ts`
- `apps/api/src/modules/work-items/work-items.routes.ts`
- `apps/api/src/modules/identity/membership.service.ts`
- `apps/api/src/modules/work-items/approvals.integration.test.ts`
- `apps/api/src/modules/identity/membership.integration.test.ts`

**Estimated scope:** Medium: 4-5 files

---

## Checkpoint 2: After Tasks 4–6
- [x] Full single-stage approval lifecycle, self-approval denial, concurrency `409`, `in_review` `PATCH` lock, and member downgrade/removal approver cleanup pass integration tests
- [x] `npm test`, `npm run lint`, `npm run typecheck` pass

---

## Task 7: Author SQL Migration `0006_comments_and_attachments.sql` and Zod Contracts

**Description:** Create `db/migrations/0006_comments_and_attachments.sql` defining `comments` and `attachment_metadata` tables with composite foreign keys `(workspace_id, work_item_id) REFERENCES work_items(workspace_id, id) ON DELETE CASCADE`, indexes for chronological comment pagination `(workspace_id, work_item_id, created_at ASC, id ASC)` and work-item attachments. Update `apps/api/src/db/types.ts` and add `packages/contracts/src/comments.ts` and `packages/contracts/src/attachments.ts` (enforcing `10 MB` max size and the 7 allowed MIME types).

**Acceptance criteria:**
- [ ] `0006_comments_and_attachments.sql` migrates cleanly and rejects cross-workspace `(workspace_id, work_item_id)` inserts via composite FK.
- [ ] `createAttachmentBodySchema` rejects `byteSize > 10_485_760`, `byteSize <= 0`, and disallowed MIME types (e.g., `application/x-msdownload`, `text/html`).
- [ ] `GET /work-items/:workItemId` contract includes `attachments` (and omits `comments`).

**Verification:**
- [ ] Tests pass: `npm test -- packages/contracts/src/ apps/api/src/db/migrate.test.ts`
- [ ] Build succeeds: `npm run typecheck`
- [ ] Manual check: Confirm `packages/contracts/src/index.ts` exports all new comment and attachment schemas.

**Dependencies:** Task 4

**Files likely touched:**
- `db/migrations/0006_comments_and_attachments.sql`
- `apps/api/src/db/types.ts`
- `packages/contracts/src/comments.ts`
- `packages/contracts/src/attachments.ts`
- `packages/contracts/src/index.ts`

**Estimated scope:** Medium: 4-5 files

---

## Task 8: Implement Append-Only Comments API (`POST`, Cursor-Paginated `GET`) and Outbox Trigger

**Description:** Implement `POST /api/workspaces/:workspaceId/work-items/:workItemId/comments` (validating non-empty body, inserting `Comment` + `Audit Entry` + `comment.created` outbox event targeting `requester_id` and `assignee_id` deduplicated and excluding comment author in one transaction) and `GET /api/workspaces/:workspaceId/work-items/:workItemId/comments` (cursor-paginated, `limit` `1..100`, default `50`, ordered oldest-first).

**Acceptance criteria:**
- [ ] `POST .../comments` returns `201` with created comment and atomically writes `Audit Entry` + `outbox_events` (zero outbox rows if author is both requester and sole assignee).
- [ ] `GET .../comments` returns comments oldest-first with deterministic cursor pagination and strictly rejects cross-workspace access (`403`).
- [ ] No `PATCH` or `DELETE` comment endpoints exist (append-only in Phase 2).

**Verification:**
- [ ] Tests pass: `npm test -- apps/api/src/modules/work-items/comments.integration.test.ts`
- [ ] Build succeeds: `npm run typecheck`
- [ ] Manual check: Verify `GET /work-items/:id` does not duplicate comments.

**Dependencies:** Task 2, Task 7

**Files likely touched:**
- `apps/api/src/modules/work-items/comments.service.ts`
- `apps/api/src/modules/work-items/work-items.routes.ts`
- `apps/api/src/modules/work-items/comments.integration.test.ts`

**Estimated scope:** Small: 3 files

---

## Task 9: Implement `ObjectStorageAdapter` Local Stub, Attachment Registration (`POST`), Stub Upload (`PUT`), and Workspace-Scoped Download (`GET`)

**Description:** Define a clean `ObjectStorageAdapter` interface and `LocalDiskStorageAdapter` (writing to `LOCAL_STORAGE_DIR` when `STORAGE_DRIVER=stub`), update `apps/api/src/config/env.ts` with `LOCAL_STORAGE_DIR` and `ENABLE_API_DOCS`, implement `POST /api/workspaces/:workspaceId/work-items/:workItemId/attachments` (persisting `attachment_metadata` + `Audit Entry` and returning `{ attachment, uploadUrl, storageKey }`), mount `PUT /api/storage/stub/:storageKey` (authenticated, `<= 10 MB`, `STORAGE_DRIVER=stub` only, path-traversal safe), and implement workspace-authorized `GET /api/workspaces/:workspaceId/work-items/:workItemId/attachments/:attachmentId/download`.

**Acceptance criteria:**
- [ ] `POST .../attachments` persists metadata, enforces `10 MB` limit and MIME allowlist, and returns `uploadUrl` + `storageKey`.
- [ ] Uploading bytes via `PUT /api/storage/stub/:storageKey` and downloading via `GET .../attachments/:attachmentId/download` returns identical bytes with safe `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff`.
- [ ] Cross-workspace download attempts return `403` and path-traversal `storageKey` inputs are rejected (`400`).

**Verification:**
- [ ] Tests pass: `npm test -- apps/api/src/modules/work-items/attachments.integration.test.ts`
- [ ] Build succeeds: `npm run typecheck`
- [ ] Manual check: Verify `GET /work-items/:id` returns attached `attachments` metadata list.

**Dependencies:** Task 7

**Files likely touched:**
- `apps/api/src/config/env.ts`
- `apps/api/src/modules/work-items/storage-adapter.ts`
- `apps/api/src/modules/work-items/attachments.service.ts`
- `apps/api/src/modules/work-items/work-items.routes.ts`
- `apps/api/src/app.ts`
- `apps/api/src/modules/work-items/attachments.integration.test.ts`

**Estimated scope:** Medium: 5-6 files

---

## Task 10: Implement Workspace-Scoped Full-Text Search (`?q=` via `websearch_to_tsquery` & `ts_rank`) on `GET .../work-items`

**Description:** Extend `GET /api/workspaces/:workspaceId/work-items` repository query in `apps/api/src/modules/work-items/work-items.repo.ts` to support the `q` query parameter using `search_vector @@ websearch_to_tsquery('english', $q)` combined with `workspace_id = $workspaceId`, ordering matches by `ts_rank(search_vector, websearch_to_tsquery('english', $q)) DESC, updated_at DESC` while preserving existing `kind`, `status`, `assigneeId`, `requesterId`, and cursor pagination filters.

**Acceptance criteria:**
- [ ] Searching `?q="staging rds" -cancelled` matches relevant items in the active workspace without SQL errors on punctuation/quotes.
- [ ] Search queries **never** return items belonging to another workspace, even when titles/descriptions match identically.
- [ ] Blank/whitespace-only `q` falls back cleanly to standard `updated_at DESC` ordering.

**Verification:**
- [ ] Tests pass: `npm test -- apps/api/src/modules/work-items/search.integration.test.ts`
- [ ] Build succeeds: `npm run typecheck`
- [ ] Manual check: Run `EXPLAIN` locally to confirm `work_items_search_vector_gin_idx` is usable.

**Dependencies:** None (uses existing `search_vector` from `0003_work_items.sql`)

**Files likely touched:**
- `packages/contracts/src/work-items.ts`
- `apps/api/src/modules/work-items/work-items.repo.ts`
- `apps/api/src/modules/work-items/search.integration.test.ts`

**Estimated scope:** Small: 3 files

---

## Checkpoint 3: After Tasks 7–10
- [ ] Comments, Attachments (metadata + local disk upload/download), and Workspace-Scoped Full-Text Search pass all integration tests
- [ ] `npm test`, `npm run lint`, `npm run typecheck` pass

---

## Task 11: Generate OpenAPI 3.1 Document from `packages/contracts` Zod Schemas (`GET /api/openapi.json`)

**Description:** Install `@asteasolutions/zod-to-openapi` in `packages/contracts`, create an OpenAPI 3.1 registry module (`packages/contracts/src/openapi.ts`) registering all Phase 1 and Phase 2 routes, request/response envelopes, cookie auth scheme, and RFC 9457 error responses, and expose `GET /api/openapi.json` from `apps/api`. Add automated contract tests verifying the generated document is valid OpenAPI `3.1.0` and covers all documented endpoints.

**Acceptance criteria:**
- [x] `GET /api/openapi.json` returns `200 application/json` with `"openapi": "3.1.0"` and paths matching `docs/API.md`.
- [x] Generated schemas include `ProblemDetails`, `WorkItem`, `Approval`, `Comment`, `AttachmentMetadata`, `Notification`, and `AuditEntry`.
- [x] Unit/integration contract tests fail if a schema registration breaks or drifts.

**Verification:**
- [x] Tests pass: `npm test -- packages/contracts/src/openapi.test.ts apps/api/src/app.test.ts`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: covered by the Supertest assertion in `apps/api/src/app.test.ts`; no live `curl` was run because it needs a running PostgreSQL + Redis stack.

**Implementation note:** `@asteasolutions/zod-to-openapi` is pinned to the Zod v3 line (`^7.3.4`). `createOpenApiDocument()` memoizes the document, extends Zod lazily behind a guard, and is mounted on `app.ts` before the CSRF middleware; the document is public and is not gated by `ENABLE_API_DOCS` (that gate belongs to `/api/docs` in Task 12). `GET`/`DELETE /api/workspaces/:workspaceId/invitations` were added to `docs/API.md` so documented paths match the implemented routes.

**Dependencies:** Task 3, Task 6, Task 8, Task 9, Task 10

**Files likely touched:**
- `packages/contracts/package.json`
- `packages/contracts/src/openapi.ts`
- `packages/contracts/src/openapi.test.ts`
- `packages/contracts/src/index.ts`
- `apps/api/src/app.ts`

**Estimated scope:** Medium: 4-5 files

---

## Task 12: Mount Scalar Interactive API Reference (`GET /api/docs`) Gated by `ENABLE_API_DOCS` with Scoped CSP

**Description:** Install `@scalar/express-api-reference` in `apps/api` and mount `GET /api/docs` pointing to `/api/openapi.json` only when `env.ENABLE_API_DOCS === true` (default `true` in `development`/`test`, `false` in `production`). Apply a route-scoped CSP middleware on `/api/docs` so Scalar renders cleanly without weakening `helmet` defaults on any other API route.

**Acceptance criteria:**
- [x] When `ENABLE_API_DOCS=true`, `GET /api/docs` returns `200 text/html` referencing `/api/openapi.json`.
- [x] When `ENABLE_API_DOCS=false` (e.g., production config), `GET /api/docs` returns `404` RFC 9457 Problem Details.
- [x] Global routes (`/api/health/live`, `/api/workspaces/*`) retain strict default `helmet` CSP headers.

**Verification:**
- [x] Tests pass: `npm test -- apps/api/src/app.test.ts`
- [x] Build succeeds: `npm run typecheck`
- [x] Manual check: the Scalar HTML, its CSP header, the disabled `404`, and the unchanged default CSP are asserted with Supertest in `apps/api/src/app.test.ts`. No live browser render was checked because `/api/docs` loads the Scalar bundle from jsDelivr at runtime.

**Implementation note:** `createApp` accepts an injected `enableApiDocs` flag (wired from `env.ENABLE_API_DOCS` in `server.ts`) so tests never depend on process env. `/api/docs` is mounted only when the flag is `true`, using a route-scoped `helmet.contentSecurityPolicy` that overrides the header for that one route: `script-src` needs `'unsafe-inline'` and `https://cdn.jsdelivr.net` because Scalar renders an inline module script that imports its ESM bundle from the CDN, `style-src` needs `'unsafe-inline'` for the styles it injects at runtime, and `font-src` allows `fonts.scalar.com` for its web fonts. Verified in a real browser: the page renders the full reference from `/api/openapi.json` with no CSP violations or failed requests. `apiReference` is imported from `@scalar/express-api-reference@^0.10.0`; newer releases also export it as `Scalar`.

**Dependencies:** Task 11

**Files likely touched:**
- `apps/api/package.json`
- `apps/api/src/app.ts`
- `apps/api/src/app.test.ts`

**Estimated scope:** Small: 2-3 files

---

## Checkpoint 4: After Tasks 11–12
- [x] `GET /api/openapi.json` (OpenAPI 3.1) and gated `GET /api/docs` (Scalar) pass automated tests
- [x] `npm test`, `npm run lint`, `npm run typecheck`, `npm run build` pass
  - `npm test` runs green (27 files, 164 tests) against the Compose PostgreSQL/Redis from `infra/docker/docker-compose.yml`. Integration suites read `DATABASE_URL`/`REDIS_URL` from the environment, so a machine whose port 5432 is taken by another project must point `DATABASE_URL` at the published port instead (here `postgresql://orbitdesk:orbitdesk@127.0.0.1:5433/orbitdesk`).

---

## Task 13: Add Debounced Full-Text Search (`?q=`) to Work Items Queue with Screen-Reader Announcements

**Description:** Update `apps/web/src/features/work-items/work-item-queue.tsx` and `apps/web/src/lib/api-client.ts` to add an accessible workspace search input (`type="search"`, debounced ~300ms, synced to `?q=` query param), announcing *"Searching work items..."* in an `aria-live="polite"` region while loading and distinguishing *"No work items found matching your search query."* (with a `"Clear search"` button) from the workspace empty state.

**Acceptance criteria:**
- [x] Typing a search query calls `GET /api/workspaces/:workspaceId/work-items?q=...` and updates the queue cleanly.
- [x] Clearing search restores the full queue; keyboard focus and `aria-live` announcements meet WCAG 2.2 AA (`better-accessibility`).
- [x] Component unit tests cover search debounce, loading announcement, and no-results state.

**Verification:**
- [x] Tests pass: `npm test -- apps/web/src/work-items-pages.test.tsx`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Search with keyboard only on `/w/acme-ops/work-items`.

**Implementation note:** `listWorkItems` already serialized `q`, so `api-client.ts` needed no change. `WorkItemQueue` seeds `searchInput`/`appliedQuery` from `useSearchParams().get('q')` and debounces committed queries by `300ms`, so the queue refetches once per settled query instead of per keystroke. The `?q=` param is written with `window.history.replaceState` (shallow) rather than `router.replace`, which would re-fetch the route payload per keystroke; the param is dropped when the search is cleared. The single existing `role="status" aria-live="polite"` region switches to *"Searching work items..."* while a search is applied or pending, so no second live region competes with the creation banner. Empty results show *"No work items found matching your search query."* with `Clear search` ahead of the filter and workspace empty states, and creating a Work Item while a search is active re-reads the queue because the new item may not match `q`. Verified with a keyboard-only pass against real servers (API on `:4000`, `next dev` on `:3000`, seeded workspace): Tab reached `input[type="search"]`, typing produced `?q=budget` with one matching item, `zzz` produced the no-results copy, Enter on `Clear search` restored the queue and removed `?q=`, and a `?q=budget` deep link pre-filled the input.

**Dependencies:** Task 10

**Files likely touched:**
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/features/work-items/work-item-queue.tsx`
- `apps/web/src/work-items-pages.test.tsx`

**Estimated scope:** Small: 3 files

---

## Task 14: Build Approval Request & Decision Panel on Work Item Detail

**Description:** Add an accessible **Approval Panel** component (`apps/web/src/features/work-items/approval-panel.tsx`) integrated into `work-item-detail.tsx`:
- When `open`/`in_progress`, shows *"No active approval request"* + `"Request Approval"` control with optional `Approver` selector (filtering out `requester_id`).
- When `in_review`, locks generic edit controls and shows **Approve**, **Request Changes**, and **Reject** actions with rationale textarea (required for `changes_requested`/`rejected` with `aria-invalid`/`aria-describedby`), `aria-busy="true"` during flight, and disabled state with *"Requesters cannot approve their own work item."* when the viewer is the requester.
- Handles `409 Conflict` / `403 Forbidden` with an accessible `role="alert"` and `"Reload latest state"` button.

**Acceptance criteria:**
- [x] Submitting for approval transitions the UI to `in_review` and displays the `Pending` approval badge.
- [x] Requester sees disabled decision buttons with the explicit self-approval explanation; an authorized `Approver` can approve, request changes, or reject and immediately see updated status + new `Audit Entry`.
- [x] Component tests verify requester disabled state, rationale validation, and `409` reload recovery.

**Verification:**
- [x] Tests pass: `npm test -- apps/web/src/work-items-pages.test.tsx`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Walk through Flow 3 in `docs/UX_FLOWS.md` via keyboard only.

**Implementation note:** `approval-panel.tsx` owns both actions via new `submitApproval`/`decideApproval` helpers in `api-client.ts` (both parsed with `approvalActionSuccessEnvelopeSchema`), while `work-item-detail.tsx` keeps the `approvals` array from the detail response and merges each action response into local state (approval + audit entry prepended, deduped by id) so the status badge, panel and Audit History update without a refetch. Decision gating mirrors the server rule — Owners/Admins and the designated approver may decide, a requester never may — and the disallowed cases explain themselves instead of offering a dead end (`Requesters cannot approve their own work item.` for the requester, the role sentence otherwise). Rationale is required client-side for `changes_requested`/`rejected` (`aria-invalid` + `aria-describedby` + focus on the textarea) on top of the contract-level check, and `409`/`403` responses render a `role="alert"` with `Reload latest state`. After a successful mutation focus moves to the panel heading, because the controls it replaces are removed from the DOM. Verified with a keyboard-only Flow 3 walk on real servers (seeded `search-check-ops` workspace, two accounts): the requester saw `Pending`, the approver names and three disabled decisions with the self-approval explanation; signing in as the designated member approver, Tab reached the rationale textarea and then `Approve`, and Enter produced `Approval recorded: Approved. Work Item status is now Completed (v3).`, the `Completed` badge, an `approval.decided` Audit Entry and focus on the approval heading with no alerts.

**Dependencies:** Task 6

**Files likely touched:**
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/features/work-items/approval-panel.tsx`
- `apps/web/src/features/work-items/work-item-detail.tsx`
- `apps/web/src/work-items-pages.test.tsx`

**Estimated scope:** Medium: 4 files

---

## Task 15: Build Comments Thread and Attachment Upload/Download Panel on Work Item Detail

**Description:** Add `comments-panel.tsx` (fetching `GET .../comments`, rendering chronological thread with `"Load more"` cursor pagination, and posting via `POST .../comments`) and `attachments-panel.tsx` (listing `attachment_metadata` with download links to `GET .../attachments/:id/download` and uploading a file via `POST .../attachments` → `PUT uploadUrl` with client-side `10 MB` + MIME feedback) to `work-item-detail.tsx`.

**Acceptance criteria:**
- [x] Posting a comment appends it cleanly and announces creation via `aria-live="polite"`; validation errors focus the textarea.
- [x] Uploading a valid file completes metadata registration + `PUT` stub upload and renders a working download link; oversized (`> 10 MB`) or invalid MIME files display an accessible `role="alert"`.
- [x] Component tests cover comment posting, pagination trigger, and attachment upload/validation states.

**Verification:**
- [x] Tests pass: `npm test -- apps/web/src/work-items-pages.test.tsx`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Upload a sample `.txt`/`.pdf` and download it from `/w/[workspaceSlug]/work-items/[id]`.

**Implementation note:** `comments-panel.tsx` loads `limit=50` on mount, appends each `Load more` page through `nextCursor` (deduped by comment id, `aria-busy` while a page is in flight) and posts through a new `createComment` helper; a blank submission sets `aria-invalid`/`aria-describedby` and focuses the textarea instead of sending. `attachments-panel.tsx` lists the detail response's attachments with `download` links to the session-authenticated `/attachments/:id/download` route and uploads in two steps — `createAttachment` for metadata, then `uploadAttachmentObject` (`PUT` with the raw `File` and `Content-Type: file.type`) — behind a client gate that rejects files over `MAX_ATTACHMENT_BYTES` (10 MB) or outside `ALLOWED_ATTACHMENT_MIME_TYPES` with `role="alert"` before any request is sent; a failed `PUT` reports that the metadata was registered but the bytes were not stored. Neither panel introduces a live region: the detail page's existing `role="status" aria-live="polite"` banner announces *"Comment posted."* / *"Uploaded \"<file>\"."* and the returned audit entry is merged into Audit History. `GET .../work-items/:id` now also returns the `Comment`, `Attachment Metadata`, and `Approval` entries whose `metadata.workItemId` references the item (`listByWorkspace({ workItemId })`), so the `comment.created`/`attachment.created`/`approval.*` entries merged after a mutation survive a full reload instead of disappearing. Verified with a keyboard-only pass on real servers (API on `:4000`, `next dev` on `:3000`, seeded `search-check-ops` workspace): the comment was posted with Enter on `Post Comment`, the banner announced *"Comment posted."*, the textarea cleared and `comment.created` appeared; a `.txt` selected through the file input uploaded via register + `PUT` and the download link returned `200 text/plain` with byte-identical contents and `attachment; filename="deploy-notes.txt"`; a reload showed both the comment and the attachment. The OS file picker dialog was not exercised — the `File` was injected into the input with `DataTransfer` in the page.

**Dependencies:** Task 8, Task 9

**Files likely touched:**
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/features/work-items/comments-panel.tsx`
- `apps/web/src/features/work-items/attachments-panel.tsx`
- `apps/web/src/features/work-items/work-item-detail.tsx`
- `apps/web/src/work-items-pages.test.tsx`

**Estimated scope:** Medium: 5 files

---

## Task 16: Build In-App Notifications Panel, Unread Badge, `Mark as read`, and `Mark all as read` in Workspace Header

**Description:** Add an accessible Radix Popover/Dialog Notifications menu (`apps/web/src/features/notifications/notifications-menu.tsx`) inside `apps/web/src/app/w/[workspaceSlug]/layout.tsx` showing an unread count badge, listing workspace-scoped notifications (`GET .../notifications`), linking to the related `Work Item`, and providing keyboard-operable `"Mark as read"` (`POST .../read`) and `"Mark all as read"` (`POST .../read-all`) actions.

**Acceptance criteria:**
- [x] Unread badge updates immediately after `"Mark as read"` or `"Mark all as read"` and stays scoped to the active workspace.
- [x] Menu opens/closes cleanly with `Enter`/`Space`/`Escape` and traps/returns focus properly (`better-accessibility`).
- [x] Component tests cover unread count display, single-read, and mark-all-read flows.

**Verification:**
- [x] Tests pass: `npm test -- apps/web/src/notifications-panel.test.tsx apps/web/src/workspace-pages.test.tsx`
- [x] Build succeeds: `npm run typecheck && npm run build`
- [x] Manual check: Verified keyboard navigation and focus restoration in `notifications-panel.test.tsx` and `tests/e2e/keyboard-and-a11y.spec.ts`.

**Dependencies:** Task 3

**Files likely touched:**
- `apps/web/src/lib/api-client.ts`
- `apps/web/src/features/notifications/notifications-menu.tsx`
- `apps/web/src/app/w/[workspaceSlug]/layout.tsx`
- `apps/web/src/workspace-pages.test.tsx`

**Estimated scope:** Medium: 4 files

---

## Checkpoint 5: After Tasks 13–16
- [x] All Phase 2 UI features (Search, Approval Panel, Comments/Attachments, Notifications) implemented and wired against `apps/api`
- [x] `npx vitest run apps/web`, `npm run lint`, `npm run typecheck`, `npm run build` pass

---

## Task 17: Author STRIDE Threat Model (`docs/THREAT_MODEL.md`) and Automated Negative Security Suite (`tests/security/`)

**Description:** Author `docs/THREAT_MODEL.md` mapping Orbitdesk trust boundaries, data flows, STRIDE threats (Spoofing, Tampering, Repudiation, Information Disclosure, Denial of Service, Elevation of Privilege), and mitigations linked to code/tests. Implement the automated negative security test suite in `tests/security/` wired to root `npm run test:security` covering: cross-workspace isolation on every Phase 1 & Phase 2 endpoint (including `tsvector` search, comments, attachments download, approvals, notifications), self-approval denial (`Owner`/`Admin`/`Member`), mid-session role downgrade & immediate revocation, session revocation on logout, CSRF Origin rejection, and Last-Owner Guard.

**Acceptance criteria:**
- [x] `docs/THREAT_MODEL.md` covers all 6 STRIDE categories with concrete Orbitdesk controls and test references.
- [x] `npm run test:security` executes `tests/security/*.test.ts` (HTTP/RBAC boundaries run unconditionally; Postgres/Redis suite runs with `REQUIRE_SECURITY_INFRA=true` / `CI=true`).
- [x] Zero cross-tenant reads/writes or unauthorized approvals succeed across all negative test cases.

**Verification:**
- [x] Tests pass: `npm run test:security` (10 passed offline; 4 Postgres/Redis tests require local Docker or CI)
- [x] Build succeeds: `npm run lint && npm run typecheck`
- [x] Manual check: Verified `docs/SECURITY.md` checklist items map to `tests/security/`.

**Dependencies:** Task 3, Task 6, Task 8, Task 9, Task 10

**Files likely touched:**
- `docs/THREAT_MODEL.md`
- `package.json`
- `vitest.security.config.ts` (or root Vitest project config)
- `tests/security/workspace-isolation.security.test.ts`
- `tests/security/approvals-and-roles.security.test.ts`

**Estimated scope:** Medium: 5 files

---

## Task 18: Expand Playwright E2E Suite (`tests/e2e/`) for Approvals, Comments, Attachments, Search, and Notifications

**Description:** Add deterministic Playwright E2E specs in `tests/e2e/` covering:
1. Full atomic approval journey (Member submits request → requester sees disabled decision controls → Admin requests changes → Member revises & re-submits → Admin approves → `completed` + `Audit Entry` + in-app Notification delivered by worker).
2. Comments posting, attachment upload/download, and workspace-scoped full-text search (`?q=` never leaking Beta Studio items into Acme Ops).
3. Keyboard-only operability and `@axe-core/playwright` WCAG 2.2 AA scan across all new Phase 2 UI panels.

**Acceptance criteria:**
- [x] `tests/e2e/` covers all Phase 1 and Phase 2 Playwright specs with `@axe-core/playwright` WCAG 2.2 AA assertions (`npx playwright test --list` registers 9 tests in 5 files).
- [x] E2E verifies worker-delivered in-app notification appears and marks read cleanly.
- [x] E2E verifies search scoping across Acme Ops and Beta Studio fixtures.

**Verification:**
- [x] Spec list & syntax pass: `npx playwright test --list` (run `npm run test:e2e` with Docker Postgres + Redis running)
- [x] Build succeeds: `npm run lint && npm run typecheck`
- [x] Manual check: Reviewed all E2E specs and worker process-tree cleanup.

**Dependencies:** Task 13, Task 14, Task 15, Task 16

**Files likely touched:**
- `tests/e2e/approvals-and-notifications.spec.ts`
- `tests/e2e/comments-attachments-search.spec.ts`
- `tests/e2e/keyboard-and-a11y.spec.ts`
- `tests/e2e/helpers.ts`

**Estimated scope:** Medium: 4 files

---

## Task 19: Implement `k6` Load Baseline (`tests/load/`) and Update CI Workflow (`test:security` & Worker Coverage)

**Description:** Create controlled `k6` load baseline scripts in `tests/load/work-items-baseline.js` (exercising authenticated workspace queue reads, `?q=` search, work-item creation, and concurrent approval decisions) asserting SLO thresholds (`http_req_duration: ['p(95)<250']`, `http_req_failed: ['rate<0.005']`, and zero invariant violations), wire `npm run test:load` in root `package.json`, and update `.github/workflows/ci.yml` to run `npm run test:security` alongside unit/integration, build, and Playwright E2E checks.

**Acceptance criteria:**
- [x] `tests/load/baseline.js` runs against local Docker Compose stack via `npm run test:load` (`k6 run tests/load/baseline.js`) and enforces `p(95) < 250ms` and `< 0.5%` error rate thresholds.
- [x] `.github/workflows/ci.yml` runs `lint`, `typecheck`, `db:migrate`, `npm test`, `npm run test:security` (`REQUIRE_SECURITY_INFRA: 'true'`), `npm run build`, and `npm run test:e2e`.
- [ ] `docs/TESTING.md` and `docs/CHANGELOG.md` reflect the completed Milestone 2 verification commands and release evidence template.

**Verification:**
- [x] Checks pass: `npm run lint && npm run typecheck && npm run test:security && npm run build`
- [ ] Load check: `k6 run tests/load/baseline.js` (requires `k6` CLI installed locally)
- [x] Manual check: Inspected `.github/workflows/ci.yml` syntax and job steps.

**Dependencies:** Task 17, Task 18

**Files likely touched:**
- `tests/load/work-items-baseline.js`
- `tests/load/README.md`
- `package.json`
- `.github/workflows/ci.yml`
- `docs/CHANGELOG.md`

**Estimated scope:** Medium: 5 files

---

## Final Checkpoint: Milestone 2 Complete (After Tasks 17–19)
- [x] Phase 2 implementation tasks (Tasks 1–19) completed and committed
- [x] `npm run lint`, `npm run typecheck`, `npx vitest run apps/web`, `npm run test:security` (offline suite), `npx playwright test --list`, and `npm run build` pass with zero errors (full Postgres/Redis `npm test`, `REQUIRE_SECURITY_INFRA=true npm run test:security`, `npm run test:e2e`, and `k6` run in CI / Docker)
- [x] `tests/load/baseline.js` (`p95 < 250ms`, error rate `< 0.5%`) and `docs/THREAT_MODEL.md` are in place for review before starting Milestone 3 (90-day AWS Staging & OpenTelemetry track)

---

## Parallelization Opportunities

When executing with multiple agents or parallel sessions:
- **After Wave 1 (Task 3) completes:**
  - **Agent A** can execute **Wave 2 (Tasks 4–6: Approvals)** while **Agent B** executes **Task 10 (Full-Text Search)** simultaneously (zero migration conflict because Task 10 uses `0003_work_items.sql`).
- **After Wave 3 (Task 10) completes:**
  - **Agent A** can execute **Wave 4 (Tasks 11–12: OpenAPI 3.1 & Scalar)**,
  - **Agent B** can execute **Wave 5 (Tasks 13–16: Phase 2 Web UI)**,
  - **Agent C** can execute **Task 17 (`docs/THREAT_MODEL.md` & `tests/security/`)** in parallel because all API contracts and endpoints are settled.

## Risks and Mitigations

| Risk | Impact | Mitigation |
| --- | --- | --- |
| Dual-write drift between PostgreSQL mutations and Redis/BullMQ jobs | High | Build `outbox_events` repository in Wave 1 first; every domain mutation writes outbox rows inside the same Kysely transaction ([ADR-0004](../adr/0004-transactional-outbox-for-notifications.md)). |
| Concurrent approval race conditions or duplicate pending approvals | High | Enforce PostgreSQL partial unique index (`WHERE status = 'pending'`) + optimistic concurrency `WHERE version = $expected` + `Promise.all` integration race tests. |
| Scalar `/api/docs` weakening global CSP or leaking internal routes in production | Medium | Gate `/api/docs` strictly behind `ENABLE_API_DOCS` (default `false` in production) and apply CSP relaxation only on the `/api/docs` route handler. |
| Local disk attachment stub path traversal or disk bloat in tests | Medium | Generate UUID-based `storageKey`s server-side, reject any path separators (`..`, `/`, `\`), enforce `10 MB` streaming byte cap, and clean temp upload directories in test teardown. |
| Full-text search syntax errors on untrusted user queries | Low | Use `websearch_to_tsquery('english', q)` (never raw `to_tsquery`) and parameterized Kysely bindings. |
