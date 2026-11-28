# syntax=docker/dockerfile:1

FROM node:22-bookworm-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.17.0 --activate
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml* turbo.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/extraction/package.json packages/extraction/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY .npmrc ./
RUN pnpm install --no-frozen-lockfile
RUN pnpm rebuild prisma @prisma/client esbuild || true

FROM deps AS build
COPY packages packages
COPY apps apps
COPY fixtures fixtures
ENV DATABASE_URL=postgresql://postgres:postgres@localhost:5432/doc_review?schema=public
RUN pnpm --filter @doc-review/db generate
RUN pnpm --filter @doc-review/shared build
RUN pnpm --filter @doc-review/extraction build
RUN pnpm --filter @doc-review/db build
RUN pnpm --filter @doc-review/api build
RUN pnpm --filter @doc-review/worker build
ARG NEXT_PUBLIC_API_URL=http://localhost:3001
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL
RUN pnpm --filter @doc-review/web build

FROM base AS migrate
COPY --from=build /app /app
WORKDIR /app
CMD ["sh", "-c", "pnpm --filter @doc-review/db migrate:deploy && pnpm --filter @doc-review/db seed"]

FROM base AS api
COPY --from=build /app /app
WORKDIR /app/apps/api
ENV NODE_ENV=production
EXPOSE 3001
CMD ["node", "dist/index.js"]

FROM base AS worker
COPY --from=build /app /app
WORKDIR /app/apps/worker
ENV NODE_ENV=production
CMD ["node", "dist/index.js"]

FROM base AS web
COPY --from=build /app /app
WORKDIR /app/apps/web
ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
CMD ["pnpm", "start"]
