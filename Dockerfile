# syntax=docker/dockerfile:1

# ── Base: Node LTS + pnpm (via corepack) + toolchain for native modules ──
FROM node:24-bookworm-slim AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH COREPACK_ENABLE_DOWNLOAD_PROMPT=0 npm_config_store_dir=/pnpm/store
RUN corepack enable
WORKDIR /app

# better-sqlite3 normally downloads a prebuilt binary; the toolchain is a fallback.
FROM base AS toolchain
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 make g++ \
  && rm -rf /var/lib/apt/lists/*
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./

# ── Build the web UI ──
FROM toolchain AS build
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# ── Production dependencies only ──
FROM toolchain AS prod-deps
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --frozen-lockfile --prod

# ── Runtime ──
# The server runs TypeScript directly via Node's built-in type stripping.
FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production HELM_DATA_DIR=/data HELM_PORT=3100
WORKDIR /app

COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json ./
COPY src/shared ./src/shared
COPY src/server ./src/server
COPY --from=build /app/dist/web ./dist/web

RUN printf '#!/bin/sh\nexec node /app/src/server/cli.ts "$@"\n' > /usr/local/bin/helm \
  && chmod +x /usr/local/bin/helm \
  && mkdir -p /data && chown node:node /data

USER node
EXPOSE 3100
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["helm", "healthcheck"]
CMD ["node", "src/server/index.ts"]
