#!/usr/bin/env node
// Uploads a new firmware image for over-the-air delivery.
//
//   GATE_URL=https://your-gate.example ADMIN_TOKEN=... node tools/upload-firmware.mjs build/gate-controller.ino.bin
//
// Use the *app* image (gate-controller.ino.bin), not the merged one. Bump
// FIRMWARE_VERSION in the sketch first: the server refuses the version the board
// already runs. The board only updates while idle and rolls back on its own if
// the new image cannot reach the server. Cancel with: --cancel

import { readFile } from 'node:fs/promises';

const url = process.env.GATE_URL;
const token = process.env.ADMIN_TOKEN;
const [arg] = process.argv.slice(2);
if (!url || !token || !arg) {
  console.error('usage: GATE_URL=... ADMIN_TOKEN=... node tools/upload-firmware.mjs <app.bin | --cancel>');
  process.exit(1);
}
if (arg.includes('merged')) {
  console.error('Use the app image (*.ino.bin), not the merged one.');
  process.exit(1);
}

const headers = { authorization: `Bearer ${token}` };
const res = arg === '--cancel'
  ? await fetch(`${url}/api/firmware`, { method: 'DELETE', headers })
  : await fetch(`${url}/api/firmware`, {
    method: 'POST',
    headers: { ...headers, 'content-type': 'application/octet-stream' },
    body: await readFile(arg),
  });
console.log(res.status, await res.text());
process.exit(res.ok ? 0 : 1);
