<div align="center">
  <img src="docs/icon.png" alt="DoorKing Gate Manager" width="96" />
  <h1>DoorKing Gate Manager — Web UI</h1>
  <p><em>Standalone React 19, Material 3 Expressive (<a href="https://github.com/floor/material"><code>floor/material</code></a>), and Vite 8 Progressive Web App (PWA) for managing DoorKing telephone-entry gates and the Resident Self-Service Portal through <a href="https://github.com/rouing/doorking-api"><code>doorking-api</code></a>.</em></p>
  <p>
    <a href="https://github.com/rouing/doorking-webui/actions/workflows/docker.yml"><img src="https://img.shields.io/github/actions/workflow/status/rouing/doorking-webui/docker.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=GHCR%20build" alt="GHCR Build" /></a>
    <a href="https://github.com/rouing/doorking-webui/tags"><img src="https://img.shields.io/github/v/tag/rouing/doorking-webui?style=flat-square&label=version&color=0078D4" alt="Version" /></a>
    <a href="https://github.com/rouing/doorking-webui"><img src="https://img.shields.io/github/languages/top/rouing/doorking-webui?style=flat-square&logo=typescript&logoColor=white&color=3178C6" alt="Top Language" /></a>
    <a href="https://github.com/rouing/doorking-webui/commits/main"><img src="https://img.shields.io/github/last-commit/rouing/doorking-webui?style=flat-square&color=2EA44F" alt="Last Commit" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/github/license/rouing/doorking-webui?style=flat-square&color=blue" alt="License: MIT" /></a>
  </p>
  <p>
    <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/Node.js-%3E%3D26-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js >= 26" /></a>
    <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-19-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" /></a>
    <a href="https://github.com/floor/material"><img src="https://img.shields.io/badge/Material%203-floor%2Fmaterial%203.23-00639B?style=flat-square&logo=materialdesign&logoColor=white" alt="Material 3 floor/material 3.23" /></a>
    <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-8-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite 8" /></a>
    <a href="https://web.dev/explore/progressive-web-apps"><img src="https://img.shields.io/badge/PWA-Installable-5A0FC8?style=flat-square&logo=pwa&logoColor=white" alt="PWA Installable" /></a>
    <img src="https://img.shields.io/badge/Arch-ARM64%20%C2%B7%20x64-0078D4?style=flat-square" alt="Arch ARM64 · x64" />
  </p>
</div>

---

## Overview

`doorking-webui` is the browser and mobile PWA frontend for the DoorKing Gate Manager stack. It gives property managers, HOA boards, and security staff a workspace for directory management, live relay control, camera verification, access insights, and board configuration, while providing residents a self-service portal to open gates, view activity clips, and manage their entry credentials.

---

## Features

### Material 3 Expressive Shell & PWA

