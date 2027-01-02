<div align="center">
  <img src="docs/icon.png" alt="DoorKing Gate Manager" width="96" />
  <h1>DoorKing Gate Manager — Web UI</h1>
  <p><em>React 19, Material 3 (<code>floor/material</code>), and Vite 8 Progressive Web App for managing DoorKing gates and the Resident Portal through <code>doorking-api</code>.</em></p>
  <p>
    <a href="https://github.com/rouing/doorking-webui/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/rouing/doorking-webui/ci.yml?branch=main&amp;style=flat-square&amp;logo=githubactions&amp;logoColor=white&amp;label=CI" alt="CI status" /></a>
    <a href="https://github.com/rouing/doorking-webui/tags"><img src="https://img.shields.io/github/v/tag/rouing/doorking-webui?style=flat-square&amp;label=version&amp;color=0078D4" alt="Version" /></a>
    <img src="https://img.shields.io/badge/TypeScript-7.0-3178C6?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript" />
    <a href="https://doorking-docs.docs7.io/web-ui/overview"><img src="https://img.shields.io/badge/docs-Docs7-00639b?style=flat-square" alt="Documentation" /></a>
    <img src="https://img.shields.io/github/last-commit/rouing/doorking-webui?style=flat-square&amp;color=2EA44F" alt="Last commit" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="MIT License" /></a>
  </p>
  <p>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D26-339933?style=flat-square&amp;logo=nodedotjs&amp;logoColor=white" alt="Node.js >= 26" /></a>
    <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&amp;logo=react&amp;logoColor=black" alt="React 19" /></a>
    <a href="https://github.com/floor/material"><img src="https://img.shields.io/badge/Material%203-floor%2Fmaterial%203.23-00639B?style=flat-square&amp;logo=materialdesign&amp;logoColor=white" alt="Material 3 floor/material 3.23" /></a>
    <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&amp;logo=vite&amp;logoColor=white" alt="Vite 8" /></a>
    <a href="https://web.dev/explore/progressive-web-apps"><img src="https://img.shields.io/badge/PWA-Installable-5A0FC8?style=flat-square&amp;logo=pwa&amp;logoColor=white" alt="PWA Installable" /></a>
    <img src="https://img.shields.io/badge/Arch-ARM64%20%C2%B7%20x64-0078D4?style=flat-square" alt="Arch ARM64 · x64" />
  </p>
</div>

---

## Overview

