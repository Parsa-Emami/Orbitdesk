# Error Handling

## 1. Failure Categories & Retry Policy
All `apps/api` errors return **RFC 9457 Problem Details (`application/problem+json`)** validated by `packages/contracts`:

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

- **Validation / Domain Rule Errors (`400` / `422 Unprocessable Entity`):**
  - **Codes:** `VALIDATION_ERROR`, `INVALID_STATUS_TRANSITION`, `INVITATION_EMAIL_MISMATCH`, `INVITATION_EXPIRED`.
  - **Format & UI Feedback:** Includes field-level `errors: [{ field, message }]`. Client **never retries** automatically; maps errors to form inputs via `aria-describedby` and moves keyboard focus to the first invalid input.
- **Authentication Errors (`401 Unauthorized`):**
  - **Codes:** `UNAUTHENTICATED`, `SESSION_EXPIRED`, `INVALID_CREDENTIALS`.
  - **Behavior:** Client clears local user state and redirects to `/login?next=<currentPath>` (or shows inline alert on `/login`). No automatic retry.
- **Authorization & Tenant Isolation Errors (`403 Forbidden`):**
  - **Codes:** `WORKSPACE_ACCESS_DENIED`, `INSUFFICIENT_ROLE`, `SELF_APPROVAL_FORBIDDEN`, `CSRF_ORIGIN_MISMATCH`.
  - **Behavior:** Never retried. Logged with `workspaceId` and `actorUserId`. UI renders an explicit `role="alert"` banner or full-page Workspace Access Denied view.
- **Not Found (`404 Not Found`) & Gone (`410 Gone`):**
  - **Codes:** `RESOURCE_NOT_FOUND`, `INVITATION_REVOKED`.
  - **Behavior:** Renders accessible 404/Gone empty state with navigation back to the active workspace queue.
- **Concurrency & State Conflict (`409 Conflict`):**
  - **Codes:** `VERSION_CONFLICT`, `WORK_ITEM_IN_REVIEW_LOCKED`, `APPROVAL_ALREADY_DECIDED`, `LAST_OWNER_PROTECTED`, `DUPLICATE_WORKSPACE_SLUG`, `ALREADY_WORKSPACE_MEMBER`, `INVITATION_ALREADY_ACCEPTED`, `CONFLICT`.
  - **Behavior:** Never auto-retried blindly; UI displays conflict alert (`role="alert"`) and offers a one-click `"Reload latest state"` button.
- **Rate Limit (`429 Too Many Requests`):**
  - **Codes:** `RATE_LIMIT_EXCEEDED`.
  - **Behavior:** Includes `Retry-After` HTTP header (seconds). UI disables submit button for the cooldown window and displays countdown feedback.
- **Server / DB / Third-Party Failures (`500` / `502` / `503 Service Unavailable`):**
  - **Codes:** `INTERNAL_SERVER_ERROR`, `DEPENDENCY_UNAVAILABLE`.
  - **Sanitization:** Internal stack traces, SQL errors, and connection strings are logged server-side with `requestId`/`traceId` and replaced in the HTTP response with a safe generic message and `requestId`.
  - **Retry Policy:**
    - Synchronous HTTP mutations (`POST`/`PATCH`/`DELETE`): client does **not** auto-retry blindly; user is shown the `requestId` and retry button.
    - Background `outbox_events` / BullMQ jobs: worker retries up to `5` attempts with exponential backoff (`1s`, `5s`, `30s`, `2m`, `10m`), using unique `idempotency_key` constraints in PostgreSQL (`outbox_events` and `notifications`) so retries preserve a single observable effect.

## 2. UI States
- **Loading States:**
  - Initial route/panel loads render accessible skeleton placeholders with `role="status"` and `aria-live="polite"`.
  - Action buttons set `aria-busy="true"` and disable duplicate clicks while a request is in flight.
- **Empty States:**
  - Distinguish between *"No items in workspace yet"* (show creation CTA) and *"No items match active filter/search"* (show `"Clear filters"` button).
- **Error States:**
  - Inline mutations render an accessible alert banner (`role="alert"`) inside the active dialog or panel so the user does not lose form input.
  - Route-level failures render a scoped Next.js `error.tsx` boundary displaying the problem `title`, `detail`, `requestId`, and a keyboard-focusable `"Try again"` button.
