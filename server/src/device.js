// What the board reports on every poll: firmware version, Wi-Fi signal,
// uptime and why it last rebooted. Used for diagnostics in the app.

export const RESET_REASONS = [
  'power', 'brownout', 'watchdog', 'panic', 'server_silence', 'update', 'button', 'software', 'other',
];

const intOr = (value, fallback) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? n : fallback;
};

/**
 * Parses untrusted query parameters into a telemetry sample.
 * @param {Record<string, unknown>} query
 * @param {number} now
 */
export function parseTelemetry(query, now) {
  const version = typeof query.fw === 'string' ? query.fw.slice(0, 32) : null;
  if (!version) return null;
  const reset = typeof query.reset === 'string' && RESET_REASONS.includes(query.reset) ? query.reset : 'other';
  return {
    version,
    rssi: intOr(query.rssi, null),
    uptimeS: Math.max(0, intOr(query.uptime, 0)),
    reset,
    wifiDrops: Math.max(0, intOr(query.wifi_drops, 0)),
    otaError: intOr(query.ota_error, 0),
    at: now,
  };
}

/**
 * A reboot shows up as uptime going backwards. On the very first sample after
 * the server starts, only a fresh uptime (< 3 min) counts as a reboot.
 */
export function detectReboot(previous, current) {
  return previous ? current.uptimeS < previous.uptimeS : current.uptimeS < 180;
}

export function signalQuality(rssi) {
  if (rssi == null) return null;
  if (rssi >= -60) return 'excellent';
  if (rssi >= -70) return 'good';
  if (rssi >= -80) return 'weak';
  return 'very_weak';
}

/** Per-minute RSSI aggregates for the last 24 hours, kept in memory only. */
export class SignalHistory {
  #buckets = [];

  add(rssi, now) {
    if (rssi == null) return;
    const minute = Math.floor(now / 60_000);
    let bucket = this.#buckets.at(-1);
    if (!bucket || bucket.minute !== minute) {
      bucket = { minute, worst: rssi, sum: 0, count: 0 };
      this.#buckets.push(bucket);
    }
    bucket.worst = Math.min(bucket.worst, rssi);
    bucket.sum += rssi;
    bucket.count += 1;
    while (this.#buckets.length && this.#buckets[0].minute < minute - 1440) this.#buckets.shift();
  }

  summary() {
    if (!this.#buckets.length) return null;
    let worst = 0;
    let sum = 0;
    let count = 0;
    for (const b of this.#buckets) {
      worst = Math.min(worst, b.worst);
      sum += b.sum;
      count += b.count;
    }
    return { worst, average: Math.round(sum / count), minutes: this.#buckets.length };
  }
}
