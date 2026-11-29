# Build from the repository root:
#   docker build -f tenants/issue-tracker/deploy/Dockerfile .
FROM node:24-slim

ENV NODE_ENV=production
WORKDIR /app
RUN corepack enable

# Manifests first, so the dependency layer is reused until they change.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY checks/package.json checks/
COPY tenants/issue-tracker/package.json tenants/issue-tracker/
RUN pnpm install --frozen-lockfile --prod --filter @fias/issue-tracker

COPY tenants/issue-tracker/src tenants/issue-tracker/src
COPY tenants/issue-tracker/web tenants/issue-tracker/web

USER node
EXPOSE 8080
# Node runs the TypeScript sources directly; there is no build step.
CMD ["node", "tenants/issue-tracker/src/server.ts"]
