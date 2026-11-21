# Product Requirements Document

## 1. Product Overview
- **Product Name:** Orbitdesk
- **One-Line Description:** A multi-tenant workspace platform for small and mid-sized teams to manage requests, tasks, and atomic approvals with full audit history.
- **Product Type:** B2B Multi-Tenant SaaS / Web Application
- **Primary Platform:** Web (Desktop & Responsive Browser UI, keyboard-first accessible)

## 2. Problem & Goal
- **Problem:** Small and mid-sized teams outgrow ad-hoc chat messages and spreadsheets for internal requests and tasks, losing track of who approved a change, whether a member had authority in that workspace, and what happened during review transitions.
- **Current Alternatives:** Shared spreadsheets, unstructured chat threads, or heavyweight enterprise ITSM suites with high configuration overhead.
- **Primary Goal:** Provide a strict, workspace-isolated system of record where members create and track `Work Item`s (`Request` or `Task`), collaborate via `Comment`s, and execute validated, atomic single-stage `Approval` decisions with immutable `Audit Entry` records.
- **Secondary Goals:**
  - Guarantee strict tenant isolation (`Cross-workspace denial`) across every API endpoint, query, and search index.
  - Ensure core user journeys are operable via keyboard with accessible loading, empty, and error states.
  - Guarantee that background `Notification` retries preserve a single observable effect via transactional outbox deduplication.

## 3. Target Users
### Workspace Owner / Admin
- **Description:** Team lead, operations manager, or department head responsible for configuring a `Workspace`, managing `Membership` roles (`Owner`, `Admin`, `Member`), issuing `Invitation`s, and reviewing/approving `Request`s.
- **Needs:** Clear approval queues, enforceable role boundaries, reliable audit history, and immediate revocation when a member leaves or changes roles.
- **Pain Points:** Unauthorized approvals, self-approvals bypassing review, and lack of an immutable audit trail.

### Workspace Member
- **Description:** Individual contributor or team member who submits `Request`s, executes `Task`s, posts `Comment`s, attaches file metadata, and acts as an explicitly designated `Approver` when assigned.
- **Needs:** Fast keyboard-friendly work queues, transparent status tracking (`open`, `in_progress`, `in_review`, `completed`, `rejected`, `cancelled`), and timely notifications without duplicate spam.
- **Pain Points:** Unclear request status, lost feedback when changes are requested, and slow or inaccessible UI forms.

## 4. User Stories
- As an authenticated `User`, I want to create a new `Workspace` so that I become its initial `Owner` and can invite my team.
- As a workspace `Owner` or `Admin`, I want to send a 7-day single-use `Invitation` to an email address with an assigned `Role` so that new members can join exclusively by invitation.
- As a workspace `Member`, I want to create a `Work Item` of kind `request` or `task` so that work and decision requests are tracked in one unified queue.
- As a workspace `Member`, I want to submit a `Work Item` for review (`in_review`) with a designated `Approver` so that a formal `Approval` decision (`Pending`) is opened atomically.
- As an authorized `Approver` (`Owner`, `Admin`, or explicitly designated `Member`, excluding the requester), I want to record an `Approved`, `ChangesRequested`, or `Rejected` decision so that the `Work Item` transitions atomically and writes an `Audit Entry`.
- As a workspace `Member`, I want to comment on, search (`tsvector`), and view activity/audit history for `Work Item`s within my active `Workspace` without ever seeing data from other workspaces.

## 5. Core Features

### Feature 1 — Identity, Sessions & Multi-Tenant Workspaces (`identity`)
- **Purpose:** Authenticate users via server-side opaque sessions and enforce workspace-scoped membership and role policies (`Owner`, `Admin`, `Member`).
- **User Flow:**
  1. User registers or logs in with email and password (`Argon2id`/`scrypt`).
  2. Server creates a session in PostgreSQL and sets an `HttpOnly`, `SameSite=Lax` cookie via the same-origin `/api/*` proxy.
  3. User selects or creates a `Workspace`, navigating to `/w/[workspaceSlug]`.
  4. `Owner`/`Admin` invites team members via email token (`Invitation`); recipient accepts token to create a `Membership`.
