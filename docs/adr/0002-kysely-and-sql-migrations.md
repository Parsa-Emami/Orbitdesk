# Use Kysely and raw SQL migrations for PostgreSQL

**Status** — Accepted.

## Context

PostgreSQL is the system of record for workspaces, memberships, work items, approvals, and audit history. The architecture requires explicit, atomic transactions and predictable query behavior under controlled load testing.

## Decision

Write schema changes as plain SQL files in `db/migrations/` and use Kysely over `pg` as the typed query builder in `apps/api`, rather than adopting a full ORM such as Prisma or TypeORM.

## Considered Options

- **Prisma ORM**: Fast initial scaffolding, but abstracts transaction and SQL details and couples migration workflow to Prisma's schema engine.
- **Kysely + plain SQL migrations**: Keeps SQL transparent, keeps `db/migrations/` independent of application code, and preserves strict TypeScript types without runtime ORM magic.

## Consequences

Every table and constraint change requires authoring explicit SQL migration files and keeping Kysely database type definitions in sync, in exchange for full control over indexes, locks, and atomic transactions.
