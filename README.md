# Orbitdesk

A multi-tenant workspace for team requests, tasks and approvals.

**Status** — Repository design and directory scaffold. The application or library runtime is planned.

## Product scope

Small and mid-sized teams manage workspaces, invite members, create requests or tasks, comment, and approve changes. Search, activity, notifications, attachment metadata, audit history and a dashboard support the main workflow.

## Planned stack

Next.js/React, strict TypeScript, Node.js/Express, PostgreSQL, Redis, Playwright, Docker, AWS/Terraform, OpenTelemetry.

## Architecture

Build a modular Express API and a Next.js frontend inside one monorepo. PostgreSQL owns work items, approvals and activity history. Use Redis for bounded coordination, caching and job delivery. Keep role policies and mutations on the API.

## Acceptance

A member can act only within an authorized workspace. Approval transitions are validated and atomic. Core journeys support keyboard use and provide accessible error and loading states. Notification retries preserve a single observable effect.

## Repository guide

- [Roadmap](ROADMAP.md)
- [Architecture and directory tree](docs/ARCHITECTURE.md)
- [First architecture decision](docs/adr/0001-foundation.md)

## First implementation milestone

Bootstrap monorepo, strict TypeScript, Compose and CI. Add sessions, membership and core work-item lifecycle.

Companion repository for chapter 1 of *Systems Under Contract*.
