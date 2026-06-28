# syntax=docker/dockerfile:1
# Shared image for the gateway and worker. The running service is selected via
# the `command:` in docker-compose. NOTE: container builds were not run in the
# environment this repo was generated in — validate `docker compose build` once
# in your environment (see README "Self-hosting").

FROM node:22-slim AS base
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
# Prisma needs OpenSSL at runtime.
RUN apt-get update \
  && apt-get install -y --no-install-recommends openssl ca-certificates \
  && rm -rf /var/lib/apt/lists/*
RUN corepack enable
WORKDIR /app

FROM base AS build
COPY . .
RUN pnpm install --frozen-lockfile
# Ensure the Prisma client is generated (also runs via @uag/db postinstall).
RUN pnpm --filter @uag/db run prisma:generate

FROM build AS runtime
ENV NODE_ENV=production
ENV GATEWAY_PORT=8080
EXPOSE 8080
# Default command runs the gateway; the worker service overrides this in compose.
CMD ["pnpm", "--filter", "@uag/gateway", "start"]
