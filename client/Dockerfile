FROM node:24-bookworm-slim AS build
ENV CI=true
RUN npm install --global pnpm@11.25.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY client/package.json ./client/
COPY server/package.json ./server/
RUN pnpm --filter @rodic/client install --frozen-lockfile
COPY client ./client
COPY server/prisma/sample-monthly-plan.csv ./server/prisma/
RUN pnpm --filter @rodic/client build

FROM nginx:stable-alpine
COPY client/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/client/dist /usr/share/nginx/html
EXPOSE 8080
