import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { inspectImage } from '../src/firmware.js';
import { startTestServer, TOKENS } from './helpers.js';

/** Smallest buffer that passes as an ESP32 app image carrying a version marker. */
function fakeImage(version) {
  const image = Buffer.alloc(120_000);
  image[0] = 0xe9;
  image.write(`GATE_FW=${version};`, 5000, 'latin1');
  return image;
}

describe('inspectImage', () => {
  it('extracts the embedded version', () => {
    const result = inspectImage(fakeImage('2.1.0'));
    assert.equal(result.ok, true);
    assert.equal(result.version, '2.1.0');
    assert.match(result.md5, /^[0-9a-f]{32}$/);
  });

  it('rejects files that are not ESP32 app images', () => {
    assert.equal(inspectImage(Buffer.alloc(120_000)).error, 'not_an_esp32_app_image');
    const noMarker = Buffer.alloc(120_000);
    noMarker[0] = 0xe9;
    assert.equal(inspectImage(noMarker).error, 'missing_version_marker');
  });
});

describe('OTA flow', () => {
  const upload = (t, image, token = TOKENS.alice) => t.call('/api/firmware', {
    token, method: 'POST', body: image, headers: { 'content-type': 'application/octet-stream' },
  });

  it('offers the update on an idle poll and serves the image to the device only', async () => {
    const t = await startTestServer();
    await t.poll({ fw: '1.0.0' });
    assert.equal((await upload(t, fakeImage('1.1.0'))).status, 200);

    assert.equal(await t.poll({ fw: '1.0.0' }), 'U');
    assert.equal((await t.call('/api/device/firmware', { token: TOKENS.alice })).status, 403);

    const download = await t.call('/api/device/firmware', { token: TOKENS.device });
    assert.equal(download.status, 200);
    assert.match(download.headers.get('x-md5'), /^[0-9a-f]{32}$/);

    await t.poll({ fw: '1.1.0', uptime: '5', reset: 'update' });
    const s = await (await t.call('/api/state', { token: TOKENS.alice })).json();
    assert.equal(s.device.update.status, 'installed');
    await t.close();
  });

  it('never offers an update while a pulse is waiting', async () => {
    const t = await startTestServer();
    await t.poll({ fw: '1.0.0' });
    await upload(t, fakeImage('1.1.0'));
    await t.call('/api/pulse', { token: TOKENS.bob, method: 'POST', body: {} });
    assert.equal(await t.poll({ fw: '1.0.0' }), '1');
    await t.close();
  });

  it('refuses the version the board already runs', async () => {
    const t = await startTestServer();
    await t.poll({ fw: '1.0.0' });
    assert.equal((await upload(t, fakeImage('1.0.0'))).status, 409);
    await t.close();
  });

  it('gives up after three rollbacks', async () => {
    const t = await startTestServer();
    await t.poll({ fw: '1.0.0', uptime: '1000' });
    await upload(t, fakeImage('1.1.0'));

    for (let attempt = 1; attempt <= 3; attempt++) {
      assert.equal(await t.poll({ fw: '1.0.0', uptime: '2000' }), 'U');
      await t.poll({ fw: '1.0.0', uptime: '5', reset: 'update' }); // the new image did not confirm: rolled back
      t.clock.advance(3 * 60_000 + 1);
    }
    await t.poll({ fw: '1.0.0', uptime: '400' });
    const s = await (await t.call('/api/state', { token: TOKENS.alice })).json();
    assert.equal(s.device.update.status, 'gave_up');
    await t.close();
  });
});
