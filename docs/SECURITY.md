# Security Guidelines

> **Threat Model:** See [THREAT_MODEL.md](THREAT_MODEL.md) for Orbitdesk's STRIDE threat model, trust boundaries, asset inventory, residual risks, and mapping to the automated negative security suite in [`tests/security/`](../tests/security/README.md).

## 1. Authentication & Authorization
- **Provider & Methods:** Custom first-party authentication in `apps/api/src/modules/identity` using Email + Password hashed with `Argon2id` (or `scrypt` with high cost factor), backed by **server-side opaque sessions** in PostgreSQL (with optional Redis lookup cache).
- **Session Transport:** Delivered exclusively via `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` (in staging/production) cookies behind the same-origin `/api/*` proxy ([ADR-0003](adr/0003-server-sessions-and-same-origin-proxy.md)). Raw session tokens are hashed (`SHA-256`) before persistence in `sessions.token_hash`.
- **Roles & Permissions (Workspace-Scoped via `memberships`):**
  - `Owner`: Full workspace control; manage workspace settings, create/revoke invitations, assign/change any member role (including `Owner`), remove members (subject to Last-Owner Guard), create/edit/cancel `Work Item`s, and decide any `Approval` (except their own `Work Item`).
  - `Admin`: Create/revoke `Invitation`s for `Admin`/`Member` roles, remove `Member`s, create/edit/cancel `Work Item`s, assign `Approver`s, and decide any `Approval` (except their own `Work Item`).
  - `Member`: Create `Work Item`s (`Request` | `Task`), update assigned/own items, submit items for review, post `Comment`s, register `Attachment Metadata`, view workspace queue/search/audit history, and decide a `Pending` `Approval` **only** when explicitly designated as `approver_id` (and never on their own `Work Item`).
- **Enforcement:**
  - Authorization is enforced 100% server-side in `apps/api` middleware and domain services.
  - Every request targeting `/api/workspaces/:workspaceId/*` loads the caller's live `Membership` row for `:workspaceId`. Role downgrades, membership removal, or session logout revoke capabilities immediately.
  - **Self-Approval Prohibition:** An actor where `actor.userId === workItem.requesterId` is unconditionally denied approval decision rights (`403 SELF_APPROVAL_FORBIDDEN`).

## 2. Secrets & Environment Variables
- Never hard-code credentials or commit `.env` files or production/staging secrets.
- Never expose private variables to client-side Next.js bundles (only variables explicitly prefixed with `NEXT_PUBLIC_` may be read by browser code, and no secrets may ever use `NEXT_PUBLIC_`).
- **Public Vars:** `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_APP_ENV`
- **Private Vars:** `DATABASE_URL`, `REDIS_URL`, `SESSION_COOKIE_SECRET`, `INTERNAL_API_ORIGIN`, `S3_BUCKET_NAME`, `S3_REGION`, `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `SES_FROM_EMAIL`, `SMTP_USER`, `SMTP_PASS`, `OTEL_EXPORTER_OTLP_ENDPOINT` (see [ENVIRONMENT.md](ENVIRONMENT.md) for full list).

## 3. API & Data Protection
- **Input Validation:** Every route validates params, query, and body through strict Zod schemas from `packages/contracts` (`unknown` keys stripped or rejected).
- **Rate Limiting:** Redis-backed sliding-window rate limiter on `/api/auth/login`, `/api/auth/register`, and `/api/invitations/:token/accept` (returns `429 Too Many Requests` with `Retry-After` header and RFC 9457 body).
- **CSRF & Same-Origin Protection:** Because browser API traffic flows same-origin through `/api/*`, mutating endpoints (`POST`, `PATCH`, `PUT`, `DELETE`) verify that the `Origin` (or `Referer`) header matches the configured application origin and require `Content-Type: application/json`.
- **Security Headers:** Express applies `helmet` defaults; Next.js applies strict `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and Content-Security-Policy headers. When `ENABLE_API_DOCS=true` (non-production only), `GET /api/docs` applies a route-scoped CSP for Scalar without relaxing global app headers.
- **Tenant Data Isolation:** Every tenant table includes `workspace_id` and enforces composite foreign keys `(workspace_id, entity_id)` in PostgreSQL ([ADR-0005](adr/0005-explicit-workspace-scoping-and-composite-fks.md)).
- **Invitation Security:** Invitation tokens are 32-byte cryptographically random values, hashed with `SHA-256` in `invitations.token_hash`, valid for 7 days, single-use, revocable by `Owner`/`Admin`, and bound to the invited email address.

## 4. Logging & File Uploads
- **Never Log:** Raw passwords, `password_hash`, raw session cookies/tokens, raw invitation tokens, `Authorization` or `Cookie` headers, or secret environment variables.
- **Always Log:** Authentication successes/failures, session revocations, workspace membership/role mutations, approval decisions, cross-workspace access denials (`403`), and unhandled `5xx` errors (with `requestId`, `traceId`, `workspaceId`, and `actorUserId`).
- **File Uploads (`Attachment Metadata`):**
  - Application database stores only validated metadata (`file_name`, `mime_type`, `byte_size`, `storage_key`, `checksum_sha256`).
  - Allowed MIME types whitelist (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`, `text/plain`, `text/csv`, `application/json`) and max file size (`10 MB`) enforced before issuing presigned upload contracts.

## 5. Security Checklist
- [x] Server-side session & live workspace membership authorization enforced on every route (`tests/security/http-and-rbac-boundaries.security.test.ts`, `tests/security/postgres-redis-isolation.security.test.ts`)
- [x] Cross-workspace denial (`403`/`404`) and self-approval denial verified by `tests/security`
- [x] Last-Owner Guard and automatic unassignment of removed/downgraded `Approver`s verified in transactions (`tests/security/postgres-redis-isolation.security.test.ts`)
- [x] Zod input validation, CSRF Origin check, `helmet` headers, and Redis auth rate limiting active (`tests/security/http-and-rbac-boundaries.security.test.ts`)
- [x] Secrets isolated, tokens hashed at rest, and error responses sanitized to RFC 9457 (see [THREAT_MODEL.md](THREAT_MODEL.md))
