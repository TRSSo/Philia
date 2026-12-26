FROM node:24-slim AS builder

WORKDIR /app
RUN corepack enable

COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* tsconfig.json ./
RUN pnpm install --no-frozen-lockfile

COPY src ./src
RUN pnpm run compile && pnpm run minify

FROM node:24-slim AS runtime

ARG WITH_WEBUI=1
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable

COPY package.json pnpm-lock.yaml* pnpm-workspace.yaml* ./
RUN if [ "$WITH_WEBUI" = "1" ]; then \
      apt-get update && apt-get install -y --no-install-recommends git ca-certificates && \
      mkdir -p /app/plugin && \
      git clone -b lib --depth 1 https://github.com/TRSSo/Philia-WebUI.git /app/plugin/Philia-WebUI && \
      apt-get purge -y --auto-remove git && \
      rm -rf /var/lib/apt/lists/*; \
    fi
RUN pnpm install --prod --no-frozen-lockfile

COPY --from=builder /app/lib ./lib

VOLUME ["/app/Project"]
EXPOSE 2530

CMD ["node", "lib/main.js", "webui", "--host", "0.0.0.0", "--port", "2530"]
