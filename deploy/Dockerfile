# Build from the repository root:
#   docker build -f tenants/issue-tracker/deploy/Dockerfile .
FROM node:24-slim AS base
WORKDIR /app
RUN corepack enable
# Manifests first, so the dependency layers are reused until they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY checks/package.json checks/
COPY tenants/issue-tracker/package.json tenants/issue-tracker/

# The screen: a Vite build of the React app.
FROM base AS web
RUN pnpm install --frozen-lockfile --filter @fias/issue-tracker
COPY tenants/issue-tracker/contracts tenants/issue-tracker/contracts
COPY tenants/issue-tracker/web tenants/issue-tracker/web
RUN pnpm --filter @fias/issue-tracker build:web

FROM base
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod --filter @fias/issue-tracker
COPY tenants/issue-tracker/contracts tenants/issue-tracker/contracts
COPY tenants/issue-tracker/src tenants/issue-tracker/src
COPY --from=web /app/tenants/issue-tracker/web/dist tenants/issue-tracker/web/dist

USER node
EXPOSE 8080
# Node runs the TypeScript sources of the API directly; only the screen is built.
CMD ["node", "tenants/issue-tracker/src/server.ts"]
