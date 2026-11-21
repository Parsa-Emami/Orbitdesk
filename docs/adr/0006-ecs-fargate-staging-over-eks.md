# Deploy AWS staging on ECS Fargate instead of EKS

**Status** — Accepted.

## Context

The repository includes both `infra/terraform/` and `infra/kubernetes/` (noted as optional in `docs/ARCHITECTURE.md`). Milestone 3 requires staging Orbitdesk on AWS with same-origin routing for web and API, background worker execution, OpenTelemetry, backups, and rollback evidence.

## Decision

Target AWS ECS Fargate behind an Application Load Balancer (with path-based routing for `/api/*` to the API service and `/*` to the web service, plus a dedicated worker service), backed by RDS PostgreSQL, ElastiCache Redis, S3, and SES, provisioned via modular Terraform in `infra/terraform/`—deferring `infra/kubernetes/` beyond the 90-day scope.

## Considered Options

- **Amazon EKS (`infra/kubernetes/`)**: Provides Kubernetes portability, but adds control-plane cost, cluster upgrade overhead, and manifest complexity unwarranted for Milestone 3.
- **ECS Fargate + ALB**: Matches the modular monolith + worker footprint with minimal operational overhead while preserving same-origin routing required by ADR-0003.

## Consequences

`infra/kubernetes/` remains a placeholder during the 90-day roadmap, and deployment/rollback runbooks are built around immutable container image tags and ECS task definitions.
