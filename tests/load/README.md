# tests/load

Controlled API and database load baseline using `k6`.

## Prerequisites

1. Start local PostgreSQL 16 and Redis 7:
   ```bash
   docker compose -f infra/docker/docker-compose.yml up -d
   ```
2. Run migrations and seed the database:
   ```bash
   npm run db:migrate --workspace=@orbitdesk/api
   npx tsx db/seeds/seed.ts
   ```
3. Start the API server:
   ```bash
   npm run dev --workspace=@orbitdesk/api
   ```
4. Install the [`k6`](https://k6.io/docs/get-started/installation/) CLI.

## Running the Baseline

```bash
npm run test:load
```

Or with custom load parameters (e.g., against the Next.js proxy or staging):

```bash
BASE_URL=http://localhost:3000 VUS=20 DURATION=60s npm run test:load
```

## Environment Variables

| Variable | Default | Description |
| --- | --- | --- |
| `BASE_URL` | `http://localhost:4000` | Target API (or web proxy) base URL |
| `ALLOWED_ORIGIN` | `http://localhost:3000` | `Origin` header sent on mutating requests for CSRF validation |
| `VUS` | `10` | Number of virtual users |
| `DURATION` | `30s` | Test duration |
| `WORKSPACE_ID` | `20000000-0000-4000-8000-000000000001` | Seeded `acme-ops` workspace ID |
| `WORK_ITEM_ID` | `30000000-0000-4000-8000-000000000001` | Seeded work item ID for detail reads |
| `TEST_EMAIL` | `alice@acme-ops.example.com` | Seeded workspace owner email |
| `TEST_PASSWORD` | `Orbitdesk-Seed-Password-2026!` | Seeded workspace owner password |
| `COOKIE_NAME` | `orbitdesk_session` | Session cookie name |
| `ENABLE_WRITES` | `true` | When `true`, creates a `task` work item every 5th iteration |

## Design & SLO Thresholds

- **Single Login in `setup()`:** `POST /api/auth/login` is rate-limited to `10` requests per `15` minutes per IP (`ratelimit:auth:login`). `baseline.js` authenticates once in `setup()` and reuses the `orbitdesk_session` cookie across all VU iterations.
- **CSRF Origin Header:** Mutating requests (`POST`) include `Origin: ALLOWED_ORIGIN` to satisfy `csrf-origin` middleware.
- **SLOs Enforced:**
  - `http_req_failed`: `rate<0.005` (< 0.5% error rate)
  - `http_req_duration`: `p(95)<250` (95th percentile latency < 250ms)
