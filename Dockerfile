# syntax=docker/dockerfile:1

FROM node:24-slim AS builder
WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN --mount=type=secret,id=npmrc,target=/root/.npmrc npm ci

COPY . .

# Optional Firebase Web Analytics & Performance Monitoring config (omit for zero-telemetry builds)
ARG VITE_FIREBASE_API_KEY=""
ARG VITE_FIREBASE_AUTH_DOMAIN=""
ARG VITE_FIREBASE_PROJECT_ID=""
ARG VITE_FIREBASE_STORAGE_BUCKET=""
ARG VITE_FIREBASE_MESSAGING_SENDER_ID=""
ARG VITE_FIREBASE_APP_ID=""
ARG VITE_FIREBASE_MEASUREMENT_ID=""

RUN npm run build

FROM caddy:2-alpine AS runtime
LABEL org.opencontainers.image.source="https://github.com/rouing/doorking-webui" \
      org.opencontainers.image.description="Standalone React + Material 3 Expressive + PWA frontend for DoorKing Gate Manager"
COPY --from=builder /app/dist /srv
RUN printf ':8080 {\n\troot * /srv\n\theader Content-Security-Policy "default-src '\''self'\''; script-src '\''self'\'' https://www.googletagmanager.com; connect-src '\''self'\'' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://firebase.googleapis.com https://firebaseinstallations.googleapis.com https://firebaselogging.googleapis.com https://firebaselogging-pa.googleapis.com https://firebaseremoteconfig.googleapis.com; style-src '\''self'\'' '\''unsafe-inline'\''; img-src '\''self'\'' data: https://*.google-analytics.com https://*.googletagmanager.com; object-src '\''none'\''; base-uri '\''self'\''; frame-ancestors '\''none'\''"\n\theader X-Content-Type-Options "nosniff"\n\t@manifest path /manifest.webmanifest\n\theader @manifest Content-Type "application/manifest+json; charset=utf-8"\n\t@immutable path /assets/*\n\theader @immutable Cache-Control "public, max-age=31536000, immutable"\n\t@shell not path /assets/*\n\theader @shell Cache-Control "no-cache"\n\ttry_files {path} /index.html\n\tfile_server\n}\n' > /etc/caddy/Caddyfile

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1
