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

FROM python:3.12-slim-bookworm
COPY --from=build /usr/local/bin/node /usr/local/bin/node
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates git libstdc++6 \
    && python3 -m venv /opt/graphify \
    && /opt/graphify/bin/pip install --no-cache-dir graphifyy==0.9.127 \
    && node --version \
    && /opt/graphify/bin/graphify --help > /dev/null \
    && rm -rf /var/lib/apt/lists/*
RUN groupadd --system runner && useradd --system --gid runner runner
WORKDIR /app
COPY --from=build --chown=runner:runner /out/ ./
USER runner
CMD ["node", "dist/main.js"]
