# Testing Strategy

## 1. Testing Goals & Tools
- **Critical Functionality (Must Never Regress):**
  1. Workspace isolation (`Cross-workspace denial` across every read, mutation, and `tsvector` search query).
  2. Atomic `Approval` state transitions, optimistic concurrency (`version` conflict detection), and self-approval denial.
  3. Immediate effect of session revocation, role downgrades, last-owner protection, and member removal (including automatic unassignment from pending approvals).
  4. Single observable effect of `Notification` delivery across BullMQ/outbox retries (`idempotency_key`).
  5. Keyboard operability and accessible loading/error states on core web journeys.
- **Unit Tool:** `Vitest` (domain state machines, role policy guards, Zod contract schemas, UI component unit tests)
- **Integration & Security Tool:** `Vitest` + `Supertest` running against real PostgreSQL and Redis containers via `infra/docker/docker-compose.yml`
- **E2E & Accessibility Tool:** `Playwright` + `@axe-core/playwright` (`tests/e2e/`)
- **Load Baseline Tool:** `k6` (`tests/load/`)

## 2. Test Structure & Scope
```text
tests/
├── e2e/                  # Playwright browser journeys, keyboard navigation & cross-workspace UI denial
├── load/                 # k6 controlled API & PostgreSQL load baseline scripts
└── security/             # Automated negative security suites (isolation, role downgrade, session revocation, self-approval)
apps/
├── api/src/modules/*/    # Co-located *.test.ts (unit) and *.integration.test.ts (Supertest + real Postgres/Redis)
└── web/src/              # *.test.ts(x) and lib/*.test.ts component & accessibility unit tests
packages/
└── contracts/            # Zod schema & OpenAPI contract verification tests
```
- **Unit:** Pure domain transition rules (`open` → `in_review` → `completed`/`open`/`rejected`), role permission matrices, and Zod validation edge cases.
- **Integration (`apps/api` & `tests/security`):** Full HTTP request → Express middleware → Kysely PostgreSQL transaction → `audit_entries` & `outbox_events` verification → BullMQ worker deduplication against real Postgres & Redis.
- **E2E (`tests/e2e`):** Authenticated browser flows through Next.js (`/w/[workspaceSlug]/*` and `/api/*` proxy), keyboard-only navigation checks, and cross-workspace denial verification.
- **Load (`tests/load`):** Controlled concurrent read/write/approval workload verifying `p95 < 250ms` and zero race-condition invariant violations.

## 3. Critical Flows & Coverage Priorities
- **Milestone 1 (30 Days) Required Evidence:**
  - Authenticated member completes core `Work Item` creation and lifecycle journey.
  - Cross-workspace request by a member of Workspace A against Workspace B is denied (`403`) in both API integration and Playwright browser tests.
  - Core queue and creation/detail flow passes keyboard-only navigation and accessible error/loading assertions.
- **Milestone 2 (60 Days) Required Evidence:**
  - Approval transitions (`Approved`, `ChangesRequested`, `Rejected`), self-approval denial, concurrent `version` conflict (`409`), and member-removal approver cleanup pass integration and Playwright tests.
  - Repeated execution of the same notification outbox job produces exactly 1 row in `notifications` and 1 outbound email adapter record.
  - Search queries (`?q=`) return matches strictly from the caller's workspace.
- **Coverage Target:** `>= 85%` line/branch coverage on `apps/api/src/modules/*` and `packages/contracts`; `100%` pass rate on security negative tests in `tests/security/`.

## 4. Verification Commands & Definition of Done
- **Install:** `npm install`
- **Test (Unit & Integration):** `npm test`
- **Test (Security Suite):** `npm run test:security`
- **Test (Playwright E2E):** `npm run test:e2e`
- **Test (k6 Load Baseline):** `npm run test:load`
- **Lint:** `npm run lint`
- **Typecheck:** `npm run typecheck`
- **Build:** `npm run build`
- **Done:** All commands pass against a clean PostgreSQL + Redis environment with zero regressions on the 4 core architecture invariants.
