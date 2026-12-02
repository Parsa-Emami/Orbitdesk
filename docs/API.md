# API Documentation

## 1. Conventions & Error Format
- **Base URL / Versioning:** Browser requests route through same-origin `/api/*` (`apps/web` rewrite proxy to `apps/api`, see [ADR-0003](adr/0003-server-sessions-and-same-origin-proxy.md)). Workspace-scoped endpoints are prefixed with `/api/workspaces/:workspaceId/...`.
- **Success Envelope:**
```json
{
  "data": {},
  "meta": {
    "requestId": "req_01J8Z9X2..."
  }
}
```
- **Error Envelope (RFC 9457 `application/problem+json`):**
```json
{
  "type": "https://orbitdesk.internal/problems/version-conflict",
  "title": "Version Conflict",
  "status": 409,
  "detail": "Work item was modified by another request. Reload the latest version.",
  "code": "VERSION_CONFLICT",
  "requestId": "req_01J8Z9X2...",
  "errors": []
}
```
- **OpenAPI 3.1 Specification:** Generated automatically from the Zod schemas in `packages/contracts` by `createOpenApiDocument()` (`packages/contracts/src/openapi.ts`), served at `GET /api/openapi.json`, and rendered interactively via Scalar at `GET /api/docs` when `ENABLE_API_DOCS=true` (enabled by default in `development`/`test`, disabled in `production`).

## 2. API Rules
- Validate all request params, query strings, and JSON bodies server-side using `packages/contracts` Zod schemas.
- Authenticate protected endpoints via the `HttpOnly` session cookie and re-verify `memberships` (`workspace_id`, `user_id`, `role`) on every request.
- Enforce Origin/Referer CSRF verification on all state-changing methods (`POST`, `PATCH`, `PUT`, `DELETE`).
- Require `version` (integer) on all `Work Item` and `Approval` state mutations to enforce optimistic concurrency.
- Never expose internal SQL errors, stack traces, or password/token hashes in responses.

## 3. Endpoints

### Health & OpenAPI
#### `GET /api/health/live`
- **Authentication:** Public
- **Response (`200`):** `{ "data": { "status": "ok" }, "meta": { "requestId": "..." } }`

#### `GET /api/health/ready`
- **Authentication:** Public
- **Response (`200`):** `{ "data": { "status": "ok", "postgres": "up", "redis": "up" }, "meta": { "requestId": "..." } }`
- **Response (`503`):** RFC 9457 `application/problem+json` envelope with `"status": 503` and `"code": "DEPENDENCY_UNAVAILABLE"`.

#### `GET /api/openapi.json`
- **Authentication:** Public
- **Response (`200`):** OpenAPI 3.1 JSON document generated from `packages/contracts` Zod schemas.

#### `GET /api/docs`
- **Authentication:** Public (mounted only when `ENABLE_API_DOCS=true`; disabled in `production`)
- **Response (`200`):** Interactive Scalar API Reference UI backed by `/api/openapi.json` with route-scoped CSP headers.

---

### Identity & Sessions (`apps/api/src/modules/identity`)

#### `POST /api/auth/register`
- **Authentication:** Public (rate-limited via Redis)
- **Request:**
```json
{
  "email": "alex@example.com",
  "password": "CorrectHorseBatteryStaple!9",
  "displayName": "Alex Rivera"
}
```
- **Validation:** Valid email, password `>= 12` chars, non-empty `displayName` (`1..100` chars).
- **Response (`201`):** Sets `HttpOnly` session cookie; returns `{ "data": { "user": { "id": "uuid", "email": "alex@example.com", "displayName": "Alex Rivera" } } }`.

#### `POST /api/auth/login`
- **Authentication:** Public (rate-limited via Redis)
- **Request:** `{ "email": "alex@example.com", "password": "..." }`
- **Response (`200`):** Sets `HttpOnly` session cookie and returns user + list of workspace memberships.

