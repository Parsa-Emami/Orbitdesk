# apps/api/src/modules/notifications

Workspace-scoped in-app notifications, transactional outbox events, and the BullMQ notification worker.

## API

- `GET /api/workspaces/:workspaceId/notifications` — cursor-paginated feed for the current user, newest first, with `unreadCount`.
- `POST /api/workspaces/:workspaceId/notifications/:notificationId/read` — idempotently marks one notification read.
- `POST /api/workspaces/:workspaceId/notifications/read-all` — marks all unread notifications for the current user in the workspace read.

Every query filters by both `workspace_id` and `recipient_user_id`; notifications belonging to another user or workspace are never exposed. A notification owned by another recipient returns `404` rather than revealing its existence.

## Outbox and delivery

Domain mutations write `outbox_events` inside the same PostgreSQL transaction, using deterministic idempotency keys. The worker relays due events to BullMQ, persists in-app notifications with `ON CONFLICT (idempotency_key) DO NOTHING`, and sends one email per event through the pluggable `EmailAdapter`.

`invitation.created` is email-only: it writes an `invitation.created` outbox event without a raw invitation token and never creates an in-app notification row.

## Files

- `notifications.repo.ts` — workspace-scoped queries, cursor pagination, unread counts, read mutations.
- `notifications.routes.ts` — authenticated workspace routes.
- `outbox.repo.ts` — transactional outbox persistence and event formatting.
- `notification-worker.ts` — BullMQ relay/consumer with retry and graceful shutdown.
- `email-adapter.ts` — `EmailAdapter` interface and deterministic dev/test stub.
