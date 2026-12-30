# syntax=docker/dockerfile:1.7
# SPDX-License-Identifier: AGPL-3.0-only
# Multi-stage self-hosted Wireseal AI Gateway (Node 22 Alpine, non-root, zero node_modules at runtime)

FROM --platform=$BUILDPLATFORM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS builder
WORKDIR /workspace

RUN corepack enable && corepack prepare pnpm@12.26.0 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY packages/db/package.json packages/db/
COPY packages/sdk/package.json packages/sdk/
COPY packages/ai-sdk-provider/package.json packages/ai-sdk-provider/
COPY packages/verify-cli/package.json packages/verify-cli/
COPY packages/cli/package.json packages/cli/
COPY apps/gateway/package.json apps/gateway/
COPY apps/verifier/package.json apps/verifier/
COPY apps/web/package.json apps/web/

RUN pnpm install --frozen-lockfile --filter @wireseal/gateway...

COPY packages/shared packages/shared
COPY packages/db packages/db
COPY apps/gateway apps/gateway

RUN pnpm --filter @wireseal/shared build \
  && pnpm --filter @wireseal/db build \
  && pnpm --filter @wireseal/gateway run build:standalone

FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS runner
WORKDIR /app

LABEL org.opencontainers.image.title="Wireseal AI Gateway" \
      org.opencontainers.image.description="Open-source AI API gateway routing zero-card free providers behind OpenAI, Anthropic, and MCP endpoints with Ed25519 receipts, :redact/:online/:cache, and 0% BYOK markup." \
      org.opencontainers.image.url="https://wireseal.dev" \
      org.opencontainers.image.documentation="https://wireseal.dev/developers" \
      org.opencontainers.image.source="https://github.com/arshiaxbt/wireseal" \
      org.opencontainers.image.licenses="AGPL-3.0-only"

ENV NODE_ENV=production \
    HOST=:: \
    PORT=8787 \
    RECEIPT_STORE_DRIVER=memory

COPY --from=builder --chmod=0444 /workspace/apps/gateway/dist-standalone/server.mjs /app/server.mjs

USER node
EXPOSE 8787

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO /dev/null "http://127.0.0.1:${PORT:-8787}/ready" || exit 1

CMD ["node", "/app/server.mjs"]
