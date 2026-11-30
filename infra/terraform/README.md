# infra/terraform

AWS infrastructure, remote state plan, and staged rollback for Orbitdesk.

## Architecture Summary

Per [ADR-0003](../../docs/adr/0003-server-sessions-and-same-origin-proxy.md) and [ADR-0006](../../docs/adr/0006-ecs-fargate-staging-over-eks.md), Orbitdesk staging runs on **AWS ECS Fargate** behind an **Application Load Balancer (ALB)** with same-origin `/api/*` path routing (`infra/kubernetes/` remains deferred beyond the 90-day roadmap).

### Layout

- `modules/network`: VPC, 2-AZ public/private subnets, NAT gateway, and least-privilege ALB/ECS/RDS/Redis security groups.
- `modules/rds`: Encrypted RDS PostgreSQL 16 instance in private subnets with automated backups (`>= 7` days for PITR).
- `modules/redis`: Encrypted ElastiCache Redis 7 replication group in private subnets.
- `modules/storage`: Versioned, encrypted S3 attachments bucket with strict browser-origin CORS for presigned uploads.
- `modules/ses`: Verified SES sender identity, optional DKIM domain identity, and scoped `ses:SendEmail` / `ses:SendRawEmail` IAM policy.
- `modules/ecr`: ECR repositories (`orbitdesk-api`, `orbitdesk-web`) with immutable image tags and lifecycle cleanup.
- `modules/ecs-alb`: ECS cluster, ALB + HTTPS listener (`/api/*` -> `api`, default -> `web`), IAM roles, CloudWatch log groups, Fargate services (`web`, `api`, `worker`), and one-off `migrate` task definition.
- `envs/staging`: Staging composition wiring all seven modules with a parameterized partial S3 backend.

## Prerequisites

- Terraform `>= 1.9`
- AWS CLI configured with permissions for the target staging account
- Remote state S3 bucket (versioned + encrypted) and DynamoDB lock table
- AWS Secrets Manager secrets containing `DATABASE_URL`, `REDIS_URL`, and `SESSION_COOKIE_SECRET`
- ACM TLS certificate in the target `aws_region` for `app_domain`

## Offline Validation (No AWS Credentials Required)

```bash
terraform fmt -check -recursive infra/terraform
terraform -chdir=infra/terraform/envs/staging init -backend=false
terraform -chdir=infra/terraform/envs/staging validate
```

## Staging Initialization, Plan & Apply

1. Create local untracked configuration files from the examples:

```bash
cp infra/terraform/envs/staging/backend.hcl.example infra/terraform/envs/staging/backend.hcl
cp infra/terraform/envs/staging/terraform.tfvars.example infra/terraform/envs/staging/terraform.tfvars
```

2. Populate `backend.hcl` and `terraform.tfvars` with real staging values (never commit either file), then initialize and apply:

```bash
terraform -chdir=infra/terraform/envs/staging init -backend-config=backend.hcl
terraform -chdir=infra/terraform/envs/staging plan -out=tfplan
terraform -chdir=infra/terraform/envs/staging apply tfplan
```

## One-Off Database Migration

Run the `migrate` ECS task before shifting traffic to a new application release:

```bash
aws ecs run-task \
  --cluster "$(terraform -chdir=infra/terraform/envs/staging output -raw ecs_cluster_name)" \
  --task-definition "$(terraform -chdir=infra/terraform/envs/staging output -raw migrate_task_definition_arn)" \
  --launch-type FARGATE \
  --network-configuration "awsvpcConfiguration={subnets=[<private_subnet_1>,<private_subnet_2>],securityGroups=[<ecs_security_group_id>],assignPublicIp=DISABLED}"
```

## Immutable SHA-Tag Rollback

Rollback deploys a previously verified immutable container tag (`sha-<previous_known_good>`) and confirms readiness:

```bash
terraform -chdir=infra/terraform/envs/staging apply -var="image_tag=sha-<previous_known_good>"
curl -fsS "https://<app_domain>/api/health/ready"
```
