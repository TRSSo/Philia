FROM node:24-slim AS builder

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* tsconfig.json ./
RUN pnpm install --no-frozen-lockfile

COPY src ./src
RUN pnpm run compile && pnpm run minify

FROM node:24-slim AS runtime

WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable

COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./
RUN pnpm install --prod --no-frozen-lockfile

COPY --from=builder /app/lib ./lib

VOLUME ["/app/Project"]
EXPOSE 2530

CMD ["node", "lib/main.js", "webui", "--port", "2530"]
