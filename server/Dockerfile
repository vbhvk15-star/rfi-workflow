FROM node:24-bookworm-slim AS workspace
ENV CI=true
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates openssl \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global pnpm@11.25.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY server/package.json ./server/
COPY client/package.json ./client/

FROM workspace AS setup
RUN pnpm --filter @rodic/server install --frozen-lockfile
COPY server/src ./server/src
COPY server/prisma ./server/prisma
COPY server/prisma.config.js server/docker-entrypoint.sh ./server/
WORKDIR /app/server
RUN pnpm db:generate
USER node
ENTRYPOINT ["sh", "./docker-entrypoint.sh", "setup"]

FROM workspace AS api
RUN pnpm --filter @rodic/server install --frozen-lockfile --prod
COPY server/src ./server/src
COPY server/docker-entrypoint.sh ./server/
COPY --from=setup /app/server/generated ./server/generated
WORKDIR /app/server
ENV NODE_ENV=production
USER node
ENTRYPOINT ["sh", "./docker-entrypoint.sh", "api"]
