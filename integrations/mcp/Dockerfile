# ============================================================
# integrations/mcp/Dockerfile — build context: REPO ROOT
# Hosted OAuth-only MCP endpoint (cli/hosted.ts).
# COPY paths are relative to the repo root.
# ============================================================

# ── Builder stage ────────────────────────────────────────────
FROM node:22.23.4-slim AS builder

WORKDIR /build

# Install dependency layers before copying application source.
COPY integrations/mcp/package.json integrations/mcp/package-lock.json ./integrations/mcp/
RUN npm --prefix integrations/mcp ci

COPY integrations/mcp/src ./integrations/mcp/src/
COPY integrations/mcp/cli ./integrations/mcp/cli/
COPY integrations/mcp/tsconfig.json integrations/mcp/tsconfig.build.json ./integrations/mcp/
RUN npm --prefix integrations/mcp run build
RUN npm --prefix integrations/mcp prune --omit=dev

# ── Runtime stage ────────────────────────────────────────────
FROM node:22.23.4-slim AS runtime

# Create non-root user
RUN groupadd --gid 1001 appgroup && \
    useradd --uid 1001 --gid appgroup --shell /bin/sh --create-home appuser

WORKDIR /app
ENV NODE_ENV=production

# Runtime artifacts stay root-owned and read-only to appuser.
COPY --from=builder /build/integrations/mcp/dist ./integrations/mcp/dist/
COPY --from=builder /build/integrations/mcp/package.json ./integrations/mcp/package.json
COPY --from=builder /build/integrations/mcp/node_modules ./integrations/mcp/node_modules/

USER appuser

EXPOSE 8787

HEALTHCHECK --interval=10s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8787/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"

CMD ["node", "integrations/mcp/dist/cli/hosted.js"]
