# syntax=docker/dockerfile:1.7
FROM node:24-alpine AS base
# Install native build tools needed by argon2, cpu-features, etc.
# Pinned in one layer; cached until base image changes.
RUN apk add --no-cache python3 make g++ curl
# Corepack activation is a network fetch — cache it in its own layer.
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV PNPM_CONFIG_STORE_DIR=/pnpm-store

# ── deps stage ───────────────────────────────────────────────────────────────
# Copy ONLY manifests so the install layer is cache-stable when source changes
# but dependencies don't.
FROM base AS deps
WORKDIR /workspace
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/api/package.json ./apps/api/
COPY packages/shared/package.json ./packages/shared/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile

# ── build stage ──────────────────────────────────────────────────────────────
FROM deps AS build
COPY packages/shared ./packages/shared
RUN pnpm --filter @hr/shared build
# Copy API source AFTER shared build so the shared compile layer is reused
# when only API source changes (common case).
COPY apps/api ./apps/api
RUN pnpm --filter @hr/api build
# Self-contained deployment — resolves workspace symlinks to copies.
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm --filter @hr/api deploy --prod /prod/api

# ── migrate stage (slim — no full build, just tsx runner) ────────────────────
# Used by compose.prod.yml migrate service. Avoids rebuilding the full
# production bundle just to run db:migrate.
FROM deps AS migrate-runner
COPY packages/shared ./packages/shared
RUN pnpm --filter @hr/shared build
COPY apps/api/src/db ./apps/api/src/db
COPY apps/api/tsconfig.json apps/api/tsconfig.test.json ./apps/api/
WORKDIR /workspace/apps/api

# ── runtime stage ────────────────────────────────────────────────────────────
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache poppler-utils
COPY --from=build /prod/api/node_modules ./node_modules
COPY --from=build /prod/api/package.json ./package.json
COPY --from=build /workspace/apps/api/dist ./dist
# migrate.ts reads from ./src/db/migrations relative to /app
COPY --from=build /workspace/apps/api/src/db/migrations ./src/db/migrations
COPY --from=build /workspace/apps/api/src/db/migrate.ts ./src/db/migrate.ts
EXPOSE 3000
CMD ["node", "dist/main.js"]
