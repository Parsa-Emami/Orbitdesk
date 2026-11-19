# Orbitdesk architecture

## Primary boundary

Build a modular Express API and a Next.js frontend inside one monorepo. PostgreSQL owns work items, approvals and activity history. Use Redis for bounded coordination, caching and job delivery. Keep role policies and mutations on the API.

## Invariants to verify

A member can act only within an authorized workspace. Approval transitions are validated and atomic. Core journeys support keyboard use and provide accessible error and loading states. Notification retries preserve a single observable effect.

## Directory tree

The directories below are committed with guides that define what belongs there. The guides identify planned modules and do not claim a working runtime.

| Directory | Responsibility |
|---|---|
| [`apps/web/src/features/work-items/`](../apps/web/src/features/work-items/README.md) | Accessible work queues, detail, comments and approval UI. |
| [`apps/api/src/modules/identity/`](../apps/api/src/modules/identity/README.md) | Session lifecycle, membership and workspace role policies. |
| [`apps/api/src/modules/work-items/`](../apps/api/src/modules/work-items/README.md) | Requests, tasks, comments, deadlines and approvals. |
| [`apps/api/src/modules/notifications/`](../apps/api/src/modules/notifications/README.md) | Background notifications, audit links and idempotency. |
| [`packages/contracts/`](../packages/contracts/README.md) | OpenAPI schemas and shared runtime-validated types. |
| [`packages/config/`](../packages/config/README.md) | Shared TypeScript and lint configuration. |
| [`packages/ui/`](../packages/ui/README.md) | Accessible reusable components and visual primitives. |
| [`db/migrations/`](../db/migrations/README.md) | Workspace-scoped PostgreSQL tables, constraints and migrations. |
| [`db/seeds/`](../db/seeds/README.md) | Synthetic teams and sample work items. |
| [`infra/docker/`](../infra/docker/README.md) | Local Compose services and image build context. |
| [`infra/terraform/`](../infra/terraform/README.md) | AWS infrastructure, state plan and staged rollback. |
| [`infra/kubernetes/`](../infra/kubernetes/README.md) | Optional later manifests after cloud baseline. |
| [`tests/e2e/`](../tests/e2e/README.md) | Core work journeys, keyboard paths and decision states. |
| [`tests/load/`](../tests/load/README.md) | Controlled API and database load baseline. |
| [`tests/security/`](../tests/security/README.md) | Workspace isolation, role changes and session verification. |

[Roadmap and acceptance evidence](../ROADMAP.md) · [Architecture decision](adr/0001-foundation.md)