- **Inputs / Outputs:**
  - Inputs: Email, password, workspace name/slug, invitation email + role, invitation token.
  - Outputs: Session cookie, workspace-scoped membership context, `Audit Entry` for membership changes.
- **Acceptance Criteria:**
  - A member can act only within an authorized workspace (`403`/`404` on cross-workspace access).
  - Active workspace is carried explicitly in the URL (`/w/[workspaceSlug]/...` and `/api/workspaces/:workspaceId/...`), never in mutable session state.
  - Role downgrades, member removals, or logout take effect immediately on the next request.
- **Edge Cases:**
  - **Last Owner Guard:** Attempting to remove or downgrade the sole `Owner` of a `Workspace` fails with `409 Conflict` (`LAST_OWNER_PROTECTED`).
  - **Removed/Downgraded Approver:** Removing a member or revoking their approval authority automatically unassigns them (`approver_id = null`) from any `Pending` `Approval`s in that workspace inside the same transaction.
  - **Expired/Used Invitation:** Tokens expire after 7 days, are stored hashed, and reject reuse or email mismatch.

### Feature 2 — Core Work Item Lifecycle (`work-items`)
- **Purpose:** Manage both `Request`s and `Task`s through a unified lifecycle with optimistic concurrency and immutable audit logging.
- **User Flow:**
  1. Member creates a `Work Item` (`kind`: `request` | `task`, initial `status`: `open`, `version`: `1`).
  2. Assignee or requester moves a `Task` through `open` → `in_progress` → `completed` (or submits for review).
  3. Any edit or status transition supplies the current `version` and writes an `Audit Entry` in the same PostgreSQL transaction.
- **Inputs / Outputs:**
  - Inputs: `kind`, `title`, `description`, `priority`, `dueAt`, `assigneeId`, `version`.
  - Outputs: Updated `Work Item` record with incremented `version` and appended `Audit Entry`.
- **Acceptance Criteria:**
  - Canonical statuses are strictly `open`, `in_progress`, `in_review`, `completed`, `rejected`, and `cancelled`.
  - No physical hard-delete exists for `Work Item`s; cancellation transitions status to `cancelled`.
  - Concurrent updates with a stale `version` fail with `409 Conflict` (`VERSION_CONFLICT`).
- **Edge Cases:**
  - Cross-workspace `assigneeId` is rejected both by API validation and PostgreSQL composite foreign keys `(workspace_id, user_id)`.

### Feature 3 — Atomic Single-Stage Approvals (`work-items`)
- **Purpose:** Execute validated, atomic approval decisions on `Work Item`s in review.
- **User Flow:**
  1. Member submits an `open` or `in_progress` `Work Item` for review (`status` → `in_review`), creating a `Pending` `Approval` record in one transaction.
  2. Authorized `Approver` submits a decision (`Approved`, `ChangesRequested`, or `Rejected`) with an optional decision rationale.
  3. In one database transaction: `Approval` updates from `Pending` to the decision state, `Work Item` status updates (`Approved` → `completed`, `ChangesRequested` → `open`, `Rejected` → `rejected`), `Audit Entry` is inserted, and a transactional outbox event is recorded.
- **Inputs / Outputs:**
  - Inputs: `workItemId`, `version`, `decision` (`approved` | `changes_requested` | `rejected`), `rationale`.
  - Outputs: Updated `Work Item` + `Approval` + `Audit Entry` + outbox notification record.
- **Acceptance Criteria:**
  - At most one `Pending` `Approval` can exist per `Work Item` at any time (enforced via partial unique index in PostgreSQL).
  - Self-approval (requester attempting to decide their own `Work Item`) is strictly rejected with `403 Forbidden` (`SELF_APPROVAL_FORBIDDEN`), even if the requester is an `Owner` or `Admin`.
  - Returning an item via `ChangesRequested` puts it back in `open` so the author can revise and submit a fresh approval cycle later.
- **Edge Cases:**
  - Two approvers submitting decisions concurrently on the same `Pending` approval: only one succeeds via atomic `WHERE status = 'pending'` + `version` check; the second receives `409 Conflict`.

