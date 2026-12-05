FROM node:24-bookworm-slim AS build
WORKDIR /workspace
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/shared/package.json packages/shared/package.json
COPY runner/package.json runner/tsconfig.json runner/
RUN pnpm --filter klados --filter @klados/runner install --frozen-lockfile
COPY runner/src runner/src
RUN pnpm --filter @klados/runner build && pnpm --filter @klados/runner deploy --prod --legacy /out

FROM node:24-bookworm-slim
WORKDIR /app
COPY --from=build --chown=node:node /out/ ./
USER node
CMD ["node", "dist/main.js"]
