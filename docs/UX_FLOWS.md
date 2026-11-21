# UX Flows

## Primary User Journey
`Sign In / Accept Invitation` → `Select Workspace (/w/[workspaceSlug])` → `Create or Open Work Item (Request | Task)` → `Submit for Approval / Record Atomic Decision` → `Verify Audit Entry & Notification`

---

## Flow 1 — Authentication, Workspace Selection & Invitation Acceptance
1. User visits `/login` or `/register` (or opens `/invitations/[token]`).
2. User submits email and password via keyboard-accessible form (`Enter` submits).
3. On authentication, API sets `HttpOnly` session cookie and redirects to `/w/[lastWorkspaceSlug]` (or `/workspaces/new` if user has no workspace memberships yet).
4. If opening an `Invitation` link (`/invitations/[token]`):
   - System validates the 7-day token and checks that the authenticated user's email matches the invited email.
   - Accepting creates a `Membership` with the invited `Role` (`Owner`, `Admin`, or `Member`) and redirects to `/w/[workspaceSlug]`.

- **Success State:** User lands on `/w/[workspaceSlug]/work-items` with their active `Workspace` and `Role` displayed in the header switcher.
- **Loading State:** Submit button displays spinner (`aria-busy="true"`), inputs disabled during flight.
- **Empty State:** If user belongs to zero workspaces, display *"Create your first Workspace"* card with name and slug inputs focused.
- **Error / Failure State:** Invalid credentials (`401`), expired/revoked invitation (`410`/`400`), or rate limit (`429`) renders an inline `role="alert"` banner with RFC 9457 `detail` and moves focus to the first invalid field.

---

## Flow 2 — Creating & Progressing a Work Item (`Request` or `Task`)
1. From `/w/[workspaceSlug]/work-items`, member activates `"New Work Item"` button (or keyboard shortcut).
2. Radix Dialog opens with focus trapped on `kind` selector (`Request` | `Task`), `title`, `description`, optional `assigneeId`, `priority`, and `dueAt`.
3. Member submits form; client sends `POST /api/workspaces/:workspaceId/work-items`.
4. New `Work Item` is created in status `open` (`version: 1`) and appears in the queue.
5. For a `Task`, member can transition status `open` → `in_progress` → `completed` (or `cancelled`), sending current `version`.

- **Success State:** Dialog closes, focus returns to trigger or newly opened `Work Item` detail view, and an `aria-live="polite"` toast announces creation.
- **Loading State:** Queue shows skeleton rows on initial load; mutation buttons disable while saving.
- **Empty State:** Queue shows *"No work items in this workspace yet"* with a primary CTA button to create a `Request` or `Task`.
- **Error / Failure State:** Validation errors (`422`) highlight fields via `aria-describedby`; stale version conflicts (`409 VERSION_CONFLICT`) display a prompt to reload the latest item state.

---

## Flow 3 — Submitting for Review & Recording an Atomic Approval Decision
1. On a `Work Item` in `open` or `in_progress`, a member clicks `"Request Approval"`, optionally selects an authorized `Approver` (`Owner`, `Admin`, or designated `Member` other than the requester), and confirms.
2. API atomically moves `Work Item` to `in_review`, increments `version`, creates a `Pending` `Approval`, and writes an `Audit Entry`.
3. When an authorized `Approver` opens the item (`status = in_review`), the **Approval Decision Panel** is enabled with three explicit actions:
   - **Approve (`approved`):** Transitions `Work Item` to `completed`.
   - **Request Changes (`changes_requested`):** Transitions `Work Item` back to `open` for revision and future re-submission.
   - **Reject (`rejected`):** Transitions `Work Item` to `rejected` (`rationale` required for `changes_requested` and `rejected`).
4. If the viewer is the `Work Item` requester, the decision controls are disabled with explanation: *"Requesters cannot approve their own work item."*

- **Success State:** Decision badge updates immediately (`Approved`, `ChangesRequested`, or `Rejected`), `Work Item` status updates, and the new `Audit Entry` appears at the top of the activity timeline.
- **Loading State:** Decision buttons enter `aria-busy="true"` state preventing double-click submission.
- **Empty State:** Before review submission, the approval panel states *"No active approval request"*.
- **Error / Failure State:** If another approver already decided (`409 Conflict`) or the user's role was downgraded mid-session (`403 Forbidden`), an accessible alert explains the conflict and refreshes the view.

---

## Flow 4 — Workspace Search, Comments, Attachments & Cross-Workspace Denial
1. Member uses the workspace search input (`GET /api/workspaces/:workspaceId/work-items?q=...`) or filters by `kind`, `status`, or `assigneeId`.
2. Inside a `Work Item`, member posts a `Comment` or registers `Attachment Metadata`.
3. If a user manually edits the URL to another workspace (`/w/other-workspace` or `/api/workspaces/:otherWorkspaceId/...`) where they have no `Membership`:
   - API rejects with `403 Forbidden` (`WORKSPACE_ACCESS_DENIED`).
   - Web UI renders an accessible **"Access Denied"** state with a button to return to their authorized workspaces.

- **Success State:** Search results, comments, attachments, and in-app notifications reflect only the active `Workspace`.
- **Loading State:** Search input debounces and announces *"Searching work items..."* to screen readers.
- **Empty State:** *"No work items found matching your search query."*
- **Error / Failure State:** Cross-workspace navigation or revoked session immediately blocks data rendering and redirects/prompts appropriately.
