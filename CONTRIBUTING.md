# Contributing to Orbitdesk

Thank you for your interest in contributing to Orbitdesk! This guide covers local setup, domain conventions, testing, and pull request expectations.

## Prerequisites

- **Node.js:** `v24.x` (see `engines.node` in [package.json](./package.json))
- **Docker & Docker Compose:** For local PostgreSQL 16 and Redis 7 services

## Local Quickstart

1. **Install dependencies:**

   ```bash
   npm install
   ```

2. **Start local backing services (PostgreSQL 16 & Redis 7):**

   ```bash
   docker compose -f infra/docker/docker-compose.yml up -d
   ```

3. **Run the development servers:**

   ```bash
   npm run dev
   ```

## Domain Terminology & Architecture

- Use canonical domain terminology from [GLOSSARY.md](./GLOSSARY.md) (`Workspace`, `User`, `Membership`, `Role`, `Invitation`, `Session`, `Work Item`, `Request`, `Task`, `Approval`, `Approver`, `Comment`, `Attachment Metadata`, `Audit Entry`, `Notification`).
- Read [AGENTS.md](./AGENTS.md) and the relevant `docs/*.md` files before making non-trivial changes.
- Respect tenant isolation invariants (`workspace_id` scoping and composite foreign keys), optimistic concurrency (`version`), and transactional outbox guarantees (`audit_entries` + `outbox_events`).

## Development Workflow & Verification

We follow a test-driven development (TDD) workflow: write a failing test first, implement the minimal change, and verify all checks pass before opening a pull request.

Run the following verification commands from the repository root:

```bash
# Typecheck all workspaces
npm run typecheck

# Lint and check formatting
npm run lint

# Run unit and integration tests
npm test

# Run negative security isolation tests
npm run test:security

# Run end-to-end Playwright tests
npm run test:e2e

# Build all workspaces
npm run build
```

You can also format files automatically with:

```bash
npm run format
```

## Commit Conventions

- Keep commits focused, atomic, and descriptive.
- Use clear imperative commit messages (for example: `feat(api): enforce last-owner guard on membership removal` or `fix(web): preserve workspace slug on redirect`).
- Never commit secrets, `.env` files, or credentials.

## Pull Request Expectations

- Ensure `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build` pass locally (and `npm run test:security` / `npm run test:e2e` when touching security-sensitive or UI flows).
- Keep changes minimal and scoped to the issue or feature; avoid unrelated refactors.
- Update relevant documentation under `docs/` if behavior, schemas, or commands change.
- Follow the [Code of Conduct](./CODE_OF_CONDUCT.md) in all interactions.
