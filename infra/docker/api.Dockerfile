# syntax=docker/dockerfile:1
# Builds the API (and the migration runner, which shares the image).
FROM node:22-alpine AS build
RUN corepack enable
WORKDIR /repo
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY packages/contracts/package.json packages/contracts/
COPY packages/config/package.json packages/config/
COPY packages/authorization/package.json packages/authorization/
COPY packages/audit-logging/package.json packages/audit-logging/
RUN pnpm install --frozen-lockfile --filter @audit/api...
COPY packages packages
COPY apps/api apps/api
RUN pnpm --filter "./packages/*" --if-present run build && pnpm --filter @audit/api build
RUN pnpm --filter @audit/api deploy --prod --legacy /out && cp -r apps/api/dist /out/dist

FROM node:22-alpine AS runtime
ENV NODE_ENV=production MIGRATIONS_DIR=/app/migrations PORT=4000
RUN addgroup -S app && adduser -S app -G app
WORKDIR /app
COPY --from=build /out/ ./
COPY infra/migrations /app/migrations
COPY infra/docker/render-start.sh /app/render-start.sh
USER app
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:4000/api/health/live || exit 1
CMD ["node", "dist/main.js"]
