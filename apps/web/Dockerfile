# syntax=docker/dockerfile:1.7
FROM node:24-alpine AS base
RUN corepack enable && corepack prepare pnpm@9.15.0 --activate
ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
ENV PNPM_CONFIG_STORE_DIR=/pnpm-store

# ── deps stage ───────────────────────────────────────────────────────────────
FROM base AS deps
WORKDIR /workspace
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY apps/web/package.json ./apps/web/
COPY packages/shared/package.json ./packages/shared/
RUN --mount=type=cache,id=pnpm-store,target=/pnpm-store \
    pnpm install --frozen-lockfile

# ── build stage ──────────────────────────────────────────────────────────────
FROM deps AS build
ARG VITE_RECRUITMENT_LIFECYCLE_V2=false
ENV VITE_RECRUITMENT_LIFECYCLE_V2=$VITE_RECRUITMENT_LIFECYCLE_V2
# Build shared first so its compile layer is reused when only web src changes.
COPY packages/shared ./packages/shared
RUN pnpm --filter @hr/shared build
# Copy web source AFTER shared build (cache locality).
COPY apps/web ./apps/web
RUN pnpm --filter @hr/web build

# ── runtime stage ────────────────────────────────────────────────────────────
FROM nginx:alpine AS runtime
COPY apps/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /workspace/apps/web/dist /usr/share/nginx/html
EXPOSE 80
