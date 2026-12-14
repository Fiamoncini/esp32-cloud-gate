import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { loadConfig, parseUserTokens } from '../src/config.js';
import { sanitizePreferences, wants } from '../src/push.js';
import { dueSchedules, parseSchedule, scheduleWithin } from '../src/schedules.js';
import { zonedTime } from '../src/time.js';

const strong = (s) => s.padEnd(24, 'x');

describe('config', () => {
  const base = {
    USER_TOKENS: `alice:${strong('a')},bob:${strong('b')}`,
    DEVICE_TOKEN: strong('d'),
    FIRMWARE_ADMINS: 'alice',
  };

  it('parses user tokens', () => {
    assert.deepEqual(parseUserTokens('alice:one,bob:two'), [{ name: 'alice', token: 'one' }, { name: 'bob', token: 'two' }]);
  });

  it('loads a valid configuration', () => {
    const config = loadConfig(base);
    assert.equal(config.users.length, 2);
    assert.deepEqual(config.firmwareAdmins, ['alice']);
    assert.equal(config.vapid, null);
  });

  it('refuses weak, duplicated or missing secrets', () => {
    assert.throws(() => loadConfig({ ...base, DEVICE_TOKEN: 'short' }), /at least 16/);
    assert.throws(() => loadConfig({ ...base, DEVICE_TOKEN: strong('a') }), /unique/);
    assert.throws(() => loadConfig({ ...base, USER_TOKENS: '' }), /required/);
    assert.throws(() => loadConfig({ ...base, FIRMWARE_ADMINS: 'mallory' }), /not in USER_TOKENS/);
  });
});

describe('schedules', () => {
  const monday = { weekday: 1, hhmm: '22:00', minuteKey: '2026-01-05 22:00', minuteOfDay: 22 * 60 };

  it('parses and normalizes days', () => {
    assert.deepEqual(parseSchedule({ time: '22:00', days: [5, 1, 1] }), { ok: true, value: { time: '22:00', days: [1, 5] } });
  });

  it('finds due schedules once per minute', () => {
    const list = [
      { time: '22:00', days: [], enabled: true },
      { time: '22:00', days: [0], enabled: true }, // Sundays only
      { time: '22:00', days: [], enabled: false },
      { time: '22:00', days: [], enabled: true, lastRun: monday.minuteKey },
    ];
    assert.deepEqual(dueSchedules(list, monday), [list[0]]);
  });

  it('detects a schedule coming up, across midnight', () => {
    const late = { weekday: 1, minuteOfDay: 23 * 60 + 58 };
    assert.equal(scheduleWithin([{ time: '00:01', days: [], enabled: true }], late, 3), true);
    assert.equal(scheduleWithin([{ time: '00:05', days: [], enabled: true }], late, 3), false);
  });
});

describe('time', () => {
  it('uses the gate time zone, not the host one', () => {
    const t = zonedTime(Date.UTC(2026, 0, 5, 1, 30), 'America/Sao_Paulo'); // 22:30 on Sunday in São Paulo
    assert.equal(t.hhmm, '22:30');
    assert.equal(t.weekday, 0);
  });
});

describe('push preferences', () => {
  it('drops unknown keys and non-boolean values', () => {
    assert.deepEqual(sanitizePreferences({ others: false, mine: 'yes', evil: true }),
      { others: false, mine: false, connection: true, schedule: false });
  });

  it('routes notifications by kind and author', () => {
    const alice = { name: 'alice', prefs: { others: true, mine: false } };
    assert.equal(wants(alice, { kind: 'pulse', author: 'bob' }), true);
    assert.equal(wants(alice, { kind: 'pulse', author: 'alice' }), false);
    assert.equal(wants(alice, { kind: 'connection' }), true);
  });
});
