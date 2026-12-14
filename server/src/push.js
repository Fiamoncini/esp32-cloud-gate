// Web Push notifications. Every phone chooses which kinds it wants.

export const DEFAULT_PREFERENCES = Object.freeze({ others: true, mine: false, connection: true, schedule: false });

/** Keeps only known boolean keys. */
export function sanitizePreferences(input) {
  const prefs = {};
  for (const key of Object.keys(DEFAULT_PREFERENCES)) {
    prefs[key] = typeof input?.[key] === 'boolean' ? input[key] : DEFAULT_PREFERENCES[key];
  }
  return prefs;
}

/** @param {{ name: string, prefs: object }} subscriber */
export function wants(subscriber, { kind, author }) {
  const prefs = { ...DEFAULT_PREFERENCES, ...subscriber.prefs };
  if (kind === 'connection') return prefs.connection;
  if (kind === 'schedule') return prefs.schedule;
  return subscriber.name === author ? prefs.mine : prefs.others;
}

/**
 * @param {{ vapid: null | { publicKey: string, privateKey: string, subject: string }, store: ReturnType<import('./store.js').createStore> }} options
 */
export async function createNotifier({ vapid, store }) {
  if (!vapid) return { enabled: false, publicKey: null, send() {} };

  const { default: webpush } = await import('web-push');
  webpush.setVapidDetails(vapid.subject, vapid.publicKey, vapid.privateKey);

  return {
    enabled: true,
    publicKey: vapid.publicKey,
    send(notification) {
      for (const sub of [...store.data.subscriptions]) {
        if (!wants(sub, notification)) continue;
        const payload = JSON.stringify({ title: 'Portão', body: notification.body });
        webpush.sendNotification(sub.subscription, payload, { TTL: 600 }).catch((err) => {
          if (err.statusCode === 404 || err.statusCode === 410) { // phone unsubscribed
            store.data.subscriptions = store.data.subscriptions.filter((s) => s !== sub);
            store.save();
          }
        });
      }
    },
  };
}
