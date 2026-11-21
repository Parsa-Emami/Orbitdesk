# Transactional outbox and BullMQ for idempotent notifications

**Status** — Accepted.

## Context

Notifications must be triggered asynchronously on work-item and approval changes, and retries must preserve a single observable effect. Enqueuing directly to Redis outside the PostgreSQL transaction risks lost jobs on crash or phantom jobs on rollback.

## Decision

Write notification and outbox records with a unique `idempotency_key` inside the same PostgreSQL transaction as the domain mutation, and use a BullMQ worker on Redis to process and deliver pending outbox entries with pluggable transport adapters.

## Considered Options

- **Direct BullMQ enqueue after commit**: Simpler initially, but vulnerable to dual-write drift if the process fails between DB commit and Redis push.
- **PostgreSQL-only polling**: Avoids Redis for jobs, but adds polling latency and misses Redis-backed retry/backoff coordination planned in the architecture.

## Consequences

Background delivery guarantees at-least-once execution with idempotent consumer/DB deduplication, and `apps/api` requires a dedicated worker process alongside the HTTP server starting in the 60-day milestone.
