# Database

## 1. Engine & Hosting
- **Engine:** PostgreSQL 16+
- **Access & Migrations:** `Kysely` typed SQL query builder over `pg` in `apps/api`; plain SQL migration files in `db/migrations/` (see [ADR-0002](adr/0002-kysely-and-sql-migrations.md)).
- **Hosting:** Docker Compose (`postgres:16-alpine`) in local development and CI; Amazon RDS for PostgreSQL (with automated backups and PITR) in AWS staging (`infra/terraform/`).

## 2. Naming Conventions
- **Tables / Columns:** `snake_case` plural table names (`workspaces`, `work_items`), `snake_case` column names (`workspace_id`, `created_at`).
- **Primary Keys / Foreign Keys / Timestamps:**
  - Primary keys: `id UUID PRIMARY KEY DEFAULT gen_random_uuid()`
  - Tenant key: `workspace_id UUID NOT NULL REFERENCES workspaces(id)` on every tenant-owned table.
  - Composite uniqueness: Every tenant-owned entity referenced by child tables exposes `UNIQUE (workspace_id, id)` so child tables enforce composite foreign keys `FOREIGN KEY (workspace_id, <entity>_id) REFERENCES <parent>(workspace_id, id)` (see [ADR-0005](adr/0005-explicit-workspace-scoping-and-composite-fks.md)).
  - Timestamps: `created_at TIMESTAMPTZ NOT NULL DEFAULT now()`, `updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`.

## 3. Tables

### `users`
- **Purpose:** Global authenticated user identities.
- **Columns:** `id` (UUID PK), `email` (CITEXT/TEXT UNIQUE NOT NULL, lowercased), `password_hash` (TEXT NOT NULL), `display_name` (TEXT NOT NULL), `last_workspace_id` (UUID NULL), `created_at`, `updated_at`.

### `sessions`
- **Purpose:** Server-side opaque sessions for instant revocation ([ADR-0003](adr/0003-server-sessions-and-same-origin-proxy.md)).
- **Columns:** `id` (UUID PK), `token_hash` (TEXT UNIQUE NOT NULL), `user_id` (UUID NOT NULL FK → `users.id` ON DELETE CASCADE), `ip_address` (TEXT NULL), `user_agent` (TEXT NULL), `expires_at` (TIMESTAMPTZ NOT NULL), `revoked_at` (TIMESTAMPTZ NULL), `created_at`.

### `workspaces`
- **Purpose:** Multi-tenant boundary owning memberships, invitations, work items, approvals, notifications, and audit history.
- **Columns:** `id` (UUID PK), `slug` (TEXT UNIQUE NOT NULL), `name` (TEXT NOT NULL), `created_by_user_id` (UUID NOT NULL FK → `users.id`), `created_at`, `updated_at`.

### `memberships`
- **Purpose:** Links a `User` to a `Workspace` with a workspace-scoped `Role`.
- **Columns:** `id` (UUID PK), `workspace_id` (UUID NOT NULL FK → `workspaces.id` ON DELETE CASCADE), `user_id` (UUID NOT NULL FK → `users.id` ON DELETE CASCADE), `role` (TEXT NOT NULL CHECK `role IN ('owner', 'admin', 'member')`), `created_at`, `updated_at`.
- **Constraints:** `UNIQUE (workspace_id, user_id)`.

### `invitations`
- **Purpose:** Single-use 7-day invitation tokens inviting an email address to join a `Workspace`.
- **Columns:** `id` (UUID PK), `workspace_id` (UUID NOT NULL FK → `workspaces.id` ON DELETE CASCADE), `email` (TEXT NOT NULL, lowercased), `role` (TEXT NOT NULL CHECK `role IN ('owner', 'admin', 'member')`), `token_hash` (TEXT UNIQUE NOT NULL), `invited_by_user_id` (UUID NOT NULL FK → `users.id`), `expires_at` (TIMESTAMPTZ NOT NULL), `accepted_at` (TIMESTAMPTZ NULL), `revoked_at` (TIMESTAMPTZ NULL), `created_at`.

