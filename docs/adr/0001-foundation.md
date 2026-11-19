# Modular monolith with a PostgreSQL system of record

**Status** — Proposed for the first implementation.

## Context

A multi-tenant workspace for team requests, tasks and approvals. The first milestone needs evidence that the central behavior is reproducible.

## Decision

Place the frontend and API in separate applications of one workspace. Keep domain transactions inside the Express API. Use Redis for explicit coordination use cases with versioned cache behavior.

## Consequences

This keeps workspace membership, work-item state and audit history in one transaction. An extracted search or notification service needs measurable operational reasons and an explicit consistency contract.

## Verification

A member can act only within an authorized workspace. Approval transitions are validated and atomic. Core journeys support keyboard use and provide accessible error and loading states. Notification retries preserve a single observable effect.
