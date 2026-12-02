# Release Evidence

Verified operational, rollback, database restore, load-baseline, and observability evidence recorded from live local execution.

---

## 1. Release Metadata

| Item | Observed Value |
| --- | --- |
| **Git Commit SHA** | `3709c27` (plus working-tree review fixes) |
| **Branch** | `main` |
| **Node.js Version** | `v24.19.0` |
| **SQL Migrations** | `7` files (`0001_users_and_sessions.sql` through `0007_work_items_requester_fk.sql`) |
| **Seed Fixture** | `db/seeds/seed.ts` — `Seeded workspaces (acme-ops, beta-studio), 5 users, and 5 work items.` |

---

## 2. Database Backup & Restore Drill (`npm run drill:restore`)

- **Command:** `npm run drill:restore` (`tsx scripts/drills/db-restore-drill.ts`)
- **Mode:** `docker compose exec postgres (server PG 16, host pg_dump 18)`
- **Row Count Parity (Source vs. Restored):**
  - `workspaces`: `97`
  - `work_items`: `111`
  - `approvals`: `26`
  - `audit_entries`: `314`
- **Composite FK & Invariant Checks:**
  - `work_items_requester_membership`: `0` violations
  - `work_items_assignee_membership`: `0` violations
  - `approvals_work_item_composite_fk`: `0` violations
  - `approvals_single_pending_per_work_item`: `0` violations
  - `audit_entries_workspace_and_actor`: `0` violations
  - Composite FK constraints verified in `pg_constraint`: `3`
- **Measured RTO:** `788 ms`
- **Cleanup:** Isolated temporary database `orbitdesk_restore_drill_<ts>` dropped and verified absent (`0` stray databases remaining).

---

## 3. Immutable Image Rollback Drill (`npm run drill:rollback`)

- **Command:** `npm run drill:rollback` (`tsx scripts/drills/image-rollback-drill.ts`)
- **Compose Stack:** `infra/docker/docker-compose.prod.yml` (isolated project on `http://127.0.0.1:13000`)
- **Tag Sequence:** `drill-va-43372c4-1796023706394` (`vA`) → `drill-vb-43372c4-1796023706394` (`vB`) → `drill-va-43372c4-1796023706394` (`vA`)
- **Post-Rollback Health Check:** `GET /api/health/ready` → `200 OK` (`{"data":{"status":"ok","postgres":"up","redis":"up"},"meta":{"requestId":"req_5e0818d3-c715-4f86-9c5d-ac8525847752"}}`)
- **Post-Rollback Critical-Flow & Isolation Checks:**
  - Authenticated login & pre-upgrade work item read (`GET /api/workspaces/<wsA>/work-items`): `200 OK`
  - Cross-workspace isolation check (`GET /api/workspaces/<wsB>/work-items` as User A): `403 Forbidden`
- **Measured Rollback Duration:** `20028 ms`
- **Cleanup:** Drill containers, volumes (`down -v --remove-orphans`), and temporary `vA`/`vB` image tags removed cleanly.

---

## 4. `k6` Load Baseline (`tests/load/baseline.js`)

- **Command:** `docker run --rm --network host -v "$(pwd):/work" -w /work grafana/k6 run tests/load/baseline.js`
- **Configuration:** `10` looping VUs for `30s` against live `apps/api` (`NODE_ENV=production`) backed by PostgreSQL 16 and Redis 7
- **Observed Results:**
  - `http_req_duration` `p(95)`: `7.25 ms` (SLO `< 250 ms` — **PASS**)
  - `http_req_duration` `avg` / `med` / `max`: `3.44 ms` / `2.78 ms` / `69.11 ms`
  - `http_req_failed` rate: `0.00%` (`0` out of `5879` requests; SLO `< 0.5%` — **PASS**)
  - Checks succeeded: `100.00%` (`5878` out of `5878`: list `200`, search `200`, detail `200`, notifications `200`, create `201`)
  - Total iterations: `1399` (`46.2125/s`), total HTTP requests: `5879` (`194.198206/s`)

---

## 5. OpenTelemetry Verification (`grafana/otel-lgtm`)

- **Backend:** `docker compose -f infra/docker/docker-compose.yml --profile otel up -d otel-lgtm`
- **API Configuration:** `OTEL_SERVICE_NAME=orbitdesk-api`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://127.0.0.1:4318` (opt-in no-op when unset)
- **Observed Exports:**
  - **Tempo Traces** (`GET /api/datasources/proxy/uid/tempo/api/search?limit=5`): returned spans with `rootServiceName: "orbitdesk-api"` (e.g., `traceID: "4ed28258591c181741069e03244098"`, `durationMs: 4`).
  - **Prometheus Metrics** (`GET /api/datasources/proxy/uid/prometheus/api/v1/query?query=http_server_request_duration_seconds_count`): returned `status: "success"` with `job: "orbitdesk-api"`, `service_name: "orbitdesk-api"`, `http_request_method: "GET"`, `http_response_status_code: "200"`, value `2789`.

---

## 6. Quality Gates

- `npx eslint .`: exited `0`
- `npm run lint` (`eslint . && prettier --check .`): exited `1` (`prettier --check .` flagged 39 files in this Windows checkout)
- `npm run typecheck` (`tsc --noEmit`): exited `0`
- `npm test` (`vitest run`): exited `0` (`41` test files, `311` tests passed)
- `npm run build` (`npm run build --workspaces --if-present`): exited `0`