### `work_items`
- **Purpose:** Unified table for workspace `Request`s and `Task`s with optimistic concurrency (`version`) and Full-Text Search vector (`search_vector`).
- **Columns:**
  - `id` (UUID PK)
  - `workspace_id` (UUID NOT NULL FK → `workspaces.id` ON DELETE CASCADE)
  - `kind` (TEXT NOT NULL CHECK `kind IN ('request', 'task')`)
  - `status` (TEXT NOT NULL CHECK `status IN ('open', 'in_progress', 'in_review', 'completed', 'rejected', 'cancelled')`)
  - `priority` (TEXT NOT NULL DEFAULT `'medium'` CHECK `priority IN ('low', 'medium', 'high', 'urgent')`)
  - `title` (TEXT NOT NULL)
  - `description` (TEXT NOT NULL DEFAULT `''`)
  - `requester_id` (UUID NOT NULL)
  - `assignee_id` (UUID NULL)
  - `due_at` (TIMESTAMPTZ NULL)
  - `version` (INTEGER NOT NULL DEFAULT `1` CHECK `version >= 1`)
  - `search_vector` (TSVECTOR GENERATED ALWAYS AS (`to_tsvector('english', coalesce(title, '') || ' ' || coalesce(description, ''))`) STORED)
  - `created_at`, `updated_at`
- **Constraints:**
  - `UNIQUE (workspace_id, id)`
  - `FOREIGN KEY (requester_id) REFERENCES users(id)` (preserves immutable authorship after membership removal; active workspace membership is enforced at creation time)
  - `FOREIGN KEY (workspace_id, assignee_id) REFERENCES memberships(workspace_id, user_id)`

### `approvals`
- **Purpose:** Single-stage approval decision lifecycle attached to a `Work Item` review cycle.
- **Columns:**
  - `id` (UUID PK)
  - `workspace_id` (UUID NOT NULL FK → `workspaces.id` ON DELETE CASCADE)
  - `work_item_id` (UUID NOT NULL)
  - `status` (TEXT NOT NULL CHECK `status IN ('pending', 'approved', 'changes_requested', 'rejected')`)
  - `requested_by_user_id` (UUID NOT NULL)
  - `approver_id` (UUID NULL)
  - `decided_by_user_id` (UUID NULL)
  - `rationale` (TEXT NULL)
  - `decided_at` (TIMESTAMPTZ NULL)
  - `created_at`, `updated_at`
- **Constraints:**
  - `UNIQUE (workspace_id, id)`
  - `FOREIGN KEY (workspace_id, work_item_id) REFERENCES work_items(workspace_id, id) ON DELETE CASCADE`
  - Partial unique index: `CREATE UNIQUE INDEX approvals_one_pending_per_work_item_idx ON approvals (workspace_id, work_item_id) WHERE status = 'pending';`

### `comments`
- **Purpose:** Workspace member discussion messages on a `Work Item`.
- **Columns:** `id` (UUID PK), `workspace_id` (UUID NOT NULL), `work_item_id` (UUID NOT NULL), `author_id` (UUID NOT NULL), `body` (TEXT NOT NULL), `created_at`, `updated_at`.
- **Constraints:** `FOREIGN KEY (workspace_id, work_item_id) REFERENCES work_items(workspace_id, id) ON DELETE CASCADE`.

### `attachment_metadata`
- **Purpose:** File metadata linked to a `Work Item` (bytes stored in S3/stub).
- **Columns:** `id` (UUID PK), `workspace_id` (UUID NOT NULL), `work_item_id` (UUID NOT NULL), `uploaded_by_user_id` (UUID NOT NULL), `file_name` (TEXT NOT NULL), `mime_type` (TEXT NOT NULL), `byte_size` (BIGINT NOT NULL CHECK `byte_size > 0 AND byte_size <= 10485760`), `storage_key` (TEXT UNIQUE NOT NULL), `checksum_sha256` (TEXT NULL), `created_at`.
- **Constraints:** `FOREIGN KEY (workspace_id, work_item_id) REFERENCES work_items(workspace_id, id) ON DELETE CASCADE`.

### `audit_entries`
- **Purpose:** Immutable workspace audit history of state transitions, approval decisions, and membership changes.
- **Columns:** `id` (UUID PK), `workspace_id` (UUID NOT NULL FK → `workspaces.id` ON DELETE CASCADE), `actor_user_id` (UUID NOT NULL FK → `users.id`), `entity_type` (TEXT NOT NULL CHECK `entity_type IN ('workspace', 'membership', 'invitation', 'work_item', 'approval', 'comment', 'attachment')`), `entity_id` (UUID NOT NULL), `action` (TEXT NOT NULL), `metadata` (JSONB NOT NULL DEFAULT `'{}'::jsonb`), `created_at` (TIMESTAMPTZ NOT NULL DEFAULT `now()`).