#### `POST /api/auth/logout`
- **Authentication:** Authenticated Session
- **Response (`204`):** Marks session `revoked_at = now()` in PostgreSQL, clears Redis session cache, and clears cookie.

#### `GET /api/auth/me`
- **Authentication:** Authenticated Session
- **Response (`200`):** Current `user` profile and array of `workspaces` with the user's `role` in each.

---

### Workspaces, Memberships & Invitations (`apps/api/src/modules/identity`)

#### `POST /api/workspaces`
- **Authentication:** Authenticated Session
- **Request:** `{ "name": "Acme Operations", "slug": "acme-ops" }`
- **Validation:** `slug` matches `^[a-z0-9-]{3,40}$`, unique across `workspaces`.
- **Response (`201`):** Creates `Workspace`, creates initial `Owner` `Membership` for caller, writes `Audit Entry`, and returns workspace.

#### `GET /api/workspaces/:workspaceId/members`
- **Authentication:** Workspace Member (`Owner` | `Admin` | `Member`)
- **Response (`200`):** List of workspace members with `userId`, `displayName`, `email`, `role`, `joinedAt`.

#### `PATCH /api/workspaces/:workspaceId/members/:userId`
- **Authentication:** Workspace `Owner` or `Admin` (only `Owner` can grant/revoke `owner` role)
- **Request:** `{ "role": "admin" }`
- **Validation:** Rejects if target is the last `Owner` (`409 LAST_OWNER_PROTECTED`). Downgrading an `Owner` or `Admin` to `Member` automatically unassigns them (`approver_id = null`) from any `Pending` approvals in the workspace within the same transaction.
- **Response (`200`):** Updated membership record.

#### `DELETE /api/workspaces/:workspaceId/members/:userId`
- **Authentication:** Workspace `Owner` or `Admin` (or self-leave if not last `Owner`)
- **Validation:** Rejects if target is the sole `Owner` (`409 LAST_OWNER_PROTECTED`). Unassigns removed user from `Pending` approvals and active `work_items.assignee_id` in the same transaction.
- **Response (`204`):** Membership removed and `Audit Entry` recorded.

#### `POST /api/workspaces/:workspaceId/invitations`
- **Authentication:** Workspace `Owner` or `Admin`
- **Request:** `{ "email": "sam@example.com", "role": "member" }`
- **Response (`201`):** Creates 7-day `Invitation` (storing only `token_hash`), writes `Audit Entry` + outbox notification, returns invitation metadata (and raw token in dev/test or invite URL).

#### `GET /api/workspaces/:workspaceId/invitations`
- **Authentication:** Workspace `Owner` or `Admin`
- **Response (`200`):** List of workspace `Invitation`s with their current status (`pending`, `accepted`, `revoked`, `expired`).

#### `DELETE /api/workspaces/:workspaceId/invitations/:invitationId`
- **Authentication:** Workspace `Owner` or `Admin`
- **Response (`204`):** Marks the invitation `revoked_at = now()`, writes an `Audit Entry`, and records the revocation.

#### `POST /api/invitations/:token/accept`
- **Authentication:** Authenticated Session (rate-limited; authenticated user email must match `invitation.email`)
- **Response (`200`):** Marks invitation `accepted_at = now()`, inserts `Membership`, writes `Audit Entry`, returns workspace summary.

---

### Work Items & Approvals (`apps/api/src/modules/work-items`)

#### `GET /api/workspaces/:workspaceId/work-items`
- **Authentication:** Workspace Member (`Owner` | `Admin` | `Member`)
- **Query Params:** `kind` (`request` | `task`), `status`, `assigneeId`, `requesterId`, `q` (PostgreSQL full-text search via `websearch_to_tsquery('english', q)`, ordered by `ts_rank(search_vector, query) DESC, updated_at DESC`), `cursor`, `limit` (`1..100`, default `25`).
- **Response (`200`):** `{ "data": { "items": [...], "nextCursor": "..." } }`

