# Deployment

## 1. Environments
- **Development (Local):**
  - **Target:** Developer workstation via `npm run dev` + `infra/docker/docker-compose.yml` (PostgreSQL 16 and Redis 7 by default, plus optional profiles: `--profile otel` with `grafana/otel-lgtm`, `--profile storage` with MinIO, and `--profile mail` with Mailpit).
  - **URLs:** Web `http://localhost:3000` (proxying `/api/*` → `http://localhost:4000`).
- **CI (Ephemeral Test & Release Validation):**
  - **Target:** GitHub Actions runner with service containers for PostgreSQL and Redis.
  - **Purpose:** Runs lint, typecheck, SQL migrations, seed fixtures, Vitest unit/integration/security suites, Playwright E2E tests, `docker build` and the production Compose image rollback drill, and `terraform fmt -check` / `terraform validate` on every pull request; publishes immutable `orbitdesk-api` and `orbitdesk-web` container images to GitHub Container Registry (`ghcr.io`) on `v*` release tags.
- **Self-Hosted Production (Docker Compose):**
  - **Target:** Single-host or VM deployment via `infra/docker/docker-compose.prod.yml` running `web`, `api`, `worker`, one-shot `migrate`, `postgres`, and `redis` (with optional `otel` and `storage` profiles).
  - **Ingress:** `apps/web` proxies `/api/*` same-origin to `INTERNAL_API_ORIGIN=http://api:4000` per [ADR-0003](adr/0003-server-sessions-and-same-origin-proxy.md). Deployers place their preferred TLS reverse proxy (Caddy, Nginx, or Traefik) in front of port `3000`.
- **AWS Cloud Blueprint (ECS Fargate via Terraform):**
  - **Target:** Deployer-owned AWS environment provisioned via modular Terraform in `infra/terraform/modules/` and `infra/terraform/envs/staging/` ([ADR-0006](adr/0006-ecs-fargate-staging-over-eks.md)):
    - **Ingress:** AWS Application Load Balancer (HTTPS; `/api/*` → `api` target group, `/*` → `web` target group for strict same-origin cookie routing).
    - **Compute:** Amazon ECS Fargate services (`orbitdesk-web`, `orbitdesk-api`, `orbitdesk-worker`) and one-off migration task.
    - **Data & Messaging:** Amazon RDS for PostgreSQL (automated backups + PITR), Amazon ElastiCache for Redis, Amazon S3 (attachments), Amazon SES (outbound email).
  - **Configuration:** Parameterized with zero hardcoded account IDs or domains — default `aws_region = "us-east-1"`, partial S3 backend configured via `backend.hcl.example` (`terraform init -backend-config=backend.hcl`), and environment values supplied via `terraform.tfvars.example` (e.g., `staging.example.com`, `noreply@example.com`).

## 2. Deployment Process
1. **Verify Quality Gates:** Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:security`, `npm run build`, and `npm run test:e2e`.
2. **Build Immutable Container Images:** Build multi-stage Docker images (`infra/docker/`) for `web` and `api` (shared by `server`, `worker`, and `migrate` entrypoints) tagged with the exact Git commit SHA (`git rev-parse --short HEAD`) and/or release tag (`v1.0.0`).
3. **Provision / Update Infrastructure:**
   - **Self-Hosted:** Configure `.env` from `.env.example` and bring up `infra/docker/docker-compose.prod.yml` (which runs forward-compatible migrations before starting `api`/`worker`/`web`).
   - **AWS ECS Fargate:** Run `terraform init -backend-config=backend.hcl`, `terraform plan`, and `terraform apply` in `infra/terraform/envs/staging`.
4. **Apply Database Migrations Safely:** Run forward-compatible SQL migrations (`db/migrations/`) as a one-off container/ECS Fargate migration task before shifting traffic to new service tasks.
5. **Deploy Services:** Update container image tags on `orbitdesk-api`, `orbitdesk-worker`, and `orbitdesk-web`; wait for health checks (`/api/health/ready`) to return `200 OK`.
6. **Verify Release Evidence:** Execute smoke tests, record commit SHA, synthetic fixture version, and observed SLO metrics as required by [ROADMAP.md](ROADMAP.md).

## 3. Rollback & Restore Drills
See [RUNBOOKS.md](RUNBOOKS.md) for copy-pasteable operational commands covering local restore drills (`npm run drill:restore`), AWS RDS Point-in-Time Recovery (PITR), self-hosted image rollback, and AWS ECS task-definition rollback.

- **Application Rollback (Immutable Image Tag):**
  1. Pin `orbitdesk-api`, `orbitdesk-worker`, and `orbitdesk-web` back to the previous known-good Git SHA / container image digest (in `docker-compose.prod.yml` env/image tags for self-hosted, or Terraform/ECS task definitions on AWS).
  2. Verify `/api/health/ready` returns `200 OK` and run the critical-flow smoke check.
- **Database Restore Drill (Local Reproducible & AWS RDS PITR):**
  - **Local Reproducible Drill (Open-Source Verification):**
    1. Run `npm run drill:restore` against the local Docker Compose PostgreSQL container (`pg_dump -Fc` snapshot → restore into a clean temporary database).
    2. Confirm `workspaces`, `work_items`, `approvals`, and `audit_entries` counts and composite FK invariants match, and record elapsed restore duration (RTO).
  - **AWS RDS PITR / Snapshot Drill (Cloud Deployers):**
    1. Restore the latest RDS automated snapshot or Point-in-Time Recovery (PITR) target to an isolated temporary RDS instance (`orbitdesk-staging-restore-drill`).
    2. Run the same integrity verification queries and record observed RTO and RPO.
- **Pre-Release Checklist:**
  - [ ] All CI tests (`unit`, `integration`, `security`, `e2e`), `docker build`, `terraform validate`, and `k6` load baseline pass
  - [ ] Container images built and pinned by immutable commit SHA / digest (published to `ghcr.io` on `v*` tags)
  - [ ] SQL migrations in `db/migrations/` are backward-compatible with the currently running task revision
  - [ ] Environment variables and secrets verified against [ENVIRONMENT.md](ENVIRONMENT.md)
  - [ ] OpenTelemetry traces/metrics (when `OTEL_EXPORTER_OTLP_ENDPOINT` is configured), structured logs, and health endpoints verified post-deploy
