# ── Stage 1: Build ────────────────────────────────────────────────────────────
FROM node:24-alpine AS builder

WORKDIR /app

# `git` is required by lefthook/prepare postinstall scripts that run during pnpm install.
#
# No compiler: better-sqlite3 ships its binaries, musl included, and `pnpm.neverBuiltDependencies` in the root
# package.json keeps pnpm from compiling it. The relay's build copies them into `dist/vendor`.
RUN apk add --no-cache git

# Install pnpm
RUN npm install -g pnpm@9.15.1

# Copy workspace configuration and lockfile
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
# `pnpm.patchedDependencies` in package.json names these; a frozen install fails without them.
COPY patches ./patches

# Copy all packages for building and workspace resolution
COPY packages ./packages
COPY playground/package.json ./playground/
COPY docs/package.json ./docs/

# Install dependencies across the entire monorepo
RUN pnpm install --frozen-lockfile

# The package build scripts copy and chmod through this, so they run under cmd.exe too (#1100). After the install, so
# it does not invalidate that layer.
COPY scripts/fs-copy.mjs ./scripts/

# Build required dependencies and the relay package itself.
# Dashboard is built so its static assets are placed in relay/public.
# protocol comes first: dashboard and relay both resolve its types from dist/, which does not
# exist in a clean checkout. This order has to match the root `build` script — they are two
# separate lists of the same graph, which is what #261 (topological build) would remove.
RUN pnpm --filter @tapflowio/protocol build
RUN pnpm --filter @tapflowio/agent-core build
RUN pnpm --filter @tapflowio/flow-runner build
RUN pnpm --filter @tapflowio/dashboard build
RUN pnpm --filter @tapflowio/relay build

# Extract the relay package and its production dependencies to an isolated folder
RUN pnpm deploy --filter @tapflowio/relay --prod /app/out

# ── Stage 2: Runtime ──────────────────────────────────────────────────────────
FROM node:24-alpine AS runner

WORKDIR /app

# Ensure the working directory is owned by the non-root 'node' user
RUN chown node:node /app

# Switch to the non-root user provided by node:alpine
USER node

# Copy the deployed application from the builder
COPY --from=builder --chown=node:node /app/out ./

# Create data directory as the node user for volume mount
RUN mkdir -p /app/.tapflow/data
VOLUME ["/app/.tapflow/data"]

# The install dir this image runs, named rather than inferred. The volume below is its data.
ENV TAPFLOW_HOME=/app

# Set environment to production
ENV NODE_ENV=production

# The default port for relay
EXPOSE 4000

# Entry point for the relay server
CMD ["node", "dist/server.js"]
