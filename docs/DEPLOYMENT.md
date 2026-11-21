# Deployment

## 1. Environments
- **Development (Local):**
  - **Target:** Developer workstation via `npm run dev` + `infra/docker/docker-compose.yml` (PostgreSQL 16, Redis 7, and optional OpenTelemetry Collector/Jaeger profile).
  - **URLs:** Web `http://localhost:3000` (proxying `/api/*` → `http://localhost:4000`).
- **CI (Ephemeral Test):**
  - **Target:** GitHub Actions runner with service containers for PostgreSQL and Redis.
  - **Purpose:** Runs lint, typecheck, SQL migrations, seed fixtures, Vitest unit/integration/security suites, and Playwright E2E tests on every pull request.
- **Staging (Milestone 3 — 90 Days):**
  - **Target:** AWS environment provisioned via modular Terraform in `infra/terraform/envs/staging/` ([ADR-0006](adr/0006-ecs-fargate-staging-over-eks.md)):
    - **Ingress:** AWS Application Load Balancer (HTTPS; `/api/*` → `api` target group, `/*` → `web` target group for strict same-origin cookie routing).
    - **Compute:** Amazon ECS Fargate services (`orbitdesk-web`, `orbitdesk-api`, `orbitdesk-worker`).
    - **Data & Messaging:** Amazon RDS for PostgreSQL (Multi-AZ optional, automated backups + PITR), Amazon ElastiCache for Redis, Amazon S3 (attachments), Amazon SES (outbound email).
  - **URL:** `[TBD — needs decision]` (staging domain / ALB DNS name).
- **Production:**
  - **Target:** Reusable Terraform modules from `infra/terraform/modules/` (`[TBD — needs decision]` if provisioned after 90-day staging baseline).

## 2. Deployment Process
1. **Verify Quality Gates:** Run `npm run lint`, `npm run typecheck`, `npm test`, `npm run test:security`, `npm run build`, and `npm run test:e2e`.
2. **Build Immutable Container Images:** Build multi-stage Docker images (`infra/docker/`) for `web` and `api` (used for both `server` and `worker` entrypoints) tagged with the exact Git commit SHA (`git rev-parse --short HEAD`) and image digest.
3. **Provision / Update Infrastructure:** Run `terraform plan` and `terraform apply` against S3 remote state (`infra/terraform/envs/staging`).
4. **Apply Database Migrations Safely:** Run forward-compatible SQL migrations (`db/migrations/`) as a one-off ECS Fargate migration task before shifting traffic to new service tasks.
5. **Deploy Services:** Update ECS Fargate task definitions for `orbitdesk-api`, `orbitdesk-worker`, and `orbitdesk-web` with the new immutable image tag; wait for ALB health checks (`/api/health/ready`) to pass.
6. **Verify Release Evidence:** Execute smoke tests, record commit SHA, synthetic fixture version, and observed SLO metrics as required by [ROADMAP.md](ROADMAP.md).

## 3. Rollback & Production Checklist
- **Application Rollback (Immutable Image Tag):**
  1. Pin `orbitdesk-api`, `orbitdesk-worker`, and `orbitdesk-web` task definitions back to the previous known-good Git SHA / container image digest via Terraform or ECS deployment update.
  2. Verify `/api/health/ready` returns `200 OK` and run the critical-flow Playwright smoke test.
- **Database Restore Drill (RDS PITR / Snapshot Evidence):**
  1. Restore the latest RDS automated snapshot or Point-in-Time Recovery (PITR) target to an isolated temporary RDS instance (`orbitdesk-staging-restore-drill`).
  2. Run verification queries confirming `workspaces`, `work_items`, `approvals`, and `audit_entries` integrity and record restore duration (RTO) and recovery window (RPO).
- **Pre-Release Checklist:**
  - [ ] All CI tests (`unit`, `integration`, `security`, `e2e`) and `k6` load baseline pass
  - [ ] Container images built and pinned by immutable commit SHA / digest
  - [ ] SQL migrations in `db/migrations/` are backward-compatible with the currently running task revision
  - [ ] Environment variables and secrets verified against [ENVIRONMENT.md](ENVIRONMENT.md)
  - [ ] OpenTelemetry traces, structured logs, and health endpoints verified post-deploy
