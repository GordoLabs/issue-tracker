# Build from the repository root:
#   docker build -f deploy/Dockerfile .
FROM node:24-slim AS base
WORKDIR /app
RUN corepack enable
# Manifests first, so the dependency layers are reused until they change.
COPY package.json pnpm-lock.yaml .pnpmfile.cjs ./

# The screen: a Vite build of the React app.
FROM base AS web
RUN pnpm install --frozen-lockfile
COPY contracts contracts
COPY web web
RUN pnpm build

FROM base
ENV NODE_ENV=production
RUN pnpm install --frozen-lockfile --prod
COPY contracts contracts
COPY src src
COPY --from=web /app/web/dist web/dist

USER node
EXPOSE 8080
# Node runs the TypeScript sources of the API directly; only the screen is built.
CMD ["node", "src/server.ts"]
