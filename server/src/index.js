import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { createNotifier } from './push.js';
import { createStore } from './store.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(`Configuration error: ${err.message}`);
  process.exit(1);
}

const store = createStore(config.dataFile);
const notifier = await createNotifier({ vapid: config.vapid, store });
const { app, tick, pruneRateLimiter } = createApp({ config, store, notifier });

const timers = [setInterval(tick, 1000), setInterval(pruneRateLimiter, 10 * 60_000)];
const server = app.listen(config.port, () => {
  console.log(`gate server listening on :${config.port} (push ${notifier.enabled ? 'on' : 'off'})`);
});

function shutdown() {
  timers.forEach(clearInterval);
  server.close(() => {
    store.flush();
    process.exit(0);
  });
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
