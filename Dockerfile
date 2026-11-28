# syntax=docker/dockerfile:1.7
# ClearRoof: one container serves the API and the built UI (Cloud Run).

# ---------- build the UI ----------
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts ./
COPY web ./web
COPY server ./server
RUN npx tsc --noEmit && npm run build

# ---------- runtime ----------
FROM node:22-slim
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY package.json package-lock.json ./
# tsx runs the TypeScript server directly; it is the only dev dependency needed at runtime.
RUN npm ci --omit=dev --no-audit --no-fund && npm install --no-save --no-audit --no-fund tsx@4 && npm cache clean --force
COPY server ./server
COPY tsconfig.json ./
COPY --from=build /app/dist ./dist
# Public test cases only. Private sample data (e.g. Reonic's) is synced from Cloud Storage at startup.
COPY data/cases ./data/cases
RUN mkdir -p runs && chown -R node:node /app
USER node
EXPOSE 8080
CMD ["npx", "tsx", "server/index.ts"]