### Feature 4 — Comments, Search, Attachment Metadata & Idempotent Notifications
- **Purpose:** Enable collaboration, discovery, and reliable async alerts around `Work Item`s.
- **User Flow:**
  1. Members post `Comment`s and register `Attachment Metadata` (with S3 presigned upload contract; local stub in dev/test) on a `Work Item`.
  2. Members search `Work Item`s using PostgreSQL Full-Text Search (`tsvector`) scoped to their `workspace_id`.
  3. Domain mutations write outbox entries with a unique `idempotency_key`; BullMQ workers on Redis process outbox jobs to persist in-app `Notification`s and dispatch email via a pluggable adapter.
- **Acceptance Criteria:**
  - Retrying a notification job multiple times produces at most one in-app notification and one outbound delivery record per `idempotency_key`.
  - Search queries never return hits from another `Workspace`.

## 6. Scope & Non-Goals
- **Must Have (30-Day Milestone — MVP):**
  - Monorepo (`npm workspaces`), strict TypeScript, ESLint/Prettier (`packages/config`), Docker Compose (PostgreSQL + Redis), and CI.
  - `identity` module: User auth, server-side sessions, workspaces, memberships, roles, invitations.
  - Core `work-items` module: CRUD, status lifecycle (`open`, `in_progress`, `completed`, `cancelled`), optimistic concurrency (`version`), and `Audit Entry` logging.
  - Accessible web UI (`apps/web` + `packages/ui`) for workspace queue & detail views, plus Playwright E2E test verifying core journey, keyboard navigation, and cross-workspace denial.
- **Must Have (60-Day Milestone):**
  - Atomic `Approval` workflow (`in_review`, `Pending` → `Approved`/`ChangesRequested`/`Rejected`), `Comment`s, `Attachment Metadata`, PostgreSQL `tsvector` search, Transactional Outbox + BullMQ `notifications`, Zod-generated OpenAPI 3.1 spec, security negative tests (`tests/security`), threat model, and `k6` load baseline (`tests/load`).
- **Must Have (90-Day Milestone):**
  - AWS staging deployment with modular Terraform (`ECS Fargate`, `ALB`, `RDS PostgreSQL`, `ElastiCache Redis`, `S3`, `SES`), OpenTelemetry instrumentation (OTLP + structured JSON logs), SLO verification (`99.5%` availability, `p95 < 250ms`), RDS PITR restore drill, and immutable image rollback evidence.
- **Non-Goals (Out of Scope):**
  - Multi-step sequential or N-of-M quorum approval chains.
  - Public uninvited self-signup into existing workspaces.
  - Hard deletion of `Work Item`s or `Audit Entry` records.
  - Dedicated external search engines (Elasticsearch/Meilisearch) or Kubernetes (`EKS`) deployment during the 90-day roadmap.

## 7. Constraints, Assumptions & Open Questions
- **Constraints:**
  - All role policies and domain mutations must stay on the Express API (`apps/api`); `apps/web` never mutates or queries PostgreSQL directly.
  - All API errors must follow RFC 9457 (`application/problem+json`).
  - Domain vocabulary must adhere strictly to [GLOSSARY.md](../GLOSSARY.md).
- **Assumptions:**
  - Target workspaces belong to small and mid-sized teams where a modular monolith backed by a single PostgreSQL primary and Redis instance meets throughput and latency goals.
- **Open Questions:**
  - `[TBD — needs decision]` Final brand visual tokens (exact primary/semantic hex colors and custom typeface, if any, beyond default accessible slate/indigo tokens in `docs/DESIGN_SYSTEM.md`).
  - `[TBD — needs decision]` Production/staging custom domain name and AWS account/region details for Milestone 3 Terraform (`docs/ENVIRONMENT.md` and `docs/DEPLOYMENT.md`).

## 8. Definition of Done
- [ ] Requirements implemented and critical flows verified against acceptance criteria
- [ ] Unit, integration, security, and Playwright E2E tests, lint, typecheck, and build pass
- [ ] Security invariants (workspace isolation, session revocation, self-approval denial, CSRF, rate limits) satisfied and documentation updated