### `outbox_events`
- **Purpose:** Transactional outbox table guaranteeing at-least-once relay to BullMQ/Redis without dual-write drift ([ADR-0004](adr/0004-transactional-outbox-for-notifications.md)).
- **Columns:** `id` (UUID PK), `workspace_id` (UUID NOT NULL FK → `workspaces.id` ON DELETE CASCADE), `idempotency_key` (TEXT UNIQUE NOT NULL), `event_type` (TEXT NOT NULL), `payload` (JSONB NOT NULL), `status` (TEXT NOT NULL DEFAULT `'pending'` CHECK `status IN ('pending', 'processing', 'delivered', 'failed')`), `attempts` (INTEGER NOT NULL DEFAULT `0`), `last_error` (TEXT NULL), `available_at` (TIMESTAMPTZ NOT NULL DEFAULT `now()`), `delivered_at` (TIMESTAMPTZ NULL), `created_at`.

### `notifications`
- **Purpose:** Workspace-scoped in-app notifications deduplicated by `idempotency_key`.
- **Columns:** `id` (UUID PK), `workspace_id` (UUID NOT NULL FK → `workspaces.id` ON DELETE CASCADE), `recipient_user_id` (UUID NOT NULL FK → `users.id` ON DELETE CASCADE), `work_item_id` (UUID NULL), `idempotency_key` (TEXT UNIQUE NOT NULL), `type` (TEXT NOT NULL), `title` (TEXT NOT NULL), `body` (TEXT NOT NULL), `read_at` (TIMESTAMPTZ NULL), `email_delivered_at` (TIMESTAMPTZ NULL), `created_at`.

## 4. Relationships, Constraints & Indexes
- **Relationships:**
  - `workspaces (1) -> (N) memberships, invitations, work_items, approvals, comments, attachment_metadata, audit_entries, outbox_events, notifications`
  - `work_items (1) -> (N) approvals, comments, attachment_metadata`
- **Key Indexes:**
  - `work_items (workspace_id, status, updated_at DESC)` — Reason: Primary workspace queue filtering & sorting.
  - `work_items (workspace_id, assignee_id, status)` — Reason: Member's assigned queue view.
  - `work_items USING GIN (search_vector)` — Reason: Fast full-text search combined with `workspace_id` predicate.
  - `approvals_workspace_status_approver_idx` on `approvals (workspace_id, status, approver_id)` — Reason: Pending approvals dashboard query.
  - `audit_entries (workspace_id, entity_type, entity_id, created_at DESC)` — Reason: Work-item & workspace audit timeline.
  - `outbox_events (status, available_at) WHERE status IN ('pending', 'failed')` — Reason: Worker polling/relay efficiency.
  - `notifications (workspace_id, recipient_user_id, read_at, created_at DESC)` — Reason: Member unread notifications feed.

## 5. Data Lifecycle & Protection
- **No Hard Delete on Work Items / Audit History:** `work_items` are never physically deleted (use `status = 'cancelled'`). `audit_entries` are append-only (no `UPDATE` or `DELETE` paths in application repositories).
- **Auditing:** Every state-changing transaction on `memberships`, `invitations`, `work_items`, and `approvals` inserts a row into `audit_entries` within the same transaction.
- **Sensitive Data:** Passwords stored strictly as `Argon2id` (or `scrypt`) hashes in `users.password_hash`; session tokens and invitation tokens stored strictly as `SHA-256` hashes (`token_hash`). Raw tokens exist only in transit.
- **Migration Rules:** Every schema change must be authored as a sequential SQL file in `db/migrations/`, tested against local PostgreSQL, and reflected in Kysely database types and this document.
- **Seed Data (`db/seeds/`):** Synthetic multi-workspace fixtures (`Acme Ops` and `Beta Studio`) with `Owner`, `Admin`, and `Member` accounts plus sample `Request`s and `Task`s for deterministic E2E and security isolation tests.
