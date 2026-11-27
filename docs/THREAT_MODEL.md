# Orbitdesk STRIDE Threat Model

## 1. System Scope & Security Invariants

Orbitdesk is a multi-tenant workspace platform implemented as a modular monolith:
- **Frontend (`apps/web`):** Next.js App Router application routed under `/w/[workspaceSlug]/*` that proxies browser API calls same-origin over `/api/*` (`apps/web/next.config.mjs` in local/dev, ALB path routing in AWS staging).
- **Backend (`apps/api`):** Modular Express HTTP `server` (`identity`, `work-items`, `notifications`) and BullMQ `worker` entrypoint (`apps/api/src/worker.ts`).
- **Data & Infrastructure:** PostgreSQL 16 (`Kysely` + raw SQL migrations in `db/migrations/0001..0006.sql`), Redis 7 (`ioredis` sliding-window rate limiting + BullMQ queues), and object storage (`LocalDiskStorageAdapter` in dev/CI, AWS S3 in staging).

Non-negotiable architectural invariants:
- **URL-Scoped Tenant Isolation:** Active `Workspace` context is carried in the URL (`/w/[workspaceSlug]` and `/api/workspaces/:workspaceId/*`), never in mutable session state. Every tenant table stores `workspace_id` and enforces composite foreign keys `(workspace_id, entity_id)` in PostgreSQL ([ADR-0005](adr/0005-explicit-workspace-scoping-and-composite-fks.md)).
- **Server-Side Opaque Sessions:** `Session` tokens are stored hashed (`SHA-256`) in PostgreSQL and delivered via `HttpOnly`, `SameSite=Lax` cookies behind the same-origin `/api/*` proxy ([ADR-0003](adr/0003-server-sessions-and-same-origin-proxy.md)).
- **Atomic Governance & No Self-Approval:** `Work Item` updates and single-stage `Approval` decisions run in PostgreSQL transactions with optimistic concurrency (`version`), forbid physical deletion of `Work Item`s, forbid self-approval (`requester_id !== actor_user_id`), enforce the Last-Owner Guard, and atomically clean up `Approver`/assignee references on role downgrade or removal ([ADR-0001](adr/0001-foundation.md), [DECISIONS.md](DECISIONS.md#decision-007--transactional-approver-and-assignee-cleanup-on-membership-downgraderemoval)).
- **Idempotent Notifications & Immutable Audit Trail:** `Audit Entry` records and `outbox_events` (`idempotency_key`) are written in the same database transaction as the domain mutation ([ADR-0004](adr/0004-transactional-outbox-for-notifications.md)).

---

## 2. Assets

| Asset | Storage / Location | Sensitivity | Primary Protection |
| --- | --- | --- | --- |
| User passwords | `users.password_hash` | Critical | `scrypt` (`N=16384, r=8, p=1`) + per-user salt + `timingSafeEqual` |
| `Session` tokens | Browser `HttpOnly` cookie & `sessions.token_hash` | Critical | 32-byte CSPRNG token; `SHA-256` hash at rest; server-side `revoked_at`/`expires_at` |
| `Invitation` tokens | `invitations.token_hash` | High | 32-byte CSPRNG token; `SHA-256` hash at rest; 7-day TTL, single-use, email-bound |
| Tenant domain records (`Workspace`, `Membership`, `Work Item`, `Approval`, `Comment`, `Attachment Metadata`, `Notification`) | PostgreSQL 16 | High | Live `Membership` guard, explicit `workspace_id` predicates, composite FKs `(workspace_id, entity_id)` |
| `Audit Entry` & `outbox_events` | PostgreSQL 16 | High | Transactional writes, no `DELETE` routes, unique `idempotency_key` |
| Uploaded attachment blobs | `LOCAL_STORAGE_DIR` / S3 bucket | High | Strict `storage_key` validation, root-directory confinement, MIME whitelist, 10 MB cap |
| Runtime secrets (`DATABASE_URL`, `REDIS_URL`, `SESSION_COOKIE_SECRET`) | Environment / Secrets Manager | Critical | Server-only env (`apps/api/src/config/env.ts`), Pino redaction (`REDACT_PATHS`) |

---

## 3. Trust Boundaries & Request Pipeline

```text
[Untrusted Browser]
        │  TB-1: HTTPS/HTTP + HttpOnly SameSite=Lax Cookie + Next.js Security Headers
        ▼
[apps/web / Ingress (/api/* Same-Origin Proxy)]
        │  TB-2: helmet -> json(1mb) / raw(10mb on stub) -> requestContext -> CSRF Origin
        │        -> Redis Rate Limit -> Session Auth -> Workspace Guard -> Role Guard -> Zod
        ▼
[apps/api Modular Express Server & BullMQ Worker]
        │  TB-3: Parameterized Kysely SQL + Composite FKs / Redis Lua / Storage Adapter / Email Adapter
        ▼
[PostgreSQL 16 | Redis 7 | Local/S3 Storage | Email Provider]
```

- **TB-1 (Browser ↔ Ingress / `apps/web`):** Untrusted client input and ambient cookies. Mitigated by `HttpOnly; SameSite=Lax; Path=/` cookies (`Secure` in production) and strict response headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `helmet` CSP).
- **TB-2 (`apps/web` `/api/*` Proxy ↔ `apps/api` Middleware Chain):** Enforces `helmet()`, body size limits (`express.json({ limit: '1mb' })`, bypassed only for `/api/storage/stub/*` which uses `express.raw({ limit: MAX_ATTACHMENT_BYTES })`), `requestContextMiddleware`, `createCsrfOriginMiddleware`, `createRateLimitMiddleware` (auth & invitation acceptance), `createSessionAuthMiddleware`, `createWorkspaceGuardMiddleware`, `requireWorkspaceRole`, and `@orbitdesk/contracts` Zod schemas.
- **TB-3 (`apps/api` `server` & `worker` ↔ Data, Storage & Email Stores):** Enforces parameterized Kysely SQL queries, PostgreSQL composite foreign keys, atomic Redis Lua sliding windows, BullMQ `SHA-256` `jobId` deduplication, `LocalDiskStorageAdapter` path confinement, and `EmailAdapter` isolation.

---

## 4. STRIDE Threat Catalog & Mitigations

### Spoofing (`S`)
| Threat | Boundary | Mitigation (Code / ADR) | Error / Behavior |
| --- | --- | --- | --- |
| Credential brute-force & account timing enumeration | TB-1, TB-2 | `apps/api/src/modules/identity/password.ts` (`scrypt` + `timingSafeEqual` + `DUMMY_PASSWORD_HASH`); `apps/api/src/middleware/rate-limit.ts` on `/api/auth/login` and `/api/auth/register` | `401 INVALID_CREDENTIALS`, `429 RATE_LIMIT_EXCEEDED` + `Retry-After` |
| `Session` cookie forgery or replay after logout/expiry | TB-1, TB-2 | `apps/api/src/modules/identity/auth.service.ts` (32-byte token, `SHA-256` `token_hash`); `apps/api/src/middleware/session-auth.ts` (`revoked_at` & `expires_at <= now()`) ([ADR-0003](adr/0003-server-sessions-and-same-origin-proxy.md)) | `401 UNAUTHENTICATED`, `401 SESSION_EXPIRED` |
| Cross-site request forgery using ambient cookies | TB-1, TB-2 | `apps/api/src/middleware/csrf-origin.ts` verifies `Origin` (or `Referer` fallback) against `ALLOWED_ORIGINS` on `POST`/`PATCH`/`PUT`/`DELETE` | `403 CSRF_ORIGIN_MISMATCH` |
| `Invitation` hijack by wrong user or replay after revocation/acceptance/expiry | TB-2 | `apps/api/src/modules/identity/invitation.service.ts` enforces case-insensitive email match, single-use `accepted_at`, `revoked_at`, and 7-day `expires_at` | `422 INVITATION_EMAIL_MISMATCH`, `410 INVITATION_REVOKED`, `422 INVITATION_EXPIRED`, `409 INVITATION_ALREADY_ACCEPTED` |

### Tampering (`T`)
| Threat | Boundary | Mitigation (Code / ADR) | Error / Behavior |
| --- | --- | --- | --- |
| Cross-tenant relational linking in database | TB-3 | Composite FKs `(workspace_id, entity_id)` in `db/migrations/0002..0006.sql` ([ADR-0005](adr/0005-explicit-workspace-scoping-and-composite-fks.md)) | PostgreSQL `23503` FK violation |
| Mutating a `Work Item` while locked in review or bypassing approval workflow | TB-2, TB-3 | `apps/api/src/modules/work-items/work-items.service.ts` & `work-item-transitions.ts` lock `in_review` items and reject direct transitions to `in_review`/`completed` via `PATCH` | `409 WORK_ITEM_IN_REVIEW_LOCKED`, `422 INVALID_STATUS_TRANSITION` |
| Lost updates or concurrent double-approval race | TB-3 | Atomic `WHERE version = $expected` optimistic concurrency; `FOR UPDATE` row lock + partial unique index `approvals_one_pending_per_work_item_idx` in `db/migrations/0005_approvals.sql` | `409 VERSION_CONFLICT`, `409 APPROVAL_ALREADY_DECIDED` |
| Storage path traversal or `Content-Disposition` header injection | TB-2, TB-3 | `apps/api/src/modules/work-items/storage-adapter.ts` (`assertValidStorageKey`, `resolveObjectPath` confinement); `attachments.service.ts` (`buildContentDisposition` + `SHA-256` checksum) | `400 INVALID_STORAGE_KEY`, sanitized `attachment; filename=...` |

### Repudiation (`R`)
| Threat | Boundary | Mitigation (Code / ADR) | Error / Behavior |
| --- | --- | --- | --- |
| Unaudited governance, role, or work-item mutations | TB-3 | Transactional `appendAuditEntry` (`apps/api/src/modules/identity/audit.repo.ts`) across workspace, membership, invitation, work-item, approval, comment, and attachment writes; no `DELETE` routes on `work_items`, `comments`, or `audit_entries` | Immutable `audit_entries` rows |
| Missing or duplicated notification side effects | TB-3 | Transactional `outbox_events` with unique `idempotency_key` in the same DB transaction ([ADR-0004](adr/0004-transactional-outbox-for-notifications.md)) | Exactly-once observable `Notification` effect |
| Untraceable requests or secret leakage in logs | TB-2, TB-3 | `apps/api/src/lib/logger.ts` emits structured JSON with `requestId`, `actorUserId`, `workspaceId`, `REDACT_PATHS`, and `sanitizeRequestPath` | Sensitive headers/tokens redacted |

### Information Disclosure (`I`)
| Threat | Boundary | Mitigation (Code / ADR) | Error / Behavior |
| --- | --- | --- | --- |
| Cross-workspace IDOR across queues, details, `?q=` search, comments, attachments, approvals, members, invitations, and audit entries | TB-2, TB-3 | `apps/api/src/middleware/workspace-guard.ts` verifies live `Membership`; every repository query scopes explicitly by `workspace_id` ([ADR-0005](adr/0005-explicit-workspace-scoping-and-composite-fks.md)) | `403 WORKSPACE_ACCESS_DENIED`, `404 RESOURCE_NOT_FOUND` |
| Cross-user `Notification` snooping within the same workspace | TB-2, TB-3 | `apps/api/src/modules/notifications/notifications.repo.ts` scopes all queries and `markRead` by `workspace_id` AND `recipient_user_id = req.auth.user.id` | `404 RESOURCE_NOT_FOUND` |
| Stack-trace or SQL error leakage to clients | TB-2 | `apps/api/src/middleware/error-handler.ts` sanitizes unhandled errors to RFC 9457 `application/problem+json` with `requestId` | `500 INTERNAL_SERVER_ERROR` (no stack trace) |
| Raw `Invitation` token leakage in logs or production API responses | TB-2 | `sanitizeRequestPath` in `logger.ts` redacts `/api/invitations/:token/accept`; `includeRawToken: env.NODE_ENV !== 'production'` in `apps/api/src/server.ts` | `[REDACTED]` in logs; omitted in prod |
| OpenAPI interactive UI exposed in production | TB-2 | `ENABLE_API_DOCS` defaults to `false` in production (`apps/api/src/config/env.ts`, `apps/api/src/app.ts`) | `404 RESOURCE_NOT_FOUND` on `/api/docs` |

### Denial of Service (`D`)
| Threat | Boundary | Mitigation (Code / ADR) | Error / Behavior |
| --- | --- | --- | --- |
| Auth & invitation endpoint request flooding | TB-1, TB-2 | `apps/api/src/middleware/rate-limit.ts` Redis Lua sliding window on `/api/auth/login`, `/api/auth/register`, `/api/invitations/:token/accept`; fails closed if Redis errors | `429 RATE_LIMIT_EXCEEDED` + `Retry-After`, `503 DEPENDENCY_UNAVAILABLE` |
| Oversized JSON or attachment payloads | TB-2 | `express.json({ limit: '1mb' })` in `app.ts`; `createAttachmentBodySchema` (`MAX_ATTACHMENT_BYTES = 10_485_760`) and `express.raw({ limit: MAX_ATTACHMENT_BYTES })` in `work-items.routes.ts` | `422 VALIDATION_ERROR`, `413 PAYLOAD_TOO_LARGE` |
| Malformed full-text search queries or unbounded page sizes | TB-2, TB-3 | `websearch_to_tsquery('english', q)` in `work-items.repo.ts` safely parses arbitrary user strings; `limit <= 100` enforced by Zod | Safe `200` / `422 VALIDATION_ERROR` |
| Poison jobs crashing notification delivery | TB-3 | `apps/api/src/modules/notifications/notification-worker.ts` enforces 5-attempt exponential backoff (`1s..10m`); `outbox_events` remains durable in PostgreSQL | Bounded retries, `failed` status after 5 attempts |

### Elevation of Privilege (`E`)
| Threat | Boundary | Mitigation (Code / ADR) | Error / Behavior |
| --- | --- | --- | --- |
| `Member` invoking `Owner`/`Admin` management routes | TB-2 | `requireWorkspaceRole(['owner', 'admin'])` in `membership.routes.ts` & `invitation.routes.ts` | `403 INSUFFICIENT_ROLE` |
| `Admin` granting/revoking `Owner` role or modifying/removing an `Owner` | TB-2, TB-3 | `apps/api/src/modules/identity/membership.service.ts` & `invitation.service.ts` enforce `Owner`-only governance | `403 INSUFFICIENT_ROLE` |
| Self-approval by `Work Item` requester (any role) | TB-2, TB-3 | `apps/api/src/modules/work-items/approvals.service.ts` blocks `approverId === requesterId` on submit and `actor.userId === requesterId` on decide | `403 SELF_APPROVAL_FORBIDDEN` |
| Non-designated `Member` deciding a `Pending` `Approval` | TB-2, TB-3 | `approvals.service.ts` restricts `member` decisions to `pendingApproval.approverId === actor.userId` | `403 INSUFFICIENT_ROLE` |
| Orphaning a `Workspace` without an `Owner` | TB-3 | `assertNotLastOwner` with `FOR UPDATE` workspace-row lock in `membership.service.ts` | `409 LAST_OWNER_PROTECTED` |
| Stale privileges or pending approver assignments after mid-session downgrade/removal | TB-2, TB-3 | `workspace-guard.ts` queries live `memberships` on every request; `unassignPendingApprover` & `clearMemberWorkItemAssignments` run in the same DB transaction ([DECISIONS.md](DECISIONS.md#decision-007--transactional-approver-and-assignee-cleanup-on-membership-downgraderemoval)) | Immediate `403`, `approver_id = null` |
| Stored XSS via uploaded attachments | TB-1, TB-2 | `ALLOWED_ATTACHMENT_MIME_TYPES` excludes `text/html` and `image/svg+xml`; downloads enforce `Content-Disposition: attachment` and `X-Content-Type-Options: nosniff` | `422 VALIDATION_ERROR`, forced download |

---

## 5. Residual Risks & Milestone 3 Controls

- **Broad Authenticated API Rate Limiting:** Auth and invitation endpoints are rate-limited in Redis; general authenticated workspace API rate limiting and DDoS mitigation will be enforced at the AWS ALB / WAF layer in Milestone 3 (`infra/terraform/`).
- **Direct Object Storage & Malware Scanning:** Local development uses `LocalDiskStorageAdapter`; direct S3 presigned uploads (`STORAGE_DRIVER=s3`) and asynchronous malware scanning are deferred to Milestone 3 AWS staging.
- **Enterprise Auth Enhancements:** Multi-factor authentication (MFA), self-service password reset, and OIDC/SAML SSO remain post-60-day roadmap items.

---

## 6. Automated Verification Mapping

All STRIDE controls above are verified by the automated negative security suite (`npm run test:security`):
- **[`tests/security/http-and-rbac-boundaries.security.test.ts`](../tests/security/http-and-rbac-boundaries.security.test.ts):** Always-run Supertest suite covering cross-workspace IDOR (`403`/`404`), cross-user notifications, unauthenticated/tampered/revoked/expired sessions (`401`), CSRF Origin checks (`403`), security headers & log redaction, RBAC/self-approval/Last-Owner/`in_review` guards (`403`/`409`/`422`), attachment MIME/size/path-traversal/download headers (`400`/`413`/`422`), and sliding-window rate limiting (`429`/`503`).
- **[`tests/security/postgres-redis-isolation.security.test.ts`](../tests/security/postgres-redis-isolation.security.test.ts):** Full-stack PostgreSQL 16 + Redis 7 suite covering database composite FK enforcement (`23503`), `tsvector` `?q=` tenant isolation and adversarial query handling, session revocation, transactional downgrade/removal `approver_id`/`assignee_id` cleanup, Last-Owner Guard under `FOR UPDATE`, and live Redis Lua sliding-window rate limiting.