#### `POST /api/workspaces/:workspaceId/work-items`
- **Authentication:** Workspace Member (`Owner` | `Admin` | `Member`)
- **Request:**
```json
{
  "kind": "request",
  "title": "Upgrade staging RDS instance class",
  "description": "Need db.t4g.medium for load baseline run.",
  "priority": "high",
  "assigneeId": null,
  "dueAt": "2026-12-01T12:00:00Z"
}
```
- **Validation:** `kind` in `['request', 'task']`, `title` `1..200` chars, `assigneeId` (if provided) must hold a `Membership` in `:workspaceId`.
- **Response (`201`):** Created `Work Item` with `status: "open"`, `version: 1`, and initial `Audit Entry`.

#### `GET /api/workspaces/:workspaceId/work-items/:workItemId`
- **Authentication:** Workspace Member (`Owner` | `Admin` | `Member`)
- **Response (`200`):** Full `Work Item` details, active/historical `approvals`, `attachment_metadata`, and recent `audit_entries` for the `Work Item` itself plus its `Comment`, `Attachment Metadata`, and `Approval` entries, matched on `metadata.workItemId` (comments themselves are served via `GET .../comments`).

#### `PATCH /api/workspaces/:workspaceId/work-items/:workItemId`
- **Authentication:** Workspace Member (`Owner` | `Admin` | `Member`)
- **Request:**
```json
{
  "title": "Upgrade staging RDS instance class",
  "status": "in_progress",
  "priority": "high",
  "assigneeId": "uuid",
  "version": 1
}
```
- **Validation:** Transition to `in_review` is not allowed via generic `PATCH` (must use `/submit-approval`). Generic `PATCH` mutations are rejected with `409 Conflict` (`WORK_ITEM_IN_REVIEW_LOCKED`) while the item is in `in_review` so approvers review an immutable snapshot. Conditional update checks `version`; returns `409 VERSION_CONFLICT` on mismatch.
- **Response (`200`):** Updated `Work Item` with `version: 2`.

#### `POST /api/workspaces/:workspaceId/work-items/:workItemId/submit-approval`
- **Authentication:** Workspace Member (`Owner` | `Admin` | `Member`)
- **Request:**
```json
{
  "approverId": "uuid-of-approver-or-null",
  "version": 1
}
```
- **Validation:** `Work Item` must be in `open` or `in_progress` (`422 INVALID_STATUS_TRANSITION` otherwise). If `approverId` is provided, they must be a member of `:workspaceId` (`422 VALIDATION_ERROR` on `approverId`) and **must not** equal `work_item.requester_id` (`403 SELF_APPROVAL_FORBIDDEN`).
- **Response (`200`):** Atomically transitions `Work Item` to `in_review`, increments `version`, creates `Pending` `Approval`, writes `Audit Entry` and outbox event. Returns `{ workItem, approval, auditEntry }`.

#### `POST /api/workspaces/:workspaceId/work-items/:workItemId/approval/decide`
- **Authentication:** Authorized `Approver` (`Owner`, `Admin`, or the designated `approver_id` on the `Pending` approval; **never** `work_item.requester_id`)
- **Request:**
```json
{
  "decision": "approved",
  "rationale": "Budget verified for Q4 load test.",
  "version": 2
}
```
- **Validation:**
  - `decision` in `['approved', 'changes_requested', 'rejected']`.
  - `rationale` required (`1..2000` chars) when `decision` is `changes_requested` or `rejected`.
  - Actor must not be `work_item.requester_id` (`403 SELF_APPROVAL_FORBIDDEN`).
  - `Work Item` must be in `in_review` with a `Pending` approval and matching `version`.
- **Response (`200`):** Atomically updates `Approval` status, updates `Work Item` status (`approved` → `completed`, `changes_requested` → `open`, `rejected` → `rejected`), increments `version`, inserts `Audit Entry`, and inserts outbox notification event. Returns `{ workItem, approval, auditEntry }`.

---

### Comments, Attachments, Audit & Notifications

