# Build from the repo root: docker build -f frontend/Dockerfile .
FROM node:22-slim AS build
WORKDIR /app
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend ./
# Inlined into the browser bundle, so it is fixed at build time.
ARG NEXT_PUBLIC_STELLAR_NETWORK=testnet
# Empty: the prototype contract named in lib/jobs.ts.
ARG NEXT_PUBLIC_JOBS_CONTRACT=
ARG NEXT_PUBLIC_TEST_USDC_ISSUER=
ENV NEXT_PUBLIC_STELLAR_NETWORK=$NEXT_PUBLIC_STELLAR_NETWORK NEXT_PUBLIC_JOBS_CONTRACT=$NEXT_PUBLIC_JOBS_CONTRACT NEXT_PUBLIC_TEST_USDC_ISSUER=$NEXT_PUBLIC_TEST_USDC_ISSUER NEXT_TELEMETRY_DISABLED=1
RUN npm run build && mkdir -p public

FROM node:22-slim
# API_URL (where /api/* is proxied) is read at runtime.
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=3000
WORKDIR /app
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
