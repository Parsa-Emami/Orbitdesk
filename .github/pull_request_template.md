## Summary

<!-- Briefly describe what this PR changes and why. -->

## Linked Issue

<!-- e.g. Closes #123 -->

## Verification Checklist

- [ ] `npm run lint` passes
- [ ] `npm run typecheck` passes
- [ ] `npm test` passes
- [ ] `npm run test:security` passes
- [ ] Relevant documentation (`docs/*.md`, `GLOSSARY.md`, `AGENTS.md`) updated if behavior, schemas, or commands changed
- [ ] Zero cross-tenant regressions (explicit `workspace_id` scoping, composite FKs, and optimistic concurrency `version` preserved)