#### `GET /api/workspaces/:workspaceId/work-items/:workItemId/comments`
- **Authentication:** Workspace Member (`Owner` | `Admin` | `Member`)
- **Query Params:** `cursor`, `limit` (`1..100`, default `50`). Ordered oldest-first (discussion thread order).
- **Response (`200`):** `{ "data": { "items": [...], "nextCursor": "..." } }`

#### `POST /api/workspaces/:workspaceId/work-items/:workItemId/comments`
- **Authentication:** Workspace Member (comments are append-only in Milestone 2)
- **Request:** `{ "body": "Attached cost estimate for review." }`
- **Response (`201`):** Created `Comment`, `Audit Entry`, and outbox notification event (targeting `requester_id` and `assignee_id`, excluding comment author).

#### `POST /api/workspaces/:workspaceId/work-items/:workItemId/attachments`
- **Authentication:** Workspace Member
- **Request:** `{ "fileName": "estimate.pdf", "mimeType": "application/pdf", "byteSize": 184320 }`
- **Validation:** Enforces max file size `10 MB` (`10485760` bytes) and allowed MIME types (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `text/plain`, `text/csv`, `application/json`).
- **Response (`201`):** Persists `Attachment Metadata` and returns presigned upload contract (`uploadUrl`, `storageKey`) via `ObjectStorageAdapter`.
- **S3 uploads:** The returned PUT URL expires after 5 minutes and signs the exact declared `Content-Type` and byte length. Upload the file directly with that MIME type; the browser supplies `Content-Length` from the file body. Cross-origin uploads do not include application cookies. Configure the bucket's CORS policy to allow PUT and `Content-Type` from the exact web application origin; do not use a wildcard origin. Presigned URLs are temporary bearer capabilities and must not be logged or shared. Downloads remain behind the authenticated Workspace API below.

#### `PUT /api/storage/stub/:storageKey` (Dev/Test Local Stub Only)
- **Authentication:** Authenticated Session (mounted only when `STORAGE_DRIVER=stub`)
- **Response (`200`):** Stores uploaded bytes to `LOCAL_STORAGE_DIR` and validates size `<= 10 MB`.

#### `GET /api/workspaces/:workspaceId/work-items/:workItemId/attachments/:attachmentId/download`
- **Authentication:** Workspace Member (`Owner` | `Admin` | `Member`)
- **Response (`200`):** Streams attachment bytes (from local stub in dev/test or S3 in staging) with `Content-Type` and `Content-Disposition: attachment`.

#### `GET /api/workspaces/:workspaceId/audit-entries`
- **Authentication:** Workspace Member (`Owner` | `Admin` | `Member`)
- **Query Params:** `entityType`, `entityId`, `cursor`, `limit`.
- **Response (`200`):** Paginated immutable `Audit Entry` list for the workspace.

#### `GET /api/workspaces/:workspaceId/notifications`, `POST /api/workspaces/:workspaceId/notifications/:notificationId/read` & `POST /api/workspaces/:workspaceId/notifications/read-all`
- **Authentication:** Workspace Member (scoped strictly to `recipient_user_id = currentUser.id`)
- **Response (`200`):** Lists in-app notifications (with unread count), marks a single notification read, or atomically marks all unread notifications for the caller in `:workspaceId` as read.
- **Ordering & Pagination:** Newest first (`created_at DESC, id DESC`) with opaque cursor pagination (`limit` `1..100`, default `50`). `unreadCount` covers all unread notifications for the caller in the workspace, not only the current page.
- **Read Semantics:** Mark-read is idempotent and preserves the original `read_at`. Reading another recipient's notification returns `404`.
- **Trigger & Recipient Rules (actor is always excluded):**
  - `submit-approval` → designated `approver_id` (or all workspace `Owner`/`Admin` members excluding `requester_id` when `approver_id` is `null`).
  - `approval/decide` → `work_item.requester_id`.
  - `comment.created` → `work_item.requester_id` and `work_item.assignee_id` (deduplicated).
  - `invitation.created` → outbound email only to `invitation.email`.
