// HTTP API. Two kinds of callers:
//   - the board (role "device"): polls for commands and downloads firmware
//   - the family's phones (role "user"): the PWA in /public, plus Siri Shortcuts

import express from 'express';
import { fileURLToPath } from 'node:url';

import { createAuthMiddleware, createRateLimiter, createTokenRegistry } from './auth.js';
import { detectReboot, parseTelemetry, signalQuality, SignalHistory } from './device.js';
import { FirmwareManager, inspectImage, MAX_IMAGE_BYTES } from './firmware.js';
import { GateController } from './gate.js';
import { render, resetText, voice } from './messages.js';
import { sanitizePreferences } from './push.js';
import { dueSchedules, MAX_SCHEDULES, parseSchedule, scheduleWithin } from './schedules.js';
import { HISTORY_LIMIT } from './store.js';
import { zonedTime } from './time.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public', import.meta.url));
const DEVICE_LOST_MS = 90_000;
const MAX_SUBSCRIPTIONS = 30;

function securityHeaders(req, res, next) {
  res.set({
    'Content-Security-Policy': [
      "default-src 'self'", "img-src 'self' data:", "style-src 'self'", "script-src 'self'",
      "connect-src 'self'", "manifest-src 'self'", "worker-src 'self'",
      "frame-ancestors 'none'", "base-uri 'none'", "form-action 'self'",
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  });
  if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
  next();
}

/**
 * @param {{ config: ReturnType<import('./config.js').loadConfig>,
 *           store: ReturnType<import('./store.js').createStore>,
 *           notifier: { enabled: boolean, publicKey: string | null, send(n: object): void },
 *           clock?: { now(): number } }} deps
 */
export function createApp({ config, store, notifier, clock = { now: Date.now } }) {
  const gate = new GateController({ clock, travelMs: config.travelMs });
  const firmware = new FirmwareManager({ clock });
  const signal = new SignalHistory();
  const limiter = createRateLimiter({ clock });
  const requireRole = createAuthMiddleware({ registry: createTokenRegistry(config), limiter });

  /** Last telemetry sample from the board. */
  let device = null;
  let lastReboot = null;
  /** 'online' | 'offline' | null (never seen); push only fires on transitions */
  let connection = null;

  function emit(event) {
    if (!event) return;
    const msg = render(event);
    if (!msg) return;
    const entry = { at: clock.now(), text: msg.text };
    if (msg.actor) entry.actor = msg.actor;
    if (msg.pulse) entry.pulse = true;
    store.data.history.unshift(entry);
    store.data.history.length = Math.min(store.data.history.length, HISTORY_LIMIT);
    store.save();
    if (msg.notify) notifier.send(msg.notify);
  }

  const now = () => clock.now();
  const zonedNow = () => zonedTime(now(), config.timeZone);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy); // number of proxy hops in front of us (Render = 1)
  app.use(securityHeaders);
  app.use(express.static(PUBLIC_DIR, { index: 'index.html' }));

  const json = express.json({ limit: '16kb' });
  const user = requireRole('user');
  const admin = requireRole('user', { admin: true });
  const board = requireRole('device');

  // ---------------------------------------------------------------- device

  app.get('/api/device/poll', board, (req, res) => {
    gate.deviceSeen();

    const sample = parseTelemetry(req.query, now());
    if (sample) {
      const rebooted = detectReboot(device, sample);
      if (rebooted) {
        lastReboot = { at: now() - sample.uptimeS * 1000, reason: sample.reset };
        emit({ type: 'device.rebooted', reason: sample.reset, rssiBefore: device?.rssi ?? null });
      }
      firmware.observe(device, sample, rebooted).forEach(emit);
      signal.add(sample.rssi, now());
      device = sample;
    }

    res.type('text/plain');
    const pulse = gate.takePending();
    if (pulse) {
      emit({ type: 'pulse.delivered', ...pulse });
      return res.send('1'); // the board closes the relay as soon as it reads this
    }
    const idle = gate.phase() === 'ready' && !gate.autoClose && !scheduleWithin(store.data.schedules, zonedNow(), 3);
    if (device && idle && firmware.shouldOffer(device.version)) {
      emit({ type: 'firmware.offered', ...firmware.markOffered() });
      return res.send('U');
    }
    return res.send('0');
  });

  app.get('/api/device/firmware', board, (req, res) => {
    const release = firmware.release;
    if (!release || release.status !== 'pending') return res.status(304).end(); // "no update" for HTTPUpdate
    res.set({ 'Content-Type': 'application/octet-stream', 'x-MD5': release.md5 });
    return res.send(release.image);
  });

  // ---------------------------------------------------------------- app

  app.get('/api/state', user, (req, res) => {
    emit(gate.expirePending());
    res.json({
      actor: req.actor.name,
      version: config.appVersion,
      online: gate.isOnline(),
      phase: gate.phase(),
      travelMs: config.travelMs,
      remainingTravelMs: gate.remainingTravelMs(),
      autoClose: gate.autoCloseStatus(),
      push: notifier.enabled,
      schedules: store.data.schedules.map(({ lastRun, ...s }) => s),
      history: store.data.history.slice(0, 30),
      device: device && {
        version: device.version,
        rssi: device.rssi,
        quality: signalQuality(device.rssi),
        uptimeS: device.uptimeS,
        wifiDrops: device.wifiDrops,
        signal: signal.summary(),
        lastReboot: lastReboot && { at: lastReboot.at, reason: resetText(lastReboot.reason) },
        update: firmware.status(),
      },
    });
  });

  app.post('/api/pulse', user, json, (req, res) => {
    const { closeAfterMin } = req.body ?? {};
    if (closeAfterMin !== undefined && !(Number.isInteger(closeAfterMin) && closeAfterMin >= 1 && closeAfterMin <= 60)) {
      return res.status(400).json({ error: 'invalid_close_after' });
    }
    const result = gate.request({ actor: req.actor.name, via: 'app', closeAfterMin });
    if (!result.ok) return res.status(409).json({ error: result.error });
    result.events.forEach(emit);
    return res.json({ ok: true });
  });

  app.post('/api/auto-close/cancel', user, (req, res) => {
    emit(gate.cancelAutoClose(req.actor.name));
    res.json({ ok: true });
  });

  // Siri / Shortcuts: "Get Contents of URL" with an Authorization header,
  // then "Speak Text" with the response.
  app.get('/api/voice', user, (req, res) => {
    res.type('text/plain');
    const action = req.query.action ?? 'trigger';
    if (action !== 'trigger' && action !== 'status') return res.status(400).send(voice.invalid);
    if (!gate.isOnline()) return res.send(voice.offline);

    if (action === 'status') {
      if (gate.phase() !== 'ready') return res.send(voice.moving);
      const last = store.data.history.find((h) => h.pulse && h.actor);
      if (!last) return res.send(voice.idle);
      const time = new Date(last.at).toLocaleTimeString('pt-BR', { timeZone: config.timeZone, hour: '2-digit', minute: '2-digit' });
      return res.send(voice.idleSince(last.actor, time));
    }
    const result = gate.request({ actor: req.actor.name, via: 'voice' });
    if (!result.ok) return res.send(result.error === 'offline' ? voice.offline : voice.busy);
    result.events.forEach(emit);
    return res.send(voice.sent);
  });

  // ---------------------------------------------------------------- schedules

  const findSchedule = (id) => store.data.schedules.find((s) => s.id === Number(id));

  app.post('/api/schedules', user, json, (req, res) => {
    const parsed = parseSchedule(req.body);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    if (store.data.schedules.length >= MAX_SCHEDULES) return res.status(400).json({ error: 'too_many_schedules' });

    store.data.schedules.push({ id: store.data.nextId++, ...parsed.value, by: req.actor.name, enabled: true });
    store.data.schedules.sort((a, b) => a.time.localeCompare(b.time));
    emit({ type: 'schedule.created', actor: req.actor.name, time: parsed.value.time });
    return res.status(201).json({ ok: true });
  });

  app.post('/api/schedules/:id/toggle', user, (req, res) => {
    const schedule = findSchedule(req.params.id);
    if (!schedule) return res.status(404).json({ error: 'not_found' });
    schedule.enabled = !schedule.enabled;
    store.save();
    return res.json({ ok: true, enabled: schedule.enabled });
  });

  app.delete('/api/schedules/:id', user, (req, res) => {
    const schedule = findSchedule(req.params.id);
    if (!schedule) return res.status(404).json({ error: 'not_found' });
    store.data.schedules = store.data.schedules.filter((s) => s !== schedule);
    emit({ type: 'schedule.deleted', actor: req.actor.name, time: schedule.time });
    return res.json({ ok: true });
  });

  // ---------------------------------------------------------------- push

  const ownSubscription = (req) => {
    const endpoint = req.body?.endpoint;
    return store.data.subscriptions.find((s) => s.subscription.endpoint === endpoint && s.name === req.actor.name);
  };

  app.get('/api/push/key', user, (req, res) => {
    if (!notifier.enabled) return res.status(503).json({ error: 'push_disabled' });
    return res.json({ publicKey: notifier.publicKey });
  });

  app.post('/api/push/subscribe', user, json, (req, res) => {
    const { subscription, preferences } = req.body ?? {};
    if (typeof subscription?.endpoint !== 'string' || !subscription.endpoint.startsWith('https://')) {
      return res.status(400).json({ error: 'invalid_subscription' });
    }
    const subs = store.data.subscriptions;
    const isNew = !subs.some((s) => s.subscription.endpoint === subscription.endpoint);
    store.data.subscriptions = [
      ...subs.filter((s) => s.subscription.endpoint !== subscription.endpoint),
      { name: req.actor.name, subscription, prefs: sanitizePreferences(preferences), at: now() },
    ].slice(-MAX_SUBSCRIPTIONS);
    if (isNew) emit({ type: 'push.subscribed', actor: req.actor.name });
    else store.save();
    return res.json({ ok: true });
  });

  app.post('/api/push/preferences', user, json, (req, res) => {
    const sub = ownSubscription(req);
    if (!sub) return res.status(404).json({ error: 'not_found' });
    sub.prefs = sanitizePreferences(req.body.preferences);
    store.save();
    return res.json({ ok: true });
  });

  app.post('/api/push/unsubscribe', user, json, (req, res) => {
    const sub = ownSubscription(req);
    if (sub) {
      store.data.subscriptions = store.data.subscriptions.filter((s) => s !== sub);
      emit({ type: 'push.unsubscribed', actor: req.actor.name });
    }
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------- firmware (admins)

  app.post('/api/firmware', admin, express.raw({ type: 'application/octet-stream', limit: MAX_IMAGE_BYTES }), (req, res) => {
    const image = inspectImage(req.body);
    if (!image.ok) return res.status(400).json({ error: image.error });
    if (device?.version === image.version) return res.status(409).json({ error: 'already_running', version: image.version });

    firmware.stage({ image: req.body, version: image.version, md5: image.md5, by: req.actor.name });
    emit({ type: 'firmware.staged', actor: req.actor.name, version: image.version, kb: Math.round(req.body.length / 1024) });
    return res.json({ ok: true, version: image.version, md5: image.md5, bytes: req.body.length, running: device?.version ?? null });
  });

  app.delete('/api/firmware', admin, (req, res) => {
    const version = firmware.cancel();
    if (version) emit({ type: 'firmware.cancelled', actor: req.actor.name, version });
    res.json({ ok: true });
  });

  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

  // eslint-disable-next-line no-unused-vars -- Express needs the 4-argument signature
  app.use((err, req, res, next) => {
    const status = err.status ?? err.statusCode ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status === 413 ? 'payload_too_large' : status < 500 ? 'bad_request' : 'internal_error' });
  });

  /** Periodic work: stale pulses, auto-close, schedules and connection alerts. Call every second. */
  function tick() {
    emit(gate.expirePending());
    gate.tickAutoClose().forEach(emit);

    const zoned = zonedNow();
    const due = dueSchedules(store.data.schedules, zoned);
    for (const schedule of due) {
      schedule.lastRun = zoned.minuteKey;
      const result = gate.request({ actor: 'Agenda', via: 'schedule', scheduleTime: schedule.time });
      if (result.ok) result.events.forEach(emit);
      else emit({ type: 'schedule.skipped', time: schedule.time, reason: result.error === 'offline' ? 'offline' : 'moving' });
    }
    if (due.length) store.save();

    if (gate.lastSeen > 0) {
      const lost = now() - gate.lastSeen > DEVICE_LOST_MS;
      if (connection === null) connection = lost ? 'offline' : 'online';
      else if (lost && connection === 'online') {
        connection = 'offline';
        emit({ type: 'device.offline', rssi: device?.rssi ?? null });
      } else if (!lost && connection === 'offline') {
        connection = 'online';
        emit({ type: 'device.online' });
      }
    }
  }

  return { app, tick, pruneRateLimiter: () => limiter.prune() };
}
