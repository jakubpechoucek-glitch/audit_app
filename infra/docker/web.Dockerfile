# syntax=docker/dockerfile:1
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
# The /api rewrite target is resolved at build time.
ARG API_URL=
ARG API_HOSTPORT=
ENV API_URL=$API_URL API_HOSTPORT=$API_HOSTPORT NEXT_TELEMETRY_DISABLED=1
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/ui/package.json packages/ui/
COPY packages/contracts/package.json packages/contracts/
RUN pnpm install --frozen-lockfile --filter @audit/web...
COPY packages packages
COPY apps/web apps/web
COPY docs/guides docs/guides
COPY scripts/sync-guides.mjs scripts/sync-guides.mjs
RUN pnpm --filter @audit/contracts build && pnpm --filter @audit/web build

FROM node:22-alpine AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
RUN addgroup -S app && adduser -S app -G app
WORKDIR /app
COPY --from=build /repo/apps/web/.next/standalone ./
COPY --from=build /repo/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /repo/apps/web/public ./apps/web/public
USER app
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
