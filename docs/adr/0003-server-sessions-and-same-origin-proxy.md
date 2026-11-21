# Server-side opaque sessions behind a same-origin API proxy

**Status** — Accepted.

## Context

`apps/web` (Next.js) and `apps/api` (Express) run as separate applications in the monorepo. Security invariants require immediate access revocation when a user's workspace role changes or a session ends, without cross-origin cookie friction.

## Decision

Authenticate users with server-side opaque sessions stored in PostgreSQL (with optional Redis lookup caching) via `HttpOnly`, `SameSite=Lax` cookies, and route browser API calls through a same-origin `/api/*` proxy on `apps/web` to `apps/api`, paired with CSRF origin checks on mutating requests.

## Considered Options

- **Stateless JWTs + CORS**: Simplifies cross-origin calls, but cannot immediately invalidate active tokens upon role downgrade or session revocation without maintaining a token blacklist.
- **Opaque server sessions + same-origin proxy**: Keeps cookies strictly first-party and enables instant server-side revocation, at the cost of a session lookup and proxy hop.

## Consequences

Every authenticated request resolves current membership and role state on the API, and production deployment must preserve same-origin routing (via Next.js rewrites or ingress path routing) between web and API.
