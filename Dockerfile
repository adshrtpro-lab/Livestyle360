# ============================================================================
# Livestyle360.com — Production Multi-Stage Container Image (P5B-07 / Safeguard 9)
# Package Management Strategy: Single committed bun.lock with pinned Bun 1.4.4
# and frozen lockfile installation (--frozen-lockfile).
# ============================================================================

# Stage 1: Build frontend assets (dist/) and compiled server bundle (dist-server/server.mjs)
FROM node:22-slim AS builder

COPY --from=oven/bun:1.4.4-slim /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY index.html metadata.json firebase-applet-config.json tsconfig.json vite.config.ts server.ts ./
COPY src ./src

RUN bun run build

# Stage 2: Install production-only node_modules from frozen bun.lock
FROM node:22-slim AS prod-deps

COPY --from=oven/bun:1.4.4-slim /usr/local/bin/bun /usr/local/bin/bun

WORKDIR /app

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile --production

# Stage 3: Minimal non-root Node 22 production runtime image
FROM node:22-slim AS runner

WORKDIR /app

ENV NODE_ENV=production

COPY package.json ./
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server ./dist-server
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

# Run as non-root node user
USER node

EXPOSE 8080

CMD ["node", "dist-server/server.mjs"]
