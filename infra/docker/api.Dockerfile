FROM node:24-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json ./
COPY apps/api/package.json ./apps/api/package.json
COPY apps/web/package.json ./apps/web/package.json
COPY packages/contracts/package.json ./packages/contracts/package.json
COPY packages/config/package.json ./packages/config/package.json
COPY packages/ui/package.json ./packages/ui/package.json

RUN npm ci --omit=dev --workspace=@orbitdesk/api --workspace=@orbitdesk/contracts --workspace=@orbitdesk/config --include-workspace-root \
  && rm -rf node_modules/@playwright node_modules/playwright node_modules/playwright-core

FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    API_PORT=4000 \
    PATH="/app/node_modules/.bin:${PATH}"

COPY --from=deps /app/node_modules ./node_modules
COPY package.json tsconfig.json ./
COPY apps/api/package.json apps/api/tsconfig.json ./apps/api/
COPY apps/api/src ./apps/api/src
COPY packages/contracts/package.json packages/contracts/tsconfig.json ./packages/contracts/
COPY packages/contracts/src ./packages/contracts/src
COPY packages/config/package.json packages/config/tsconfig.base.json ./packages/config/
COPY db/migrations ./db/migrations

RUN mkdir -p /app/tmp/uploads && chown -R node:node /app/tmp

USER node
EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "const port = process.env.API_PORT || 4000; fetch(\`http://127.0.0.1:\${port}/api/health/live\`).then((r) => { if (!r.ok) process.exit(1); }).catch(() => process.exit(1));"

CMD ["tsx", "apps/api/src/server.ts"]
