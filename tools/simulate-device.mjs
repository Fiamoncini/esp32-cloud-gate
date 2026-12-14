#!/usr/bin/env node
// Pretends to be the ESP32: polls the server like the firmware does and prints
// what the relay would do. Handy to develop the app without hardware.
//
//   GATE_URL=http://localhost:3000 DEVICE_TOKEN=... node tools/simulate-device.mjs

const url = process.env.GATE_URL ?? 'http://localhost:3000';
const token = process.env.DEVICE_TOKEN;
const intervalMs = Number(process.env.POLL_MS ?? 2500);
if (!token) {
  console.error('Set DEVICE_TOKEN (same value as in the server .env).');
  process.exit(1);
}

const bootedAt = Date.now();
let rssi = -58;

async function poll() {
  rssi = Math.max(-85, Math.min(-45, rssi + Math.round(Math.random() * 4 - 2)));
  const query = new URLSearchParams({
    fw: 'sim-1.0.0',
    rssi: String(rssi),
    uptime: String(Math.floor((Date.now() - bootedAt) / 1000)),
    reset: 'power',
    wifi_drops: '0',
    ota_error: '0',
  });
  try {
    const res = await fetch(`${url}/api/device/poll?${query}`, { headers: { authorization: `Bearer ${token}` } });
    const command = await res.text();
    if (!res.ok) console.error(`poll failed: ${res.status} ${command}`);
    else if (command === '1') console.log(`${new Date().toLocaleTimeString()}  relay pulse`);
    else if (command === 'U') console.log(`${new Date().toLocaleTimeString()}  update offered (ignored by the simulator)`);
  } catch (err) {
    console.error(`poll error: ${err.message}`);
  }
}

console.log(`simulated board polling ${url} every ${intervalMs} ms`);
await poll();
setInterval(poll, intervalMs);
