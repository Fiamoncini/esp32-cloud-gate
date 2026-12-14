import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';

import { startTestServer, TOKENS } from './helpers.js';

describe('authentication', () => {
  let t;
  before(async () => { t = await startTestServer(); });
  after(() => t.close());

  it('rejects requests without a bearer token', async () => {
    assert.equal((await t.call('/api/state')).status, 401);
  });

  it('ignores tokens sent in the query string', async () => {
    assert.equal((await t.call(`/api/state?token=${TOKENS.alice}`)).status, 401);
  });

  it('keeps the device and the users apart', async () => {
    assert.equal((await t.call('/api/state', { token: TOKENS.device })).status, 403);
    assert.equal((await t.call('/api/device/poll', { token: TOKENS.alice })).status, 403);
  });

  it('only lets firmware admins upload firmware', async () => {
    const res = await t.call('/api/firmware', { token: TOKENS.bob, method: 'DELETE' });
    assert.equal(res.status, 403);
  });

  it('sends security headers', async () => {
    const res = await t.call('/');
    assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  });
});

describe('brute-force protection', () => {
  it('blocks a client after 10 wrong tokens, even with a forged X-Forwarded-For', async () => {
    const t = await startTestServer();
    for (let i = 0; i < 10; i++) {
      await t.call('/api/state', { token: `wrong-${i}`, headers: { 'x-forwarded-for': `10.0.0.${i}` } });
    }
    const res = await t.call('/api/state', { token: TOKENS.alice, headers: { 'x-forwarded-for': '10.9.9.9' } });
    assert.equal(res.status, 429);

    t.clock.advance(15 * 60_000 + 1);
    assert.equal((await t.call('/api/state', { token: TOKENS.alice })).status, 200);
    await t.close();
  });
});

describe('pulse flow', () => {
  let t;
  beforeEach(async () => {
    if (t) await t.close();
    t = await startTestServer();
  });
  after(() => t.close());

  const state = async () => (await t.call('/api/state', { token: TOKENS.alice })).json();
  const pulse = (body) => t.call('/api/pulse', { token: TOKENS.alice, method: 'POST', body: body ?? {} });

  it('refuses to pulse while the board is offline', async () => {
    const res = await pulse();
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), { error: 'offline' });
  });

  it('delivers a pulse on the next poll and then reports movement', async () => {
    assert.equal(await t.poll(), '0');
    assert.equal((await pulse()).status, 200);
    assert.equal((await state()).phase, 'sending');

    assert.equal(await t.poll(), '1');
    assert.equal((await state()).phase, 'moving');
    assert.equal((await pulse()).status, 409, 'busy while moving');

    t.clock.advance(7500);
    await t.poll();
    const s = await state();
    assert.equal(s.phase, 'ready');
    assert.equal(s.history[0].actor, 'alice');
    assert.equal(s.history[0].pulse, true);
  });

  it('drops a pulse the board did not fetch within 15 s', async () => {
    await t.poll();
    await pulse();
    t.clock.advance(16_000);
    t.tick();
    assert.equal(await t.poll(), '0');
    assert.match((await state()).history[0].text, /não respondeu/);
  });

  it('auto-close sends a second pulse after the chosen minutes', async () => {
    await t.poll();
    await pulse({ closeAfterMin: 2 });
    assert.equal(await t.poll(), '1');

    t.clock.advance(2 * 60_000);
    await t.poll(); // keeps the board online
    t.tick();
    assert.equal(await t.poll(), '1');
    assert.equal((await state()).autoClose, null);
  });

  it('a manual pulse cancels a pending auto-close', async () => {
    await t.poll();
    await pulse({ closeAfterMin: 5 });
    await t.poll();
    t.clock.advance(8000);
    await t.poll();

    const bob = await t.call('/api/pulse', { token: TOKENS.bob, method: 'POST', body: {} });
    assert.equal(bob.status, 200);
    const s = await state();
    assert.equal(s.autoClose, null);
    assert.ok(s.history.some((h) => h.actor === 'bob' && /abre e fecha de alice/.test(h.text)));
  });

  it('validates closeAfterMin', async () => {
    await t.poll();
    for (const closeAfterMin of [0, 61, 2.5, '5']) {
      assert.equal((await pulse({ closeAfterMin })).status, 400, `closeAfterMin=${closeAfterMin}`);
    }
  });
});

describe('device telemetry', () => {
  it('records reboots with the reason the board reports', async () => {
    const t = await startTestServer();
    await t.poll({ uptime: '5000' });
    await t.poll({ uptime: '12', reset: 'brownout' });
    const s = await (await t.call('/api/state', { token: TOKENS.alice })).json();
    assert.match(s.history[0].text, /queda de tensão/);
    assert.equal(s.device.quality, 'excellent');
    await t.close();
  });

  it('notifies when the board goes offline and comes back', async () => {
    const t = await startTestServer();
    await t.poll();
    t.tick();
    t.clock.advance(91_000);
    t.tick();
    await t.poll();
    t.tick();
    assert.deepEqual(t.sent.map((n) => n.kind), ['connection', 'connection']);
    await t.close();
  });
});

describe('schedules', () => {
  it('creates, fires once per minute and deletes a schedule', async () => {
    const t = await startTestServer(); // clock starts Monday 12:00 in São Paulo
    const create = await t.call('/api/schedules', { token: TOKENS.alice, method: 'POST', body: { time: '12:01', days: [1] } });
    assert.equal(create.status, 201);

    await t.poll();
    t.clock.advance(60_000);
    await t.poll();
    t.tick();
    t.tick();
    assert.equal(await t.poll(), '1');
    assert.equal(await t.poll(), '0', 'fires only once in that minute');

    const { schedules } = await (await t.call('/api/state', { token: TOKENS.alice })).json();
    assert.equal((await t.call(`/api/schedules/${schedules[0].id}`, { token: TOKENS.alice, method: 'DELETE' })).status, 200);
    await t.close();
  });

  it('rejects malformed schedules', async () => {
    const t = await startTestServer();
    for (const body of [{ time: '24:00', days: [] }, { time: '7:00', days: [] }, { time: '07:00', days: [7] }, {}]) {
      const res = await t.call('/api/schedules', { token: TOKENS.alice, method: 'POST', body });
      assert.equal(res.status, 400, JSON.stringify(body));
    }
    await t.close();
  });
});

describe('voice endpoint', () => {
  it('answers in plain text for Siri Shortcuts', async () => {
    const t = await startTestServer();
    const offline = await t.call('/api/voice?action=status', { token: TOKENS.bob });
    assert.match(offline.headers.get('content-type'), /text\/plain/);
    assert.match(await offline.text(), /sem internet/);

    await t.poll();
    assert.match(await (await t.call('/api/voice', { token: TOKENS.bob })).text(), /Pulso enviado/);
    assert.equal(await t.poll(), '1');
    await t.close();
  });
});
