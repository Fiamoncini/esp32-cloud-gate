# esp32-cloud-gate

[![CI](https://github.com/Fiamoncini/esp32-cloud-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/Fiamoncini/esp32-cloud-gate/actions/workflows/ci.yml)

Open my parents' sliding gate from anywhere: an ESP32 with a relay sits next to the gate's control board, a small Node.js server bridges it to the internet, and the family uses a PWA on their phones (or asks Siri).

It has been running on a real gate since August 2026. This repository is the cleaned-up, public version of that project.

<p align="center">
  <img src="docs/screenshots/app.png" width="260" alt="Main screen: connected, ready to trigger">
  <img src="docs/screenshots/schedules.png" width="260" alt="Recurring schedules">
  <img src="docs/screenshots/history.png" width="260" alt="History with board diagnostics">
</p>

<sub>The app is in Brazilian Portuguese, since that is who uses it. Code, comments and docs are in English.</sub>

## What it does

- **One-tap trigger** from any phone, with the name of who pressed it in everyone's history
- **"Abre e fecha"** (open, then close): a pulse now and a second one after 2 to 15 minutes, cancelled automatically if someone else presses in between
- **Recurring schedules**, for example "every weekday at 07:30", evaluated in the gate's time zone
- **Push notifications** per phone: someone else triggered it, the gate went offline or came back, a schedule fired
- **Siri Shortcuts** endpoint that answers in plain text, so Siri can read it out loud
- **Over-the-air firmware updates** with automatic rollback, so a bad build never needs a trip to the gate
- **Board diagnostics** in the app: Wi-Fi signal over the last 24 h, uptime, Wi-Fi drops and *why* the board last rebooted (power loss, brownout, watchdog...)

## How it works

```mermaid
flowchart LR
    phone["Phone (PWA)<br/>or Siri Shortcut"] -- "HTTPS + Bearer token<br/>POST /api/pulse" --> server
    subgraph cloud["Cloud (Render, Fly, a VPS...)"]
        server["Node.js server<br/>state machine, schedules,<br/>push, OTA staging"]
    end
    esp["ESP32<br/>behind home NAT"] -- "HTTPS poll every 2.5 s<br/>GET /api/device/poll" --> server
    server -- "0 = nothing<br/>1 = pulse<br/>U = update" --> esp
    esp -- "relay closes 800 ms" --> board["Gate control board<br/>push-button input"]
```

The ESP32 has no public IP and I did not want to open ports on the home router, so **the board polls** the server instead of the server reaching the board. Each poll carries the board's telemetry, and the answer is a single character. The connection is kept alive between polls, so there is one TLS handshake instead of roughly 35,000 a day.

There is **no sensor on the gate**. The relay is wired in parallel with the control board's push button, so the system only sends *pulses*, exactly like pressing that button: one pulse opens a closed gate and closes an open one. The UI is honest about this. It says "pulse sent / gate received it / moving", never "open" or "closed". The firmware supports an optional reed switch for the day one gets installed.

```
ready ──request──▶ sending ──board polls──▶ moving ──travel time──▶ ready
                      │
                      └── not fetched in 15 s ──▶ dropped (never fires hours later)
```

## Reliability: nobody is standing next to the gate

The board is mounted in a guardhouse. Every failure mode has to recover on its own:

| Failure | Recovery |
|---|---|
| Loop stuck (blocking call, deadlock) | Task watchdog restarts the chip after 30 s |
| Wi-Fi drops and `autoReconnect` gives up | `WiFi.begin()` re-issued every 30 s |
| Router up but no internet, wedged TLS stack, DNS failure | No `200` from the server for 5 min: restart (never mid-pulse) |
| Bad firmware pushed over the air | New image runs in *pending verify* state and is only marked valid after it reaches the server. If it crashes first, the bootloader rolls back |
| Server restarts mid-pulse | Pending pulses expire after 15 s instead of firing late |
| Power loss, brownout | Reported to the server as the reboot reason and shown in the app |

Reboot reasons survive `ESP.restart()` through RTC memory, so the app can tell "restarted itself after 5 min without the server" apart from "the power went out".

> **A bug worth reading about.** The Arduino core enables OTA rollback through a weak C hook, `verifyRollbackLater()`. Defining it in a `.cpp` or `.ino` file without `extern "C"` gives it a C++-mangled name: the linker happily keeps the core's default, every new image is confirmed at boot, and rollback silently never happens. The first version of this project had exactly that bug, which only showed up when reading the linker map. See [`OtaUpdater.cpp`](firmware/gate-controller/OtaUpdater.cpp).

## Security

This controls physical access to a house, so the public version was hardened:

- **Bearer tokens in the `Authorization` header**, never in URLs, so they stay out of access logs, browser history and proxies
- **Separate roles**: the board's token can only poll and download firmware. People's tokens can only use the app. Only listed admins can upload firmware
- **Constant-time token comparison** (SHA-256 digests plus `timingSafeEqual`)
- **Brute-force lockout** keyed on `req.ip` with an explicit `trust proxy` hop count. Keying on the raw `X-Forwarded-For` header would let an attacker rotate fake IPs; there is a test for that
- **Startup refuses weak or reused secrets** (fewer than 16 characters, or the same token twice)
- **Strict Content-Security-Policy** (`default-src 'self'`, no inline scripts, no third-party CDNs), plus `nosniff`, `frame-ancestors 'none'` and `no-referrer`
- Shared login links carry the token in the **URL fragment** (`#t=`), which browsers never send to the server
- **TLS certificate pinning** on the board via `CLOUD_ROOT_CA` (optional; the build warns when it is missing)
- The board's local web page is **off by default** and protected with HTTP Basic auth when enabled
- **Firmware images are validated** (ESP32 image magic byte plus an embedded version marker) and checked by MD5 on the board (integrity against corrupted downloads, not authenticity: see Known limits)

Known limits: a token is a shared secret per person (no accounts, no 2FA), and OTA images are not cryptographically signed. Both are on the roadmap.

## Repository layout

```
firmware/gate-controller/   Arduino sketch for the ESP32
  gate-controller.ino         setup/loop: wires the modules together
  Gate.*                      non-blocking relay pulse, optional reed switch
  CloudClient.*               polling, telemetry, keep-alive TLS
  OtaUpdater.*                download, flash, rollback confirmation
  Connectivity.*              Wi-Fi recovery, server-silence restart, watchdog
  BootReason.*                reset reason across restarts (RTC memory)
  LocalApi.*                  optional LAN fallback page
  config.example.h            copy to config.h (git-ignored)
server/                     Node.js 20+ / Express 5
  src/gate.js                 pulse state machine (pure, clock-injected)
  src/app.js                  HTTP routes
  src/auth.js                 tokens, roles, rate limiting
  src/firmware.js             OTA staging and outcome tracking
  src/messages.js             every user-facing string (pt-BR)
  public/                     the PWA: vanilla JS, no build step
  test/                       node:test suite, runs against a real HTTP server
tools/
  simulate-device.mjs         pretend to be the ESP32 (develop without hardware)
  upload-firmware.mjs         stage a new firmware for OTA
```

## Running it

### Server

```bash
cd server
cp .env.example .env        # fill in tokens: openssl rand -hex 24
npm install
npm run dev                 # http://localhost:3000
```

No hardware yet? Run the simulated board in another terminal:

```bash
GATE_URL=http://localhost:3000 DEVICE_TOKEN=<same as .env> node tools/simulate-device.mjs
```

Then open `http://localhost:3000/#t=<your user token>`.

Tests and lint:

```bash
npm test     # auth, pulse flow, auto-close, schedules, OTA, telemetry
npm run lint
```

**Deploying** (Render, Fly.io, any VPS): build command `npm install`, start command `npm start`, the variables from `.env.example`, and `TRUST_PROXY_HOPS=1` behind a platform proxy. History and schedules live in a JSON file. On hosts with an ephemeral disk, point `DATA_FILE` at a persistent volume. Phones re-send their push subscription on every visit, so those recover on their own.

### Firmware

Hardware: an ESP32-WROOM-32 dev board ("ESP32 Dev Module" in Arduino), a 5 V single-channel relay module, and the gate control board's push-button terminals. Built and tested with **arduino-esp32 core 3.3.11**.

| Relay module | ESP32 |
|---|---|
| S (signal) | GPIO 13 |
| + | VIN (5 V) |
| − | GND |

Relay output **COM + NO** go to the control board's push-button input, in parallel with the existing button.

```bash
cd firmware/gate-controller
cp config.example.h config.h      # Wi-Fi, server URL, device token, root CA
arduino-cli core install esp32:esp32@3.3.11
arduino-cli compile --fqbn esp32:esp32:esp32 --output-dir build .
arduino-cli upload  --fqbn esp32:esp32:esp32 -p COM3 .
```

After the first USB flash, updates go over the air:

```bash
# bump FIRMWARE_VERSION in gate-controller.ino, compile, then:
GATE_URL=https://your-gate.example ADMIN_TOKEN=... node tools/upload-firmware.mjs firmware/gate-controller/build/gate-controller.ino.bin
```

The server offers the update only while the gate is idle and no schedule fires in the next 3 minutes. The app's history shows each attempt, and the server gives up after 3 rollbacks.

### Siri

In the Shortcuts app: **Get Contents of URL** `https://your-gate.example/api/voice?action=trigger`, with header `Authorization: Bearer <your token>`, followed by **Speak Text** on the result. Use `action=status` for "is the gate moving?".

## API

All routes take `Authorization: Bearer <token>`.

| Route | Role | Purpose |
|---|---|---|
| `GET /api/device/poll?fw&rssi&uptime&reset&wifi_drops&ota_error` | device | report health, receive `0` / `1` / `U` |
| `GET /api/device/firmware` | device | download the staged image (`304` when none) |
| `GET /api/state` | user | everything the app renders |
| `POST /api/pulse` `{ closeAfterMin? }` | user | one pulse, optionally a second after N minutes |
| `POST /api/auto-close/cancel` | user | cancel the pending second pulse |
| `GET /api/voice?action=trigger\|status` | user | plain-text answers for Siri |
| `POST /api/schedules` `{ time: "HH:MM", days: [0-6] }` | user | add a schedule (empty days = every day) |
| `POST /api/schedules/:id/toggle`, `DELETE /api/schedules/:id` | user | enable/disable, remove |
| `GET /api/push/key`, `POST /api/push/subscribe \| preferences \| unsubscribe` | user | Web Push |
| `POST /api/firmware` (binary), `DELETE /api/firmware` | admin | stage or cancel an OTA update |

## Roadmap

- [ ] Reed switch on the real gate, so the app can show open/closed instead of "pulse sent"
- [ ] Port the firmware to ESP-IDF with FreeRTOS tasks (network and relay on separate tasks)
- [ ] MQTT over TLS instead of HTTP polling, for instant delivery and less traffic
- [ ] Signed OTA images (ESP32 Secure Boot v2 or app-level signature check)
- [ ] Per-person accounts with revocable sessions instead of shared tokens
- [ ] An MCP server, so an AI assistant can answer "did anyone open the gate tonight?"

## License

[MIT](LICENSE)
