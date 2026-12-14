// Reads and validates configuration from environment variables.
// Fails fast on startup instead of running with weak or missing secrets.

const MIN_TOKEN_LENGTH = 16;

/**
 * Parses "alice:token1,bob:token2" into [{ name, token }].
 * @param {string} raw
 * @returns {{ name: string, token: string }[]}
 */
export function parseUserTokens(raw) {
  if (!raw) return [];
  return raw.split(',').map((pair) => {
    const sep = pair.indexOf(':');
    if (sep <= 0) throw new Error(`USER_TOKENS: expected "name:token", got "${pair.trim().slice(0, 20)}"`);
    return { name: pair.slice(0, sep).trim(), token: pair.slice(sep + 1).trim() };
  });
}

function assertStrong(label, token) {
  if (!token || token.length < MIN_TOKEN_LENGTH) {
    throw new Error(`${label} must be at least ${MIN_TOKEN_LENGTH} characters (generate one with: openssl rand -hex 24)`);
  }
}

function intFrom(env, key, fallback) {
  const value = env[key];
  if (value === undefined || value === '') return fallback;
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 0) throw new Error(`${key} must be a non-negative integer`);
  return n;
}

/**
 * @param {NodeJS.ProcessEnv} env
 */
export function loadConfig(env = process.env) {
  const users = parseUserTokens(env.USER_TOKENS);
  if (users.length === 0) throw new Error('USER_TOKENS is required, e.g. "alice:<token>,bob:<token>"');
  for (const u of users) assertStrong(`USER_TOKENS (${u.name})`, u.token);

  assertStrong('DEVICE_TOKEN', env.DEVICE_TOKEN);
  const tokens = new Set([env.DEVICE_TOKEN, ...users.map((u) => u.token)]);
  if (tokens.size !== users.length + 1) throw new Error('Every token must be unique');

  const userNames = new Set(users.map((u) => u.name));
  const firmwareAdmins = (env.FIRMWARE_ADMINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  for (const admin of firmwareAdmins) {
    if (!userNames.has(admin)) throw new Error(`FIRMWARE_ADMINS: "${admin}" is not in USER_TOKENS`);
  }

  const vapid = env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY
    ? { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT }
    : null;
  if (vapid && !vapid.subject) throw new Error('VAPID_SUBJECT is required when push is enabled (mailto: or https: URL)');

  return {
    port: intFrom(env, 'PORT', 3000),
    deviceToken: env.DEVICE_TOKEN,
    users,
    firmwareAdmins,
    travelMs: intFrom(env, 'GATE_TRAVEL_MS', 7500),
    timeZone: env.GATE_TIME_ZONE || 'America/Sao_Paulo',
    dataFile: env.DATA_FILE || 'data.json',
    trustProxy: intFrom(env, 'TRUST_PROXY_HOPS', 0),
    appVersion: env.APP_VERSION || env.RENDER_GIT_COMMIT || String(Date.now()),
    vapid,
  };
}