`doorking-webui` is the browser and mobile PWA frontend for [`doorking-api`](https://github.com/rouing/doorking-api). Staff manage directories, live relays, cameras, insights, and board settings for Series 30, Series 4E, and DoorKing 1812 panels; residents use a self-service portal to open gates, view clips, and manage entry codes. Auth uses same-origin `HttpOnly; SameSite=Strict` cookies, WebAuthn passkeys, and password step-up.

## Documentation

- **Web UI guides:** [doorking-docs.docs7.io/web-ui/overview](https://doorking-docs.docs7.io/web-ui/overview)
- **API & OpenAPI 3.1:** [doorking-api.docs7.io](https://doorking-api.docs7.io)
- **LLM index:** [doorking-docs.docs7.io/llms.txt](https://doorking-docs.docs7.io/llms.txt)

## Features

- **Material 3 PWA:** Built on [`floor/material`](https://github.com/floor/material) (`material@3.23.22`) with local `src/ui/` primitives, pre-paint theme boot, 94 compiled Material Symbols SVGs, and `vite-plugin-pwa`.
- **Resident Portal:** Buzz Me In with live cooldown and SSE status, masked keypad codes with reroll, welcome PDFs, clips, and change requests.
- **Admin Console:** Directory `<DataTable>`, E.164 phone parsing, duplicate checks (`00000`–`65405`), CSV import/export, virtualized logs, camera-to-relay mapping, and 24-hour insights.
- **Local RS-232 (Web Serial):** `WebSerialModal.tsx` handles `local_serial` pulls (`FULLHTTP.BIN`, `rcv_out.bin`), `diffHash`-bound sends with `sendBlockers`, and live relays in Chromium browsers.
- **DK Cloud Web:** Opt-in full `Send All Data` path for Series 30 SOAP gates using existing DKS credentials; pulls and relays stay on SOAP, and unsupported edits return `sendBlockers` before transfer. Send and Overwrite dialogs unlock automatically when a valid DK Cloud wait expires, while other blockers stay enforced.
- **Serial Bridge:** Manage `p4-eth`, `p4-wifi6`, and `p4-nano` bridges with LAN handoff, USB-C Web Serial, PoE claim, Web Bluetooth, QR labels, and `/approve` device-code flow.
- **Safe saves & zero telemetry:** Settings use `expectedRevision` (`409 SETTINGS_CHANGED`); SSE drives `JobDock`. Dormant-value notes surface stored-but-inactive values across board settings, Send/Web Serial previews, History, Email, Custom Domain, and Login, while scoped `Clear` preserves hidden or unavailable stored values. Firebase stays unloaded unless `VITE_FIREBASE_*` is set.

## Requirements

- **Node.js `>= 26`** and a same-origin [`doorking-api`](https://github.com/rouing/doorking-api) at [`e22f9ee`](https://github.com/rouing/doorking-api/commit/e22f9ee31a3d7b96422cfaa04aed9df31a59f252) or later. Older APIs omit `openableRelays`, so Hold Open, Security Levels, Anti-Pass Back, and Relay/Elevator show no relays.
- Update the API first. If you roll it back below that commit, roll the web UI back too.
- **Optional:** Desktop Chrome/Edge/Opera (HTTPS or `localhost`) for Web Serial and Web Bluetooth (`p4-wifi6`/`p4-nano`).

## Quick Start

Add a GitHub Packages token (`read:packages`) to `~/.npmrc`:

```ini
@rouing:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=<GITHUB_TOKEN_WITH_READ_PACKAGES>
```

```bash
chmod 600 ~/.npmrc
git clone https://github.com/rouing/doorking-webui.git && cd doorking-webui
npm install
API_ORIGIN=http://127.0.0.1:8080 npm run dev
```

Open `http://localhost:5173`. Docker images: `ghcr.io/rouing/doorking-webui` (see [`rouing/doorking-docker`](https://github.com/rouing/doorking-docker)).

## Development & Tests

```bash
npm run check:icons && npm run format:check && npm run lint && npm run typecheck && npm test && npm run build
```

Run `npm run gen:icons` for icon changes and `npm run gen:api-types` after updating `../api/docs7/openapi.json`.

## Contributing

PRs welcome. Run the checks above before opening a PR and keep fixtures free of private site names, phones, hostnames, and secrets.

## Related Repositories

| Repository                                                                      | Docs                                                                | Description                                                                                                                 |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| [`rouing/doorking-api`](https://github.com/rouing/doorking-api)                 | [Docs](https://doorking-api.docs7.io)                               | Headless Fastify REST API, PostgreSQL 18, DKS Cloud SOAP & direct transports, Series 30 / 4E / 1812 codecs, and OpenAPI 3.1 |
| **[`rouing/doorking-webui`](https://github.com/rouing/doorking-webui)**         | [Docs](https://doorking-docs.docs7.io/web-ui/overview)              | React 19 + `floor/material` + Vite 8 PWA with Web Serial (`local_serial`) and live bridge provisioning                      |
| [`rouing/doorking-mcp`](https://github.com/rouing/doorking-mcp)                 | [Docs](https://doorking-mcp.docs7.io)                               | `@rouing/doorking-mcp` server with stdio & Streamable HTTP, OAuth 2.1, and per-relay `mcpGrant` scopes                      |
| [`rouing/doorking-protocol`](https://github.com/rouing/doorking-protocol)       | [Docs](https://doorking-protocol.docs7.io)                          | Browser-safe `@rouing/doorking-protocol` package for Series 30/4E & 1812 streams, bridge-host helpers, and API contracts    |
| [`rouing/doorking-android`](https://github.com/rouing/doorking-android)         | [Docs](https://doorking-docs.docs7.io/android/overview)             | Native Kotlin + Compose Material 3 app for Android, Glance Wear OS widgets, Android Auto, and AppFunctions                  |
| [`rouing/doorking-win`](https://github.com/rouing/doorking-win)                 | [Docs](https://doorking-docs.docs7.io/windows/overview)             | Native Windows 11 WinUI 3 + Windows App SDK + .NET 10 desktop client (ARM64 & x64)                                          |
| [`rouing/doorking-lora-bridge`](https://github.com/rouing/doorking-lora-bridge) | [Docs](https://doorking-docs.docs7.io/bridge/overview-and-variants) | ESP32-P4 Rev 3.x RS-232/LoRa USB-to-WSS bridge firmware (ESP-IDF v6.1.1; `p4-eth`, `p4-wifi6`, `p4-nano`)                   |
| [`rouing/doorking-docker`](https://github.com/rouing/doorking-docker)           | [Docs](https://doorking-docs.docs7.io/deploy/compose-and-caddy)     | Public Docker Compose + Caddy On-Demand TLS deployment consuming multi-arch GHCR images                                     |
| [`rouing/doorking-alexa`](https://github.com/rouing/doorking-alexa)             | [Docs](https://doorking-docs.docs7.io/alexa/overview)               | Stateless AWS Lambda (`nodejs26.x`, `arm64`, zero runtime deps) adapter for Alexa Smart Home v3                             |
| [`rouing/doorking-docs`](https://github.com/rouing/doorking-docs)               | [Docs](https://doorking-docs.docs7.io)                              | Unified Docs7 documentation portal (`productGroups`) for the DoorKing Gate Manager ecosystem                                |

## Disclaimer

DoorKing Gate Manager is an independent open-source project and is not affiliated with, endorsed by, or sponsored by DoorKing, Inc. (DKS).

## License

Licensed under the [MIT License](LICENSE).

_Last reviewed: 2027-01-02_
