# Orbitdesk

A multi-tenant workspace for team requests, tasks and approvals.

**Status** — Repository design, domain glossary, architecture decision records, and full production specification complete. The application runtime is ready for Milestone 1 (30-day) implementation.

## Product scope

Small and mid-sized teams manage workspaces, invite members, create requests or tasks (`Work Item`s), comment, and approve changes. Search, activity, notifications, attachment metadata, audit history and a dashboard support the main workflow.

## Planned stack

Next.js/React, strict TypeScript, Node.js/Express, Kysely + PostgreSQL, Redis + BullMQ, Zod + OpenAPI 3.1, Tailwind CSS + Radix UI, Vitest + Supertest + Playwright + k6, Docker Compose, AWS ECS Fargate/Terraform, OpenTelemetry.

## Architecture

Build a modular Express API (`apps/api`) and a Next.js frontend (`apps/web`) inside one `npm workspaces` monorepo. PostgreSQL owns workspaces, memberships, work items, approvals, audit history, and transactional outbox events. Use Redis for bounded coordination, session lookup caching, rate limiting, and BullMQ job delivery. Keep role policies and mutations on the API behind a same-origin `/api/*` proxy.

## Acceptance

A member can act only within an authorized workspace. Approval transitions are validated and atomic. Core journeys support keyboard use and provide accessible error and loading states. Notification retries preserve a single observable effect.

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
  - [Environment Configuration](docs/ENVIRONMENT.md)
  - [Deployment & Rollback](docs/DEPLOYMENT.md)
  - [Observability & SLOs](docs/OBSERVABILITY.md)
  - [Agent Rules](AGENTS.md)

## First implementation milestone

Bootstrap monorepo, strict TypeScript, Compose and CI. Add sessions, membership and core work-item lifecycle.

Companion repository for chapter 1 of *Systems Under Contract*.
