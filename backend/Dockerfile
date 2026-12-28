# Build from the repo root: docker build -f backend/Dockerfile .
FROM node:22-slim AS build
WORKDIR /app/backend
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

FROM node:22-slim
ENV NODE_ENV=production
# dist/migrate.js reads ../../db/migrations, so keep this layout.
WORKDIR /app/backend
COPY --from=build /app/backend/package.json ./
COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/dist ./dist
COPY db/migrations /app/db/migrations
USER node
EXPOSE 3001
CMD ["node", "dist/main.js"]
