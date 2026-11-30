# Operational Runbooks

Copy-pasteable operational procedures for database backup/restore drills and immutable application rollbacks across local/self-hosted and AWS ECS Fargate environments.

---

## 1. Local Database Backup & Restore Drill

### Prerequisites
Ensure local Docker Compose PostgreSQL is running, migrated, and seeded:

```bash
docker compose -f infra/docker/docker-compose.yml up -d postgres
npm run db:migrate --workspace=@orbitdesk/api
npx tsx db/seeds/seed.ts
```

### Automated Drill
Run the reproducible restore drill script (`scripts/drills/db-restore-drill.ts`). It takes a custom-format `pg_dump -Fc` snapshot, restores it into an isolated temporary database (`orbitdesk_restore_drill_<timestamp>`), verifies row-count parity and composite FK invariants across `workspaces`, `work_items`, `approvals`, and `audit_entries`, prints the measured RTO in milliseconds, and drops the temporary database:

```bash
npm run drill:restore
```

To target a non-default PostgreSQL instance, override `DATABASE_URL`:

```bash
DATABASE_URL="postgresql://orbitdesk:orbitdesk@127.0.0.1:5432/orbitdesk" npm run drill:restore
```

### Manual `pg_dump` / `pg_restore` Fallback
If you need to run the dump/restore steps manually inside the Docker Compose container:

```bash
# 1. Take custom-format snapshot
docker compose -f infra/docker/docker-compose.yml exec -T -e PGPASSWORD=orbitdesk postgres \
  pg_dump -Fc --no-owner --no-privileges -U orbitdesk -d orbitdesk > /tmp/orbitdesk-backup.dump

# 2. Create isolated temporary database & restore
docker compose -f infra/docker/docker-compose.yml exec -T -e PGPASSWORD=orbitdesk postgres \
  psql -U orbitdesk -d postgres -c "CREATE DATABASE orbitdesk_restore_manual;"

docker compose -f infra/docker/docker-compose.yml exec -T -e PGPASSWORD=orbitdesk postgres \
  pg_restore --no-owner --no-privileges --exit-on-error -U orbitdesk -d orbitdesk_restore_manual \
  < /tmp/orbitdesk-backup.dump

# 3. Verify row counts and composite FK integrity
docker compose -f infra/docker/docker-compose.yml exec -T -e PGPASSWORD=orbitdesk postgres \
  psql -U orbitdesk -d orbitdesk_restore_manual -c "
    SELECT 'workspaces' AS tbl, COUNT(*) FROM workspaces
    UNION ALL SELECT 'work_items', COUNT(*) FROM work_items
    UNION ALL SELECT 'approvals', COUNT(*) FROM approvals
    UNION ALL SELECT 'audit_entries', COUNT(*) FROM audit_entries;
  "

# 4. Clean up temporary database and dump
docker compose -f infra/docker/docker-compose.yml exec -T -e PGPASSWORD=orbitdesk postgres \
  psql -U orbitdesk -d postgres -c "DROP DATABASE IF EXISTS orbitdesk_restore_manual;"
rm -f /tmp/orbitdesk-backup.dump
```

---

## 2. AWS RDS Point-in-Time Recovery (PITR) & Snapshot Restore

The Terraform RDS module (`infra/terraform/modules/rds/main.tf`) provisions `<name_prefix>-postgres` with automated backups and PITR enabled.

1. **Inspect `LatestRestorableTime`:**

```bash
export NAME_PREFIX="orbitdesk-staging"
export AWS_REGION="us-east-1"

aws rds describe-db-instances \
  --region "${AWS_REGION}" \
  --db-instance-identifier "${NAME_PREFIX}-postgres" \
  --query 'DBInstances[0].{Status:DBInstanceStatus,LatestRestorableTime:LatestRestorableTime,Endpoint:Endpoint.Address}'
```

2. **Restore to an isolated drill instance:**

```bash
export RESTORE_TIME="2026-11-30T07:00:00Z" # Replace with target UTC timestamp <= LatestRestorableTime
export DRILL_INSTANCE_ID="${NAME_PREFIX}-postgres-restore-drill"

aws rds restore-db-instance-to-point-in-time \
  --region "${AWS_REGION}" \
  --source-db-instance-identifier "${NAME_PREFIX}-postgres" \
  --target-db-instance-identifier "${DRILL_INSTANCE_ID}" \
  --restore-time "${RESTORE_TIME}" \
  --no-publicly-accessible

aws rds wait db-instance-available \
  --region "${AWS_REGION}" \
  --db-instance-identifier "${DRILL_INSTANCE_ID}"
```

