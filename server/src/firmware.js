// Over-the-air updates, server side.
//
// Flow: an admin uploads the app .bin -> the next idle poll answers "U" -> the
// board downloads it, flashes the inactive OTA slot and reboots into it. The new
// image only becomes permanent after it talks to this server; if it cannot, the
// bootloader rolls back on its own. Here we only track attempts and outcomes.

import { createHash } from 'node:crypto';

export const VERSION_MARKER = 'GATE_FW=';
const ESP_IMAGE_MAGIC = 0xe9;
const MIN_IMAGE_BYTES = 100_000;
export const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

/**
 * Validates an ESP32 application image and extracts the version string the
 * firmware embeds as `GATE_FW=<version>;`.
 * @param {Buffer} image
 */
export function inspectImage(image) {
  if (!Buffer.isBuffer(image) || image.length < MIN_IMAGE_BYTES || image[0] !== ESP_IMAGE_MAGIC) {
    return { ok: false, error: 'not_an_esp32_app_image' };
  }
  const start = image.indexOf(VERSION_MARKER);
  const end = start >= 0 ? image.indexOf(';', start) : -1;
  if (start < 0 || end < 0 || end - start > 40) return { ok: false, error: 'missing_version_marker' };
  return {
    ok: true,
    version: image.subarray(start + VERSION_MARKER.length, end).toString('latin1'),
    md5: createHash('md5').update(image).digest('hex'), // what the ESP32 HTTPUpdate client verifies
  };
}

export class FirmwareManager {
  /** @type {null | { image: Buffer, version: string, md5: string, by: string, attempts: number, lastAttemptAt: number, status: 'pending' | 'installed' | 'gave_up' }} */
  release = null;

  constructor({ clock, maxAttempts = 3, retryDelayMs = 3 * 60_000 }) {
    this.clock = clock;
    this.maxAttempts = maxAttempts;
    this.retryDelayMs = retryDelayMs;
  }

  stage({ image, version, md5, by }) {
    this.release = { image, version, md5, by, attempts: 0, lastAttemptAt: 0, status: 'pending' };
  }

  cancel() {
    const was = this.release?.status === 'pending' ? this.release.version : null;
    this.release = null;
    return was;
  }

  /** Whether to offer the update on this poll. The caller checks the gate is idle. */
  shouldOffer(deviceVersion) {
    const r = this.release;
    return Boolean(
      r && r.status === 'pending' && deviceVersion && deviceVersion !== r.version &&
      r.attempts < this.maxAttempts && this.clock.now() - r.lastAttemptAt > this.retryDelayMs,
    );
  }

  markOffered() {
    this.release.attempts += 1;
    this.release.lastAttemptAt = this.clock.now();
    return { version: this.release.version, attempt: this.release.attempts };
  }

  /**
   * Turns telemetry into update outcome events.
   * @returns {{ type: string, [k: string]: unknown }[]}
   */
  observe(previous, sample, rebooted) {
    const r = this.release;
    if (!r || r.status !== 'pending' || r.attempts === 0) return [];
    const events = [];
    const attempt = r.attempts;

    if (sample.version === r.version) {
      r.status = 'installed';
      events.push({ type: 'firmware.installed', version: r.version });
      return events;
    }
    const recent = this.clock.now() - r.lastAttemptAt < 15 * 60_000;
    if (rebooted && recent && sample.reset === 'update') {
      events.push({ type: 'firmware.rolled_back', version: sample.version, attempt });
    } else if (rebooted && recent) {
      events.push({ type: 'firmware.not_applied', version: sample.version, attempt });
    } else if (sample.otaError && previous?.otaError !== sample.otaError) {
      events.push({ type: 'firmware.failed', code: sample.otaError, attempt });
    }
    if (attempt >= this.maxAttempts && this.clock.now() - r.lastAttemptAt > this.retryDelayMs) {
      r.status = 'gave_up';
      events.push({ type: 'firmware.gave_up', version: r.version, attempts: attempt });
    }
    return events;
  }

  status() {
    const r = this.release;
    return r && { version: r.version, status: r.status, attempts: r.attempts };
  }
}