- **Responsive desktop and mobile layouts** built on [`floor/material`](https://github.com/floor/material) (`material@3.23.22`, `material/react`) and local M3 Expressive primitives in `src/ui/` (`Surface`, `DataTable`, `Accordion`, `Alert`, `Popover`, `OverlayHost`, `StatusChip`, `FieldRow`, `NativeField`, `Typography`, and layout helpers), with no third-party Material UI or Emotion runtime dependencies.
- **Cool-blue L0–L4 tonal surfaces & pre-paint theme boot**: `src/ui/tokens.css` defines all 53 `--mtrl-sys-color-*` baseline tokens (without importing `material/styles/base-elements`), 15 typescale roles, and L0–L4 tonal surface levels (`surface`, `surface-container-low`, `surface-container`, `surface-container-high`, `surface-container-highest`) in light mode and lifted cool-blue dark mode (`#181C20` canvas). `public/theme-boot.js` sets `data-theme-mode` and `<meta name="theme-color">` before first paint so reloads do not flash. `src/ui/theme.ts` mirrors those hex values in pure TypeScript so `test/theme.test.ts` checks CIE `L*` surface monotonicity and WCAG 2.1 AA contrast (`>= 4.5:1` text and paired roles, `>= 3.0:1` `outline`).
- **Deterministic Material Symbols SVG icon codegen**: `npm run gen:icons` compiles the fixed 94-icon manifest in `scripts/gen-icons.mjs` from `@iconify-json/material-symbols` (dev-only) into inline SVG paths in `src/ui/icons.tsx` (`ICON_PATHS`, `ICON_SVG`, `<Icon />`, and `registerMaterialIcons()` for `material/core/icons`). Icons add no runtime icon-pack dependency; `npm run check:icons` verifies `src/ui/icons.tsx` matches the manifest.
- **History-aware mobile Back navigation** (`back.ts`) that returns to the previous page or tab across Staff and Resident views and handles switching between the Resident and Staff portals.
- **QuickJump command palette** (`Cmd/Ctrl+K`) for jumping between gates, residents, and settings panes.
- **Installable Service Worker** built with `vite-plugin-pwa` (`injectManifest`) and Workbox.

### Resident Self-Service Portal

- **Buzz Me In relay control** across all openable gate relays, applying the server's `cooldownSeconds` immediately on response, with per-user **Visible gate relays** preferences synced to Android and Android Auto.
- **Live relay status** via foreground Server-Sent Events (`GET /api/portal/gates/:phone/events`), pausing automatically when the tab is hidden with exponential-backoff reconnect on `502`/`503`/server restart and fallback polling.
- **Personal credentials & PDF welcome sheet**: masked keypad code with daily-capped reroll and printable welcome instructions PDF (`apiBlob()` with `401` sign-out and `403` step-up handling).
- **Activity & requests**: personal gate history with camera clips, `hidePortalHoldNoise` filtering, suspicious-activity reporting, and self-service directory change requests.

### Gate Administration

- **Directory**:
  - Desktop `<DataTable>` with inline expanded `RecentTransactions`; mobile borderless tonal cards, Extended FAB, slide-up `ResidentForm`, and collapsible `MobileRecentTransactions` pill cards.
  - NANP and international E.164 phone parsing and formatting via `libphonenumber-js`.
  - Visible-only search matching (never matches masked phone or entry code digits while hidden) and duplicate detection across directory codes, entry codes, and card numbers (`00000`–`65405`, 5-digit zero-padded, including `00000`).
  - Bulk edits, DoorKing CSV import/export (including comma-separated card numbers `00000`–`65405` plus `H` hidden, `FL` floor, and `ER` elevator reference columns), and printable resident PDFs.
- **Transactions & Cameras**:
  - Virtualized desktop table (`@tanstack/react-virtual`) and paged mobile `TransactionCard` list.
  - Visible-only search matching (ignores hidden entry codes while matching visible card numbers) and paired `Hold Begin`/`Hold End` noise filtering around `Portal Open` events.
  - **Camera Channel ↔ Relay** mapping (`All relays` or specific named relays per channel).
- **Live Relays, Gate Sheet, Job Dock & Web Serial Sync**:
  - Live relay status and timed hold-open auto-release using configured relay names.
  - Foreground Server-Sent Events live updates for `JobDock` (`GET /api/gates/:phone/events`), including `gate` events for connection, DK Cloud, and capability changes, a compact `"Running"` status pill (`jobLabel`), log-parsed `%` progress bar (`Session Complete: Success` → `100%`), expandable raw DKS modem logs, out-of-band board-change alerts (`Pull`, or admin-only `Overwrite`), and failure `recovery` hints (`overwrite`, `retry`, `repair_in_portal`, `check_pull`).
  - **Web Serial Sync Modal** (`WebSerialModal.tsx`) for `local_serial` gates and **on-site Local RS-232 fallback** on any existing gate: **Pull residents** (`FULLHTTP.BIN`), **Pull activity** (`rcv_out.bin`), **Send to gate** (diff preview bound by `diffHash`, blocked-change table for `sendBlockers`, progress bar, cancel, check-pull verification, and recovery hints), out-of-band board-change handling (**Pull** or admin-only **Overwrite anyway**), and interactive **Live relays** (`'K'` status read + `'M'/'P'/'R'/'T'` hold/release toggle with server history audit logging).
  - Both the regular Send dialog and the Web Serial send preview display `sendBlockers` returned by the server and disable sending with no override until resolved. Sends, overwrites, and local serial sends carry the preview `diffHash`; a changed preview returns 409 (`SEND_PREVIEW_CHANGED`).
  - **DK Cloud Web (gate login settings):** Opt-in edit-send path for Series 30 gates on the four SOAP connection types using the gate's existing DKS login (find entry systems, choose one, or turn it off). Pulls and live relays stay on SOAP; there is no cloud-only push. Some portal labels still wait for a live check (`CLOUD_APB_LABELS_UNVERIFIED`), so the server refuses real cloud sends until verified.
  - **Revision-checked settings saves:** `GET /login`, `/prefs`, and `/settings` return `revision`. Saves (`PUT`), `POST /login/local-serial`, and `POST /bridges` with `assign` send `expectedRevision`. If another admin changed settings first, the server returns 409 (`SETTINGS_CHANGED`) without saving.
  - Mobile `GateSheet` keeps draft `Save to working copy` / `Discard unsaved` actions hidden until Board Settings has unsaved edits.
- **Access Insights (`Audit`)**:
  - Traffic KPIs, 24-hour activity chart, dormant credentials, unknown cards, high-frequency/off-hours entry codes, open Suspicious Activity reports, and pending Resident Requests.
- **History & Rollback**:
  - Gate users (including viewing and revoking pending gate share invitations), **Past pulls** archive (Compare/Restore), collapsible **Email delivery** log (`GET /api/gates/:phone/emails`), and **Events** audit log with inline Revert.

### Board Settings & System Settings

- **Eight Connection Types & Gate Login**: configure and switch between **DKS Cellular** (`dks_cellular`), **DKS Data over IP** (`dks_data_ip`), **DKS VoIP Voice + Data** (`dks_voip`), **IM Server Modem** (`im_server_modem`), **Local RS-232 (Web Serial)** (`local_serial`), and—when enabled on the server (`session.transports`)—direct **Network (TCP)** (`network_tcp`, host + port), **RS-232 Direct** (`rs232`, serial device + `9600`/`19200` baud), and **Serial Bridge** (`serial_bridge`, on-site bridge device dialing out to the server), plus dual-panel shared DKS System Phone (`dksPhone`) support and capability-aware UI.
- **Serial Bridge (`serial_bridge`)**:
  - **System Settings → Bridge devices (Gate-Owned Bridges, enabled when `BRIDGE_ENABLED=true` on the API server)**:
    - View the gate's **Active** and **Standby** bridges with live online status, board variant (`P4 PoE Ethernet` / `P4 Wi-Fi 6 + PoE` / `P4 Nano`), identity key source (`ECDSA eFuse` / `Software NVS`), serial readiness, and available GitHub firmware update (`Update vX.Y.Z`) chips; switch a Standby bridge to Active with 1-click **Use for Serial Bridge**; **Rename** inline; trigger capability-gated **Identify** (`identify_led` vs. console-only tooltip); open the **Manage** (Bridge Admin) panel; **Print Label** (printable permanent 16-hex `deviceId` and QR code via `qrcode`—the ephemeral RAM-only 8-character `claimCode` is never printed on labels); **Revoke** (step-up); or **Forget** (step-up, disabled while active and not revoked).
    - **USB-C Console Device-Code Approval (`/approve` / `/approve?code=XXXX-XXXX`, `BridgeConsoleApprove.tsx`)**: staff/admin approval view (`GET /api/bridge/console-auth/:code` and `POST /api/bridge/console-auth/:code/approve`, step-up) for `login` on a bridge's USB-C UART0 console; approves or denies the 8-character Crockford Base32 challenge code, claims an unlinked bridge to a chosen gate in one step, and sends the admin's gate list to the console menu.
    - **Four Browser Provisioning Paths**:
      1. **Local Setup Page (`GET /`) LAN Handoff (`Provision over LAN`)**: displays `transports.bridgeHost` with a copy button, accepts a bridge IPv4 address or `<hostname>.local` to generate a one-click launch/copy link `http://<bridge-ip-or-host>/?serverHost=<encoded bridgeHost>` (universal browser support including iOS Safari and Firefox with zero Mixed Content; `GET /` implements protocomm Security 2 in pure JS on `http://` when `linked == 1`), and provides an inline paste form for `deviceId` + `claimCode` + `name` to claim without leaving the dialog.
      2. **USB-C Web Serial (`Set up over USB-C (Web Serial)`, Chromium / Edge)**: opens the ESP32-P4's dedicated CH343P USB-C UART0 console at `115200` baud `8N1` (`web-serial-prov.ts`), immediately de-asserts DTR and RTS (`setSignals({ dataTerminalReady: false, requestToSend: false })`) before any read or write so RTS never resets `EN` and DTR never disturbs `GPIO35` (Ethernet RMII `TXD1`), exchanges `\n`-delimited NDJSON (`info`, `configure`, `identify`) while skipping human console logs/prompts, configures `serverHost` and Ethernet (plus Wi-Fi only when `features.includes("wifi")` on `p4-wifi6` or `p4-nano`), and claims the bridge in one click using the read `deviceId` + `claimCode`.
      3. **Zero-Touch PoE Ethernet Claim**: for PoE bridges built with `CONFIG_DKS_DEFAULT_SERVER_HOST` that dial out automatically on first boot, claim directly in the **Register a bridge** form with the 16-hex `deviceId`, display `name`, and 8-character Crockford Base32 `claimCode` (`XXXX-XXXX`), optionally switching the gate to Serial Bridge immediately.
      4. **Web Bluetooth (`Set up over Bluetooth`, `p4-wifi6` / `p4-nano`, Chromium / Edge)**: discovers `DKS-Bridge-*` over GATT service `d9a40000-7b3c-4f2e-9a1d-6c8e5f102b00` (`web-bluetooth.ts`), reads `info` (prefilling `deviceId` + unlinked `claimCode`), configures `serverHost`, Ethernet, and Wi-Fi, and triggers claim; notes that `p4-eth` has no wireless radio and uses LAN or USB-C instead.
  - **Browser Provisioning Support Matrix & Hardware Variant Capabilities**:

    | Provisioning Path                                                                            | `p4-eth` (`ESP32-P4-POE-ETH`)                        | `p4-wifi6` (`ESP32-P4-NANO-WIFI6-DB`, `ESP32-C5`)          | `p4-nano` (`ESP32-P4-NANO`, `ESP32-C6`)                    | Desktop Chrome / Edge / Opera          | Android Chrome / Edge                  | Firefox & Safari (macOS / iOS)     |
    | -------------------------------------------------------------------------------------------- | ---------------------------------------------------- | ---------------------------------------------------------- | ---------------------------------------------------------- | -------------------------------------- | -------------------------------------- | ---------------------------------- |
    | **1. Local Setup Page (`GET /`) LAN Handoff** (`http://<bridge-ip-or-host>/?serverHost=...`) | Supported (Ethernet / PoE)                           | Supported (Ethernet / PoE or Wi-Fi)                        | Supported (Ethernet / PoE or Wi-Fi)                        | Supported (zero Mixed Content)         | Supported (zero Mixed Content)         | Supported (universal browser path) |
    | **2. USB-C Web Serial** (`115200` 8N1 over CH343P UART0, DTR/RTS de-asserted)                | Supported (Ethernet + `serverHost`, 1-click claim)   | Supported (Ethernet + Wi-Fi + `serverHost`, 1-click claim) | Supported (Ethernet + Wi-Fi + `serverHost`, 1-click claim) | Supported (`'serial' in navigator`)    | Not supported                          | Not supported (use LAN `GET /`)    |
    | **3. Zero-Touch PoE Ethernet Claim** (`CONFIG_DKS_DEFAULT_SERVER_HOST` + `claimCode`)        | Supported                                            | Supported                                                  | Supported                                                  | Supported                              | Supported                              | Supported                          |
    | **4. Web Bluetooth** (`DKS-Bridge-*` GATT)                                                   | Not applicable (no wireless radio; use LAN or USB-C) | Supported (unlinked or 10 min offline post-link)           | Supported (unlinked or 10 min offline post-link)           | Supported (`'bluetooth' in navigator`) | Supported (`'bluetooth' in navigator`) | Not supported (use LAN `GET /`)    |

  - **Manage / Bridge Admin Panel (`BridgeAdmin.tsx`)**: available in **System Settings → Bridge** for the active `serial_bridge` device or via **Manage** on any bridge in **System Settings → Bridge devices**:
    - **Status**: live hardware and link telemetry (`boardVariant`, `chipRev`, `ECDSA eFuse` vs. `Software NVS` key-source badge, firmware/ESP-IDF versions, uptime, heap, reset reason/crash note, USB/serial readiness, baud rate, USB IDs and byte/session counters, WebSocket/Ethernet link, IPv4 mode/address/gateway/DNS, LoRa radio state/profile, and last trial outcome; Wi-Fi SSID and RSSI are shown only on `p4-wifi6` and `p4-nano`, and hidden on `p4-eth`).
    - **Logs**: paged monospace log viewer (`logs_get`) with `Load older` / `Load newer` cursor navigation (`since` / `next`) and ring-buffer overwrite notice (`lost`).
    - **Network & Server**: configure DHCP or static IPv4 (`ethIp`, `ethNetmask`, `ethGateway`, `ethDns`), hostname, and `serverHost` with step-up confirmation and a **300 s auto-revert trial** (reverts automatically if the bridge does not complete `welcome` within 5 minutes); displays read-only Wi-Fi SSID and local-setup guidance only on `p4-wifi6` and `p4-nano` (hidden on `p4-eth`).
    - **Radio Settings & Advanced AT**: read (`Read from radio` when `readSupported`) and update LoRa parameters (SF `7–12`, bandwidth, coding rate, power `10–22 dBm`, network ID `0–255`, TX/RX channels `0–81`, address, LBT, and key `0`, sending only modified fields) or run up to 8 **Advanced AT** commands checked client-side against command allowlist and range rules, gated on the `radio_at` feature, step-up authentication, and required far-unit on-site matching acknowledgement (`acknowledgeFarUnit`).
    - **Recover Radio & Restart**: exit stuck LoRa AT command mode (**Recover radio**, highlighted when `radio !== 'ok'`) and remotely reboot the bridge (**Restart**, step-up and confirmation protected).
    - **Security 2 Local Sign-In Grant & Offline Break-Glass**: issue a single-use SRP6a Protocomm Security 2 local sign-in grant (`POST /api/gates/:phone/bridges/:id/local-auth-grant`, `30–600 s` TTL, step-up) for signing in to `http://<bridge-ip>/` while the bridge is linked, or reveal the offline break-glass local user (`POST /api/gates/:phone/bridges/:id/local-user/reveal`, step-up) when the bridge is offline.
    - **Firmware OTA & GitHub Releases One-Click Pull**: check the latest bridge firmware release on GitHub (`GET /api/bridge/ota-releases/github-latest`), pull release binaries into the server in one click (`POST /api/bridge/ota-releases/github-import`, step-up), or upload a custom `.bin` (gate admins upload gate-scoped firmware; server admins can also upload global releases via `POST /api/admin/bridge-ota/releases`, step-up), start a board-variant-matched (`p4-eth` / `p4-wifi6` / `p4-nano`) OTA update (`POST /api/gates/:phone/bridges/:id/ota/start`, step-up) with live progress polling (`GET /api/gates/:phone/bridges/:id/ota/status`), or abort a running update (`POST /api/gates/:phone/bridges/:id/ota/abort`). Web Serial and Web Bluetooth Protocomm Security 2 provisioning sessions are hardened against stale-request races and malformed frames.
    - **Security Audit Log (`Audit`)**: paged bridge security audit trail (`GET /api/gates/:phone/bridges/:id/audit`) recording local sign-in grants, offline break-glass reveals, console approvals, and OTA events.
  - **Add Gate & Settings → Gate Access**: claim a bridge inline when adding a `serial_bridge` gate (Bridge Device ID, Claim Code, and optional Bridge Name), or select from the gate's non-revoked bridges in **Settings → Gate Access**, inspect active bridge telemetry (firmware, serial baud, Wi-Fi RSSI) and **Identify** / **Revoke** actions, and surface offline / USB-serial-unready warnings, `radio === 'unknown'` LoRa AT-command-mode alerts, and working-copy send-safety blocks (`bridgeUnsafeSection` in `header` / `names` / `phone` / `cards`).
- **Local RS-232 (Web Serial) & On-Site Fallback**:
  - Works with standalone offline DoorKing boards across Series 30 (`1833`/`1834`/`1835`/`1837`/`1838`), Series 4E (`1803PC`/`1815`/`1817`/`1818`), and DoorKing 1812 via `local_serial`, and provides **on-site Local RS-232 fallback** on any existing gate when the primary link or DKS Cloud is unavailable.
  - **Browser & adapter support**: runs in desktop Chromium browsers (**Chrome, Edge, Opera** on Windows, macOS, Linux, and ChromeOS) over HTTPS (or `localhost`) using a standard USB-to-RS-232 adapter (FTDI, CP210x, CH340, PL2103/PL2303). Unsupported browsers (Firefox, Safari, mobile) feature-detect `'serial' in navigator` and display a desktop Chrome/Edge guidance hint.
  - **Add Gate (`Local RS-232 (Web Serial)`)**: selects a serial port, uses server-supplied baud choices (`9600` or `19200`) and firmware range checks from `GET /api/gate-capabilities`, pulls the initial board image directly over RS-232 (`Hardware (RTS/CTS)` or `None (3-wire cable)` flow control), and registers the gate.
  - **Parity with server sync**: Web Serial pulls and sends check the server-supplied firmware range, protect against out-of-band board changes (**Pull** to re-sync residents, or admin-only **Overwrite anyway**), bind sends to the preview `diffHash` (409 `SEND_PREVIEW_CHANGED` if it changed), and display `sendBlockers` in the send preview before writing.
  - **Gate connection & capability guards**: supports switching existing gates to and from `local_serial`, baud rate updates, and per-gate browser baud/flow-control preferences in `localStorage` (`dk.webSerial.<phone>`). When `!serverInitiated` (`local_serial`), **Schedules** restricts actions to camera `snapshots` and **Resident Portal** admin settings disable unattended `autoSendReroll` and `autoSendVisibility` toggles with an inline explanation.
- **Gate Families & Board Profiles**:
  - **Three supported families**: **Series 30** (`1833`/`1834`/`1835`/`1837`/`1838`), **Series 4E** (`1803PC`/`1815`/`1817`/`1818`), and **DoorKing 1812**. Gate cards show a family badge (`Series 30`, `Series 4E`, or `Series 1812`), and the UI uses server-returned capabilities to choose available screens, connection types, relays, and controls rather than guessing from model numbers.
  - **Optional board profile fields**: **Add Gate** and **System Settings → Gate connection** include **Board model** (filtered to the selected family), **Board revision** (`A`–`Z`, with `Z` labeled `Z or higher`), and **MemPLUS** (`Not set`, `On`, or `Off` when the server marks `supportsMemPlus`, such as on Series 4E). If a pull reports a different MemPLUS state than saved, **Gate connection** shows an advisory warning that does not block pulls or sends.
  - **Live-relay notes & recorded holds**: when server-side live relays are unavailable due to board revision, family, or connection type, the UI displays the server-driven explanation (and a resident-safe version in the Resident Portal). **System Settings → Gate connection** lists active **Recorded relay holds** (who set each hold or `seen held at the gate`, timestamp, and optional auto-release time) with a **Remove record** button.
- **DoorKing 1812 Details (`systemFamily: 'series1812'`)**:
  - **Family selector**: **Add Gate** lets you pick Series 30, Series 4E, or DoorKing 1812; the family cannot be changed once the gate is added. Connection types follow server capabilities (1812 allows DKS Cellular, IM Server Modem, Network (TCP), RS-232 Direct, and Local RS-232 only), as do the direct-network default port (`1500` vs. `1040`) and the Local RS-232 image size (6 KB vs. 128 KB). **System Settings** shows the family and board info (board ID, firmware) as read-only, with plain-English firmware notices, and hides Series-30-only settings (memory size, area codes, anti-pass-back, 1816 interface, tracker, directory digits, hidden directory).
  - **100-slot Directory**: directory slots `01`–`50` plus device-only slots `dev-51`–`dev-100`, with a Device-Only filter, device type (card / transmitter / access code / other), device number, time zones `T0`–`T6` with the board's exclusion rules, momentary or hold relay mode, a phone number only on directory codes `24`–`50` (up to 20 characters), a directory-code anomaly warning, 5-digit generated access codes, and the same rules in CSV import. Floor, elevator, security level, and card lists are hidden.
  - **Schema-driven Board Settings**: the 12 board groups (General, Relays, Time Zones, Hold Open, Call Forward, Do Not Disturb, Holidays, Facility Codes, Flash Codes, Board Email, Email Notifications, Troubleshooting) render from the API's typed settings rows (time ranges, day and relay masks, holiday dates, device pickers; secret fields are masked and never re-sent). Pages the 1812 does not have (Display, Elevator Reference, Anti-Pass Back, and the Series-30 hold-open, holiday, security, and facility pages) are hidden.
  - **Eight relays**: Live Relays shows relays `0`–`7` with Hold Open / Release only and an `Unknown (comm error)` state for expansion relays. Relay names are board settings (15 characters) saved through the working copy. On a direct network (`network_tcp`) connection the relay list is manual-only: it loads when you tap **Refresh state** and never refreshes in the background, because a direct connection briefly pauses the board's own email notifications (an on-screen note explains this).
  - **Transactions & Schedules**: an **Email Sent** badge on events the board emailed; scheduled pulls on a direct network connection note the brief connection.
  - **Writes disabled**: while the server's 1812 writes flag (`DKS_ENABLE_1812_WRITES`) is off, the working copy can still be edited and saved, but every **Send** action (sidebar and phone navigation, Schedules, and the Web Serial dialog) is disabled with a notice.
  - **Web Serial**: `local_serial` and on-site fallback pull and send the 6 KB `data1812.bin` image and the transaction log using `@rouing/doorking-protocol/series1812` via `src/serial/local-sync.ts`; sending is subject to the writes flag above. Live relay control over Web Serial is not available on the 1812.
- **Board & Schedules**: factory-default-aware 2-Line vs. 8-Line LCD detection, inline **Relay 0–2 entry code range** validation in **Board Settings → Relays** (edited ranges must be both blank or both 4-digit codes with `From <= To` and no overlap across relays 0–2, highlighting invalid fields before saving), named relays across Schedules and Anti-Passback (**APB** hides sub-settings when `Off`, shows `Re-Sync List` only when `Re-Sync All Devices` is active, and groups scheduled re-sync controls into a single card), and floating US holidays.
- **Community Branding**: per-gate display name, URL slug (`?gate=<slug>`), accent color picker, PNG/JPEG/WebP logo upload/removal, and live preview.
- **Custom Domain (`GateCustomDomainCard`)**: bind a dedicated hostname (such as `community.example.org`) with `CNAME`/`A`/`AAAA` and `_doorking-verify` `TXT` DNS verification, one-click copy buttons, automatic HTTPS status, and removal safeguards.
- **Single Sign-On (`GateSsoCard`)**: OIDC configuration with Google Workspace, Microsoft Entra ID, Okta, and Custom OIDC presets, multi-domain `redirectUris` copy buttons, inline **Test Discovery**, **Apply to all staff/admins** bulk enforcement, and per-user `ssoMode` (`off` / `optional` / `required`) in **Gate Users**.
- **Per-Gate Outbound Email (`GateEmailCard`)**: choose between **Platform SMTP** (sending via the server's default SMTP relay with per-gate sender display name and `Reply-To` overrides) and **Custom per-gate SMTP** (custom SMTP host, port, `STARTTLS` / `SMTPS` / `Auto` TLS security, username, encrypted password preservation across edits, custom `From` address, inline **Send test email**, and reset to platform default).
- **Email & Gate Alerts & Webhooks**: extra alert recipients, repeated denied entry code threshold, admin audit alerts, **Send test alert**, and outbound HMAC-signed webhooks.

### Authentication, SSO Discovery & Connected Clients

- **Passkeys & push approval**: local accounts, WebAuthn passkeys (autofill and step-up confirmation), and **Approve with Android app** 2-digit number-match push approval with an 8-character code fallback.
- **Email-first SSO discovery vs. custom domains**:
  - On the generic hub domain (`hub.example.com`), SSO buttons stay hidden until the user enters an email or username tied to an SSO-enabled gate (`POST /api/auth/lookup` dynamically reveals that gate's branding and SSO action).
  - On verified custom domains (`community.example.org`) or explicit `?gate=<slug>` sign-in links, that gate's branding and SSO sign-in button appear immediately on load.
- **Resident Social Login & hybrid auth-class isolation**:
  - Supports **Continue with Google / Microsoft / Apple / Facebook / LinkedIn** on the sign-in screen and Resident Portal invitation acceptance screen when configured on the server and enabled for the gate (`residentPortal.allowSocialLogin`, managed in **System Settings → Security & Resident Portal**).
  - Manages linked social providers under **User Settings → Social sign-in** (`GET / POST / DELETE /api/me/social*`), and respects `authClass: 'social_resident'` (`accountSecurityLocked` and `hasHiddenStaffGates` banners prompting hybrid staff+resident users to sign in with their password, passkey, or staff SSO to access staff gates or security settings).
- **URL token hygiene**: one-time URL hash tokens (`#verify=`, `#reset=`, `#invite=`, `#sso=`, `#social-linked=`, and allowlisted `#sso-error=` / `#social-error=` / `#social-link-error=` codes) are scrubbed immediately via `history.replaceState` so tokens never remain in browser history.
- **Gate share invitations**: Account Settings shows a **Pending invitations** card (`ShareInvitesCard.tsx`) so recipients can accept (with step-up verification when required) or decline incoming gate shares before access is granted. Gate admins can view and revoke pending invitations in **Gate Users**.
- **Self-service account deletion**: users can permanently delete their account from `/delete-account` or **Account Settings → Delete Account** (`DeleteAccountPage.tsx`). Deletion requires confirmation and recent sign-in (`REAUTH_REQUIRED` for SSO/social providers) and blocks deletion when the user is the last admin of a gate (`LAST_GATE_ADMIN`) or the last server admin (`LAST_SERVER_ADMIN`).
- **Native app handoff & notifications**: `doorking://signin?server=...` and `doorking://invite?server=...` deep links, unified Web Push (VAPID) and Android FCM device management, per-category Email & Push alert toggles (`alertPrefs`), and **Connected AI & Voice Clients** OAuth grant inspection with instant per-client revocation for MCP AI assistants and optional [Amazon Alexa](https://github.com/rouing/doorking-alexa) voice links (plus `Alexa Open` activity labeling).

---

## Requirements

- **Node.js**: `>= 26`
- **Backend**: A running [`doorking-api`](https://github.com/rouing/doorking-api) instance
- **Local RS-232 (Web Serial)** _(optional)_: Desktop **Chrome, Edge, or Opera** (Windows, macOS, Linux, or ChromeOS) over HTTPS or `localhost` with a USB-to-RS-232 adapter (FTDI, CP210x, CH340, or PL2103/PL2303)
- **Serial Bridge Browser Provisioning** _(optional)_: Any browser (including iOS Safari and Firefox) for **Local Setup Page (`GET /`) LAN Handoff** and **Zero-Touch PoE Claim**; desktop **Chrome, Edge, or Opera** over HTTPS/`localhost` for **USB-C Web Serial** (`115200` 8N1 over CH343P UART0); desktop or Android **Chrome / Edge** over HTTPS/`localhost` for **Web Bluetooth** (`p4-wifi6` and `p4-nano`)

---

## Installation & Development

Before running `npm install`, configure `@rouing` for GitHub Packages in `~/.npmrc` using a GitHub personal access token (classic) with `read:packages`:

```ini
@rouing:registry=https://npm.pkg.github.com
//npm.pkg.github.com/:_authToken=<GITHUB_TOKEN_WITH_READ_PACKAGES>
```

Run `chmod 600 ~/.npmrc`. The repo-local `.npmrc` already sets `@rouing:registry=https://npm.pkg.github.com` and contains no token.

Clone the repository and install dependencies:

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

---

## Production Build & Configuration

Build the static bundle to `dist/`:

```bash
npm run build
```

### Optional Firebase Web Analytics & Performance Monitoring

By default, builds include zero telemetry and never load the Firebase SDK. To enable anonymous, ad-free Firebase Web Analytics and Performance Monitoring, pass the following `VITE_FIREBASE_*` environment variables at build time (via `.env.local` or Docker `--build-arg`):

| Variable                            | Required (when enabled) | Purpose                                   |
| ----------------------------------- | ----------------------- | ----------------------------------------- |
| `VITE_FIREBASE_API_KEY`             | Yes                     | Firebase Web API key                      |
| `VITE_FIREBASE_PROJECT_ID`          | Yes                     | Firebase project ID                       |
| `VITE_FIREBASE_APP_ID`              | Yes                     | Firebase web app ID                       |
| `VITE_FIREBASE_AUTH_DOMAIN`         | Optional                | Firebase auth domain                      |
| `VITE_FIREBASE_STORAGE_BUCKET`      | Optional                | Firebase storage bucket                   |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Optional                | Firebase sender ID                        |
| `VITE_FIREBASE_MEASUREMENT_ID`      | Optional                | Google Analytics measurement ID (`G-...`) |

When configured:

- Loading is gated on `sessionAuthenticated && isWebDiagnosticsEnabled()`, so nothing loads or emits while signed out.
- Ad storage, ad user data, and ad personalization consent are always denied. Automatic page views and Performance auto-instrumentation stay permanently disabled, and page location/title use synthetic placeholders (`https://doorking.invalid/` / `Doorking Gate`).
- Only allowlisted zero-PII events (`auth_sign_in`, `gate_buzz`, `diagnostics_test`), parameters (`method`, `surface`, `result`, `trigger`, `outcome`), and sanitized trace tokens are recorded.
- Users can opt out at any time under **Account Settings → Privacy & diagnostics** (persisted in `localStorage` under `dk:diagnosticsOptOut`).
- When `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_PROJECT_ID`, or `VITE_FIREBASE_APP_ID` are unset, the Firebase chunks are never loaded and the diagnostics toggle is omitted from the UI.

---

## Deployment

Deploy `dist/` behind the **same origin** as `doorking-api` so `HttpOnly; SameSite=Strict` session cookies, WebAuthn passkey `rpID` validation, and OIDC redirect URIs work without cross-origin configuration.

### Same-Origin Caddyfile Example

```caddyfile
hub.example.com {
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

> **Reverse proxy header note:** `/api/*` also proxies the Serial Bridge WebSocket endpoint (`/api/bridge/v1`, `wss://<PUBLIC_HOST>/api/bridge/v1`) and OTA binary stream (`/api/bridge/v1/ota/:releaseId`) when `BRIDGE_ENABLED=true` on `doorking-api`. If you set a custom `Permissions-Policy` response header on your reverse proxy, make sure it does not block `serial=(self)` or `bluetooth=(self)` so the browser Web Serial API (for Local RS-232 and ESP32-P4 USB-C bridge setup) and Web Bluetooth API (`p4-wifi6` / `p4-nano` bridge setup) remain available.

### Docker

Prebuilt multi-arch (`linux/amd64` and `linux/arm64`) images are published to GitHub Container Registry at **`ghcr.io/rouing/doorking-webui`**. For a complete multi-container deployment with PostgreSQL 18, `doorking-api`, `doorking-mcp`, and Caddy On-Demand TLS for custom domains, see [**`rouing/doorking-docker`**](https://github.com/rouing/doorking-docker).

To build and run the standalone container locally, pass `~/.npmrc` as a BuildKit secret so credentials stay out of image layers:

```bash
DOCKER_BUILDKIT=1 docker build --secret id=npmrc,src="$HOME/.npmrc" -t doorking-webui .
docker run -p 8080:8080 doorking-webui
```

---

## Security

- **Same-origin sessions & step-up:** Uses `HttpOnly; SameSite=Strict` cookies alongside WebAuthn passkeys and password step-up confirmation for sensitive actions.
- **URL token scrubbing:** One-time hash tokens (`#verify=`, `#reset=`, `#invite=`, `#sso=`, `#social-linked=`, and allowlisted error codes) are cleared immediately via `history.replaceState`.
- **Role & auth-class isolation:** Resident Social Login sessions (`authClass: 'social_resident'`) are locked to eligible Resident Portal gates and cannot open staff tools or account security settings.
- **Zero telemetry by default:** Builds without `VITE_FIREBASE_*` never load Firebase; enabled builds enforce zero-PII allowlists, denied ad consent, and opt-out persistence (`dk:diagnosticsOptOut`).

---

## Typechecking & Tests

Run icon checks, formatting, linting, TypeScript typechecking across application and test configs, the Node.js test runner, and the production build:

```bash
npm run check:icons
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

`npm test` runs `node --test`, including `test/theme.test.ts` (CIE `L*` surface monotonicity, WCAG 2.1 AA contrast, and `tokens.css` parity against `src/ui/theme.ts` and `material`'s 53 baseline color tokens). After changing the icon manifest in `scripts/gen-icons.mjs`, regenerate `src/ui/icons.tsx` with `npm run gen:icons`. After updating `../api/docs7/openapi.json`, regenerate `src/generated/openapi.d.ts` with `npm run gen:api-types` (`openapi-typescript`). Run `npm run format` to apply Prettier formatting.

To skip the initial formatting commit in `git blame`:

```bash
git config blame.ignoreRevsFile .git-blame-ignore-revs
```

---

## Related Repositories

| Repository                                                                      | Description                                                                                                                                       |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`rouing/doorking-api`](https://github.com/rouing/doorking-api)                 | Headless Fastify REST API, PostgreSQL 18 store, DKS Cloud SOAP & direct transports, Series 30 / 4E / 1812 binary codecs, and OpenAPI docs         |
| **[`rouing/doorking-webui`](https://github.com/rouing/doorking-webui)**         | React 19 + Material 3 (`floor/material`) + Vite 8 PWA with Web Serial (`local_serial`) and live bridge provisioning                               |
| [`rouing/doorking-mcp`](https://github.com/rouing/doorking-mcp)                 | REST-backed MCP server (`@rouing/doorking-mcp`) with stdio & Streamable HTTP, OAuth 2.1, and per-relay scopes                                     |
| [`rouing/doorking-protocol`](https://github.com/rouing/doorking-protocol)       | Shared browser-safe TypeScript package (`@rouing/doorking-protocol`) for Series 30/4E & 1812 byte streams, bridge-host helpers, and API contracts |
| [`rouing/doorking-android`](https://github.com/rouing/doorking-android)         | Native Kotlin + Jetpack Compose Material 3 app for Android, Wear OS widgets, Android Auto, and AppFunctions                                       |
| [`rouing/doorking-win`](https://github.com/rouing/doorking-win)                 | Native Windows 11 WinUI 3 + Windows App SDK + .NET 10 desktop client (ARM64 & x64)                                                                |
| [`rouing/doorking-lora-bridge`](https://github.com/rouing/doorking-lora-bridge) | ESP32-P4 Rev 3.x RS-232/LoRa USB-to-WSS bridge firmware (ESP-IDF v6.1.1; `p4-eth`, `p4-wifi6`, `p4-nano`)                                         |
| [`rouing/doorking-docker`](https://github.com/rouing/doorking-docker)           | Public Docker Compose + Caddy On-Demand TLS deployment consuming multi-arch GHCR images                                                           |

---

## Contributing

Issues and pull requests are welcome. Before opening a pull request, verify that icon checks, formatting, linting, typechecks, unit tests, and the build pass:

```bash
npm run check:icons
npm run format:check
npm run lint
npm run typecheck
npm test
npm run build
```

---

## Disclaimer

DoorKing Gate Manager is an independent open-source project and is not affiliated with, endorsed by, or sponsored by DoorKing, Inc. (DKS).

## License

Licensed under the [MIT License](LICENSE).

_Last reviewed: 2026-12-29_
