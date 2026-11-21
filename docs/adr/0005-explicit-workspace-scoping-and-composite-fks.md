# Explicit workspace scoping and composite foreign keys over PostgreSQL RLS

**Status** — Accepted.

## Context

Orbitdesk must guarantee strict workspace isolation (`Cross-workspace denial`) across all queries, mutations, and controlled load tests under pooled database connections.

## Decision

Enforce tenant boundaries in PostgreSQL with an explicit `workspace_id` column on every tenant-owned table and composite foreign keys `(workspace_id, entity_id)` between related tables, paired with workspace-scoped repository helpers in Kysely that require `workspaceId` as an explicit parameter—rather than relying on PostgreSQL Row-Level Security (RLS) session variables.

## Considered Options

- **PostgreSQL Row-Level Security (`SET LOCAL`)**: Enforces filtering via DB session policies, but adds transaction-scoped variable boilerplate around connection pooling and obscures query plans during load diagnostics.
- **Explicit `workspace_id` + composite foreign keys**: Prevents cross-workspace references at the relational constraint level while keeping every SQL query explicit, index-friendly, and connection-pool agnostic.

## Consequences

Every tenant-scoped table and index must lead with or include `workspace_id`, and cross-workspace relational links are structurally rejected by PostgreSQL even if application code has a bug.
