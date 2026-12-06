FROM node:24-bookworm

WORKDIR /app

COPY package.json tsconfig.json ./
COPY src ./src

RUN npm install && npm run build && npm prune --omit=dev

RUN useradd -m -u 10001 runner
USER runner

COPY --chown=runner:runner dist ./dist

ENV NODE_ENV=production
CMD ["node", "dist/main.js"]