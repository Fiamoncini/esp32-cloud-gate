// Bearer-token authentication with per-role access and brute-force protection.
//
// Tokens travel in the Authorization header, never in the URL, so they do not
// end up in access logs, browser history or proxy caches.

import { createHash, timingSafeEqual } from 'node:crypto';

const digest = (value) => createHash('sha256').update(value).digest();

/**
 * @typedef {{ name: string, role: 'user' | 'device', admin?: boolean }} Actor
 */

/**
 * @param {{ deviceToken: string, users: { name: string, token: string }[], firmwareAdmins: string[] }} config
 */
export function createTokenRegistry({ deviceToken, users, firmwareAdmins }) {
  const entries = [
    { hash: digest(deviceToken), actor: { name: 'device', role: 'device' } },
    ...users.map((u) => ({
      hash: digest(u.token),
      actor: { name: u.name, role: 'user', admin: firmwareAdmins.includes(u.name) },
    })),
  ];

  return {
    /**
     * Compares against every entry in constant time per entry, so response
     * timing does not reveal how much of a token was right.
     * @param {string | undefined} token
     * @returns {Actor | null}
     */
    lookup(token) {
      if (!token) return null;
      const candidate = digest(token);
      let found = null;
      for (const entry of entries) {
        if (timingSafeEqual(candidate, entry.hash)) found = entry.actor;
      }
      return found;
    },
  };
}

/**
 * Blocks a client after too many failed attempts in a row.
 * @param {{ clock: { now(): number }, maxFailures?: number, blockMs?: number }} options
 */
export function createRateLimiter({ clock, maxFailures = 10, blockMs = 15 * 60_000 }) {
  /** @type {Map<string, { failures: number, blockedUntil: number }>} */
  const clients = new Map();

  return {
    isBlocked(key) {
      const c = clients.get(key);
      return Boolean(c && c.blockedUntil > clock.now());
    },
    fail(key) {
      const c = clients.get(key) ?? { failures: 0, blockedUntil: 0 };
      c.failures += 1;
      if (c.failures >= maxFailures) {
        c.blockedUntil = clock.now() + blockMs;
        c.failures = 0;
      }
      clients.set(key, c);
    },
    succeed(key) {
      clients.delete(key);
    },
    prune() {
      const now = clock.now();
      for (const [key, c] of clients) if (c.blockedUntil < now && c.failures === 0) clients.delete(key);
    },
  };
}

/** @param {import('express').Request} req */
export function bearerToken(req) {
  const header = req.get('authorization') || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? match[1] : undefined;
}

/**
 * Express middleware factory. `req.ip` honours the app's "trust proxy" setting,
 * so a client cannot dodge the limiter by forging X-Forwarded-For.
 */
export function createAuthMiddleware({ registry, limiter }) {
  return function requireRole(role, { admin = false } = {}) {
    return (req, res, next) => {
      const key = req.ip || 'unknown';
      if (limiter.isBlocked(key)) return res.status(429).json({ error: 'too_many_attempts' });

      const actor = registry.lookup(bearerToken(req));
      if (!actor) {
        limiter.fail(key);
        return res.status(401).json({ error: 'invalid_token' });
      }
      limiter.succeed(key);
      if (actor.role !== role || (admin && !actor.admin)) return res.status(403).json({ error: 'forbidden' });

      req.actor = actor;
      return next();
    };
  };
}