3. **Verify restored data & record RTO/RPO:**
Connect from an authorized bastion/ECS task using the restored endpoint (`DRILL_ENDPOINT`) and run the verification queries for `workspaces`, `work_items`, `approvals`, `audit_entries`, and composite FK invariants. Record observed RTO (time from restore command to verified query) and RPO (`LatestRestorableTime` delta).

4. **Cut over or clean up:**
   - **If promoting after an incident:** Update the Secrets Manager `DATABASE_URL` secret (`database_url_secret_arn`) to point to the restored endpoint and force a new deployment of `${NAME_PREFIX}-api` and `${NAME_PREFIX}-worker`.
   - **If completing a drill:** Delete the temporary drill instance:

```bash
aws rds delete-db-instance \
  --region "${AWS_REGION}" \
  --db-instance-identifier "${DRILL_INSTANCE_ID}" \
  --skip-final-snapshot
```

---

## 3. Self-Hosted Immutable Image Rollback (`docker-compose.prod.yml`)

`infra/docker/docker-compose.prod.yml` deploys `api`, `worker`, and `web` using `${ORBITDESK_IMAGE_TAG:-local}`.

1. **Pin `ORBITDESK_IMAGE_TAG` to the previous known-good immutable tag** (e.g., `sha-a1b2c3d` or `v1.0.0`):

```bash
export ORBITDESK_IMAGE_TAG="sha-<previous-short-sha>"

docker compose -f infra/docker/docker-compose.prod.yml pull api worker web
docker compose -f infra/docker/docker-compose.prod.yml up -d --no-build api worker web
```

2. **Verify readiness:**

```bash
curl -fsS http://127.0.0.1:3000/api/health/ready
```

3. **Migration discipline:** SQL migrations in `db/migrations/` must remain backward-compatible with the previous task revision so rolling back `api`/`worker`/`web` does not require destructive down-migrations.

---

## 4. AWS ECS Task-Definition Rollback

The staging environment (`infra/terraform/envs/staging/`) runs three ECS Fargate services on `${NAME_PREFIX}-cluster`: `${NAME_PREFIX}-api`, `${NAME_PREFIX}-worker`, and `${NAME_PREFIX}-web`.

1. **List recent task definition revisions:**

```bash
export NAME_PREFIX="orbitdesk-staging"
export AWS_REGION="us-east-1"

for svc in api worker web; do
  echo "=== ${NAME_PREFIX}-${svc} ==="
  aws ecs list-task-definitions \
    --region "${AWS_REGION}" \
    --family-prefix "${NAME_PREFIX}-${svc}" \
    --sort DESC \
    --max-items 5
done
```

2. **Roll back all three services to the previous known-good revision:**

```bash
export API_TASK_DEF="${NAME_PREFIX}-api:<prev-rev>"
export WORKER_TASK_DEF="${NAME_PREFIX}-worker:<prev-rev>"
export WEB_TASK_DEF="${NAME_PREFIX}-web:<prev-rev>"

aws ecs update-service --region "${AWS_REGION}" --cluster "${NAME_PREFIX}-cluster" --service "${NAME_PREFIX}-api" --task-definition "${API_TASK_DEF}"
aws ecs update-service --region "${AWS_REGION}" --cluster "${NAME_PREFIX}-cluster" --service "${NAME_PREFIX}-worker" --task-definition "${WORKER_TASK_DEF}"
aws ecs update-service --region "${AWS_REGION}" --cluster "${NAME_PREFIX}-cluster" --service "${NAME_PREFIX}-web" --task-definition "${WEB_TASK_DEF}"

aws ecs wait services-stable \
  --region "${AWS_REGION}" \
  --cluster "${NAME_PREFIX}-cluster" \
  --services "${NAME_PREFIX}-api" "${NAME_PREFIX}-worker" "${NAME_PREFIX}-web"
```

3. **Verify health and reconcile Terraform state:**

```bash
curl -fsS "https://<app_domain>/api/health/ready"
```

Update `image_tag` in `infra/terraform/envs/staging/terraform.tfvars` to the rolled-back immutable tag so the next `terraform apply` does not revert the rollback.
