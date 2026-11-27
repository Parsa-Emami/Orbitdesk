# Automated Negative Security Suite (`tests/security/`)

Automated negative security tests verifying Orbitdesk's [STRIDE Threat Model](../../docs/THREAT_MODEL.md) and [Security Guidelines](../../docs/SECURITY.md).

## Suite Structure

1. **`http-and-rbac-boundaries.security.test.ts`** (Always runs — no external DB/Redis required)
   - Exercises real Express middlewares, routers, Zod schemas (`@orbitdesk/contracts`), domain services, `LocalDiskStorageAdapter`, and sliding-window rate limiter via Supertest.
   - Covers cross-workspace IDOR (`403`/`404`), cross-user notification isolation, unauthenticated/tampered/revoked/expired sessions (`401`), CSRF Origin checks (`403`), security headers & token redaction, RBAC / self-approval / Last-Owner / `in_review` locks (`403`/`409`/`422`), attachment MIME/size/path-traversal/download headers (`400`/`413`/`422`), and rate-limit enforcement (`429`/`503`).
2. **`postgres-redis-isolation.security.test.ts`** (Live PostgreSQL 16 + Redis 7 integration)
   - Exercises database-level composite foreign keys (`23503`), `tsvector` `?q=` full-text search tenant isolation, session revocation, transactional role-downgrade/member-removal cleanup (`approver_id` / `assignee_id`), `FOR UPDATE` Last-Owner Guard, and live Redis Lua sliding-window rate limiting.

## Execution Modes

- **Run security suite:**
  ```bash
  npm run test:security
  ```
- **Enforce live PostgreSQL + Redis execution (CI / Docker Compose):**
  Start local services via `docker compose -f infra/docker/docker-compose.yml up -d`, then run:
  ```bash
  REQUIRE_SECURITY_INFRA=true npm run test:security
  ```
  When `CI=true` or `REQUIRE_SECURITY_INFRA=true`, `postgres-redis-isolation.security.test.ts` never skips and fails hard if PostgreSQL or Redis is unreachable. Locally without Docker, only the live-infra suite is skipped while `http-and-rbac-boundaries.security.test.ts` runs unconditionally.
