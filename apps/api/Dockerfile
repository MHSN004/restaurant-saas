# API image. Build context = repository root (monorepo).
FROM node:22-slim AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
RUN corepack enable && corepack prepare pnpm@10.28.0 --activate
WORKDIR /app
ENV CI=true

# Install only what the API needs (api + shared), using the committed lockfile.
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json turbo.json tsconfig.base.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @rs/api...

COPY packages/shared packages/shared
COPY apps/api apps/api
RUN pnpm --filter @rs/shared build && pnpm --filter @rs/api build

ENV NODE_ENV=production
EXPOSE 3001
# Schema + Row-Level Security are applied by the pre-deploy command: pnpm --filter @rs/api db:deploy
CMD ["node", "apps/api/dist/main.js"]
