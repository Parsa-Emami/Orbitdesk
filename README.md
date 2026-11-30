# Orbitdesk

A multi-tenant open-source workspace platform for team requests, tasks, and atomic approvals.

**Status** — Milestones 1, 2, and 3 (`v1.0.0` open-source release) are complete: identity, multi-tenant workspaces, work items, atomic approvals, comments, attachments, full-text search, transactional outbox notifications, S3/SES/SMTP adapters, OpenTelemetry, self-hosted Docker Compose, AWS ECS Fargate Terraform blueprint, operational drills, and open-source community packaging.

## Product Scope

Small and mid-sized teams manage workspaces, invite members, create requests or tasks (`Work Item`s), comment, attach files, and execute atomic single-stage `Approval` decisions with full immutable `Audit Entry` history and idempotent `Notification`s.

## Tech Stack

Next.js/React, strict TypeScript, Node.js (`v24.x`)/Express, Kysely + PostgreSQL 16, Redis 7 + BullMQ, Zod + OpenAPI 3.1, Tailwind CSS + Radix UI, Vitest + Supertest + Playwright + k6, Docker Compose, AWS ECS Fargate / Terraform, OpenTelemetry.

## Quickstart (Local Development)

```bash
# 1. Start PostgreSQL 16 and Redis 7 (optional profiles: --profile otel --profile storage --profile mail)
docker compose -f infra/docker/docker-compose.yml up -d

# 2. Copy local environment defaults and install dependencies
cp .env.example .env
npm install

# 3. Run web (http://localhost:3000) and API (http://localhost:4000)
npm run dev
```

Run verification suites:

```bash
npm run typecheck
npm run lint
npm test
npm run test:security
npm run test:e2e
```

## Architecture

Modular Express API (`apps/api`, `server` and `worker` entrypoints) and Next.js frontend (`apps/web`) inside one `npm workspaces` monorepo. PostgreSQL owns workspaces, memberships, work items, approvals, audit history, and transactional outbox events. Redis powers bounded coordination, session lookup caching, rate limiting, and BullMQ job delivery. Role policies and mutations stay on the API behind a same-origin `/api/*` proxy.

## Core Invariants

A member can act only within an authorized workspace. Approval transitions are validated and atomic. Core journeys support keyboard use and provide accessible error and loading states. Notification retries preserve a single observable effect.

## Open Source & Community

- **License:** [MIT License](LICENSE)
- **Contributing:** See [CONTRIBUTING.md](CONTRIBUTING.md) for prerequisites, local quickstart, verification commands, and PR expectations.
- **Code of Conduct:** See [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md) (Contributor Covenant v2.1).
- **Security:** Report vulnerabilities privately via GitHub Private Vulnerability Reporting (Security Advisories) as described in [SECURITY.md](SECURITY.md); see [docs/SECURITY.md](docs/SECURITY.md) and [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md) for architecture security controls.

## Repository & Documentation Guide

- **Domain & Roadmap**
  - [Domain Glossary](GLOSSARY.md)
  - [Roadmap (30/60/90 Days)](docs/ROADMAP.md)
  - [Product Requirements (PRD)](docs/PRD.md)
  - [Changelog](docs/CHANGELOG.md)
- **Architecture & Decisions**
  - [Architecture and Directory Tree](docs/ARCHITECTURE.md)
  - [Consolidated Architecture Decisions](docs/DECISIONS.md) ([ADR-0001](docs/adr/0001-foundation.md) · [ADR-0002](docs/adr/0002-kysely-and-sql-migrations.md) · [ADR-0003](docs/adr/0003-server-sessions-and-same-origin-proxy.md) · [ADR-0004](docs/adr/0004-transactional-outbox-for-notifications.md) · [ADR-0005](docs/adr/0005-explicit-workspace-scoping-and-composite-fks.md) · [ADR-0006](docs/adr/0006-ecs-fargate-staging-over-eks.md))
  - [Database Schema & Constraints](docs/DATABASE.md)
  - [API Contracts & Endpoints](docs/API.md)
- **Design, UX & Engineering Standards**
  - [Design System](docs/DESIGN_SYSTEM.md)
  - [UX Flows](docs/UX_FLOWS.md)
  - [Code Style & Conventions](docs/CODE_STYLE.md)
  - [Error Handling (RFC 9457)](docs/ERROR_HANDLING.md)
  - [Testing Strategy](docs/TESTING.md)
- **Security, Operations & Cloud**
  - [Security Guidelines](docs/SECURITY.md)
  - [Threat Model (STRIDE)](docs/THREAT_MODEL.md)
  - [Environment Configuration](docs/ENVIRONMENT.md)
  - [Deployment & Rollback](docs/DEPLOYMENT.md)
  - [Operational Runbooks](docs/RUNBOOKS.md)
  - [Release Evidence (`v1.0.0`)](docs/RELEASE_EVIDENCE.md)
  - [Observability & SLOs](docs/OBSERVABILITY.md)
  - [Agent Rules](AGENTS.md)
