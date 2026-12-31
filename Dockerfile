# syntax=docker/dockerfile:1

FROM node:26-slim@sha256:a74d637856659a6f5bb7e8e815a0c9c0be1901711ae0d0279c1e8a53e8d0c27e AS builder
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

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS runtime
LABEL org.opencontainers.image.source="https://github.com/rouing/doorking-webui" \
      org.opencontainers.image.description="Standalone React + Material 3 Expressive + PWA frontend for DoorKing Gate Manager"
# Readable for the runtime user whatever permissions the source folder has (for example a clone made with umask 077).
COPY --from=builder --chmod=a+rX /app/dist /srv
RUN addgroup -g 1000 -S caddy && adduser -u 1000 -S -D -H -G caddy -s /sbin/nologin caddy \
 && printf '{\n\tauto_https off\n\tadmin off\n}\n\n:8080 {\n\troot * /srv\n\theader Content-Security-Policy "default-src '\''self'\''; script-src '\''self'\'' https://www.googletagmanager.com; connect-src '\''self'\'' https://*.google-analytics.com https://*.analytics.google.com https://*.googletagmanager.com https://firebase.googleapis.com https://firebaseinstallations.googleapis.com https://firebaselogging.googleapis.com https://firebaselogging-pa.googleapis.com https://firebaseremoteconfig.googleapis.com; style-src '\''self'\'' '\''unsafe-inline'\''; img-src '\''self'\'' data: blob: https://*.google-analytics.com https://*.googletagmanager.com; object-src '\''none'\''; base-uri '\''self'\''; frame-ancestors '\''none'\''"\n\theader X-Content-Type-Options "nosniff"\n\theader Referrer-Policy "same-origin"\n\theader Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=()"\n\t@manifest path /manifest.webmanifest\n\theader @manifest Content-Type "application/manifest+json; charset=utf-8"\n\t@immutable path /assets/*\n\theader @immutable Cache-Control "public, max-age=31536000, immutable"\n\t@shell not path /assets/*\n\theader @shell Cache-Control "no-cache"\n\ttry_files {path} /index.html\n\tfile_server\n}\n' > /etc/caddy/Caddyfile \
 && chown -R caddy:caddy /config /data

USER caddy
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ >/dev/null || exit 1
