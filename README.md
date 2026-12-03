# DoorKing Gate Manager — Web UI

Standalone React 19 + Material UI (MUI 9) + Vite 8 Progressive Web App (PWA) for managing DoorKing telephone-entry gates through [`doorking-api`](https://github.com/rouing/doorking-api).

## Features

- **Material 3 Expressive UI** — responsive desktop and mobile PWA layout with light/dark theme support, history-based mobile Back navigation (`back.ts` returning to the last page/tab visited across Staff and Resident views plus clean Resident/Staff portal switching), `Cmd/Ctrl+K` QuickJump search, and installable Service Worker (`vite-plugin-pwa` `injectManifest`).
- **Resident Self-Service Portal** — Buzz Me In relay control across all openable gate relays (applying the server's `cooldownSeconds` immediately on response, with per-user **Visible gate relays** synced to Android and Android Auto), foreground Server-Sent Events live status (`GET /api/portal/gates/:phone/events`, pausing automatically when the tab is hidden with automatic exponential-backoff reconnect on `502`/`503`/server restart and graceful fallback polling), masked keypad code with daily-capped reroll, printable welcome instructions PDF (`apiBlob()` with `401` sign-out and `403` step-up handling), activity history with camera clips and `hidePortalHoldNoise` filtering, suspicious-activity reports, and self-service change requests.
- **Full Gate Management:**
  - **Directory** — classic desktop `<Table>` with inline expanded `RecentTransactions` vs. borderless mobile tonal cards, Extended FAB, slide-up `ResidentForm`, and collapsible `MobileRecentTransactions` pill cards; `libphonenumber-js` NANP and international E.164 phone parsing/formatting; visible-only search matching (never matching masked phone or entry code digits when hidden); duplicate detection across directory codes, entry codes, and cards; bulk edits, DoorKing CSV import/export (supporting comma-separated card numbers plus `H` hidden, `FL` floor, and `ER` elevator reference columns), and printable resident PDFs via `apiBlob()`.
  - **Transactions & Cameras** — virtualized desktop table (`@tanstack/react-virtual`) and paged mobile `TransactionCard`s, visible-only search matching (ignoring hidden entry code numbers while still matching visible card numbers), paired `Hold Begin`/`Hold End` noise filtering around `Portal Open` events, and **Camera Channel ↔ Relay** mapping (`All relays` or specific named relays per channel).
  - **Live Relays, Gate Sheet & Job Dock** — live relay status and timed hold-open auto-release with configured relay names, foreground Server-Sent Events live updates for `JobDock` (`GET /api/gates/:phone/events`, pausing automatically when the tab is hidden with automatic exponential-backoff reconnect on `502`/`503`/server restart and graceful fallback polling), a compact `"Running"` status pill (`jobLabel`), mobile `GateSheet` draft `Save to working copy` / `Discard unsaved` buttons hidden until Board Settings has unsaved edits, plus a log-parsed `%` progress bar (`Session Complete: Success` → `100%`) and expandable raw DKS log.
  - **Access Insights (`Audit`)** — traffic KPIs, 24-hour activity chart, dormant credentials, unknown cards, high-frequency/off-hours entry codes, plus open Suspicious Activity reports and pending Resident Requests on both desktop and mobile.
  - **History & Rollback** — Gate users, **Past pulls** archive (Compare/Restore), collapsible **Email delivery** log (`GET /api/gates/:phone/emails`), and **Events** audit log with inline Revert.
  - **Board Settings & Schedules** — factory-default-aware 2-Line vs. 8-Line LCD detection, named relays throughout Schedules and Anti-Passback (**APB** hides sub-settings when `Off`, shows `Re-Sync List` only when `Re-Sync All Devices` is active, and groups scheduled re-sync controls into one card), floating US holidays, System Settings **Community Branding** (per-gate display name, URL slug `?gate=<slug>`, accent color picker, PNG/JPEG/WebP logo upload/removal, and live preview), **Custom Domain** (`GateCustomDomainCard` for binding a dedicated hostname such as `community.example.org` with CNAME/A/AAAA and `_doorking-verify` TXT DNS verification, one-click copy buttons, automatic HTTPS status, and safe removal warnings), **Single Sign-On (OIDC)** (`GateSsoCard` with Google Workspace, Microsoft Entra ID, Okta, and Custom OIDC presets, multi-domain `redirectUris` copy buttons, inline **Test Discovery**, **Apply to all staff/admins** bulk enforcement, and per-user `ssoMode` (`off` / `optional` / `required`) in **Gate Users**), **Email & Gate Alerts** (extra email recipients, repeated denied entry code threshold, admin audit alerts, and Send test alert), and outbound signed Webhooks.
- **Modern Auth, Per-Gate Custom Domains, Branding & Connected Clients** — local accounts, WebAuthn passkeys (autofill, step-up confirmation, and **Approve with Android app** 2-digit number-match push approval with 8-character code fallback), per-gate staff/admin OIDC Single Sign-On, host-bound custom domain sign-in branding and NinjaRMM-style email-first sign-in reveal (`POST /api/auth/lookup` dynamically surfacing per-gate branding and SSO buttons as you type your email/username, plus direct `?gate=<slug>` branded sign-in URLs), one-time URL hash token scrubbing via `history.replaceState` (`#verify=`, `#reset=`, `#invite=`, `#sso=`, and allowlisted `#sso-error=` codes so tokens never linger in browser history), native `doorking://signin?server=...` and `doorking://invite?server=...` app handoff links, unified Web Push (VAPID) + Android FCM device management, per-category Email & Push alert toggles (`alertPrefs`), and **Connected AI Clients** OAuth grant inspection and revocation.

## Requirements

- **Node.js:** `>= 24`
- **Backend:** Running [`doorking-api`](https://github.com/rouing/doorking-api) instance

## Installation & Development

```bash
git clone https://github.com/rouing/doorking-webui.git
cd doorking-webui
npm install
```

Start the Vite dev server (proxies `/api`, `/help`, `/privacy`, `/download`, and `/.well-known` to `API_ORIGIN`, defaulting to `http://localhost:8080`):

```bash
API_ORIGIN=http://127.0.0.1:8080 npm run dev
```

Open `http://localhost:5173`.

## Production Build & Deployment

Build the static bundle to `dist/`:

```bash
npm run build
```

Deploy `dist/` behind the **same origin** as `doorking-api` so `HttpOnly; SameSite=Strict` cookies, WebAuthn passkey `rpID`, and OIDC redirect URIs work without CORS configuration:

### Example Caddyfile (Same-Origin Path Routing)

```caddyfile
gate.example.com {
  @api path /api/* /.well-known/* /download /help /privacy /mcp* /authorize /token /register /revoke /oauth/*
  handle @api {
    reverse_proxy 127.0.0.1:8080
  }

  handle {
    root * /var/www/doorking-web-ui
    try_files {path} /index.html
    file_server
  }
}
```

### Docker

A multi-stage `Dockerfile` (Node build → Caddy static server listening on port `8080`) is included, and container images are published via GitHub Actions to GHCR:

```bash
docker build -t doorking-webui .
docker run -p 8080:8080 doorking-webui
```

## Typechecking & Tests

```bash
npm run typecheck
node --test
```

## Related Repositories

- [`rouing/doorking-api`](https://github.com/rouing/doorking-api) — Headless Fastify REST API, DKS Cloud worker & PostgreSQL backend
- [`rouing/doorking-android`](https://github.com/rouing/doorking-android) — Native Android app (Jetpack Compose, Glance widget, Android Auto, FCM)
- [`rouing/doorking-mcp`](https://github.com/rouing/doorking-mcp) — MCP server for AI assistants

## Disclaimer

DoorKing Gate Manager is an independent open-source project and is not affiliated with or endorsed by DoorKing, Inc.

## License

MIT
