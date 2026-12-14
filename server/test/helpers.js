import { createApp } from '../src/app.js';
import { createStore } from '../src/store.js';

export const TOKENS = {
  alice: 'alice-token-0123456789abcdef',
  bob: 'bob-token-0123456789abcdef00',
  device: 'device-token-0123456789abcd',
};

export function fakeClock(start = Date.UTC(2026, 0, 5, 15, 0, 0)) { // a Monday, 12:00 in São Paulo
  let now = start;
  return { now: () => now, advance: (ms) => { now += ms; } };
}

/** Boots the app on a random port and returns helpers bound to it. */
export async function startTestServer(overrides = {}) {
  const clock = overrides.clock ?? fakeClock();
  const config = {
    port: 0,
    deviceToken: TOKENS.device,
    users: [{ name: 'alice', token: TOKENS.alice }, { name: 'bob', token: TOKENS.bob }],
    firmwareAdmins: ['alice'],
    travelMs: 7500,
    timeZone: 'America/Sao_Paulo',
    trustProxy: 0,
    appVersion: 'test',
    vapid: null,
    ...overrides.config,
  };
  const sent = [];
  const notifier = { enabled: false, publicKey: null, send: (n) => sent.push(n) };
  const store = createStore(null);
  const { app, tick } = createApp({ config, store, notifier, clock });

  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const call = (path, { token, method = 'GET', body, headers = {} } = {}) => fetch(base + path, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body && !Buffer.isBuffer(body) ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
  });

  /** What the ESP32 does every 2.5 s. */
  const poll = async (telemetry = {}) => {
    const qs = new URLSearchParams({ fw: '1.0.0', rssi: '-58', uptime: '3600', reset: 'power', ...telemetry });
    const res = await call(`/api/device/poll?${qs}`, { token: TOKENS.device });
    return res.text();
  };

  return { base, call, poll, clock, store, tick, sent, close: () => new Promise((r) => server.close(r)) };
}
