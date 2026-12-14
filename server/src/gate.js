// Gate state machine.
//
// There is no sensor on the gate, so nobody knows if it is open or closed. The
// app only sends pulses, exactly like pressing the button on the gate's control
// board: one pulse opens a closed gate and closes an open one.
//
//   ready --request()--> sending --device polls--> moving --travel time--> ready
//
// "Auto-close" is a pulse now plus a second pulse N minutes later.

export class GateController {
  /** @type {null | { actor: string, via: string, closeAfterMin?: number, scheduleTime?: string, requestedAt: number }} */
  pending = null;
  /** @type {null | { owner: string, at: number }} */
  autoClose = null;
  deliveredAt = Number.NEGATIVE_INFINITY;
  lastSeen = 0;

  constructor({ clock, travelMs, pendingTtlMs = 15_000, onlineWindowMs = 20_000 }) {
    this.clock = clock;
    this.travelMs = travelMs;
    this.pendingTtlMs = pendingTtlMs; // a pulse the board did not fetch in time must not fire hours later
    this.onlineWindowMs = onlineWindowMs; // ~8 missed polls before showing "offline"
  }

  deviceSeen() {
    this.lastSeen = this.clock.now();
  }

  isOnline() {
    return this.lastSeen > 0 && this.clock.now() - this.lastSeen < this.onlineWindowMs;
  }

  /** @returns {'sending' | 'moving' | 'ready'} */
  phase() {
    if (this.pending) return 'sending';
    return this.remainingTravelMs() > 0 ? 'moving' : 'ready';
  }

  remainingTravelMs() {
    return Math.max(0, this.travelMs - (this.clock.now() - this.deliveredAt));
  }

  /**
   * Queues a pulse for the next device poll.
   * Any manual pulse cancels a pending auto-close, otherwise its second pulse
   * would flip the gate again.
   * @returns {{ ok: true, events: object[] } | { ok: false, error: 'offline' | 'busy' }}
   */
  request({ actor, via, closeAfterMin, scheduleTime }) {
    if (!this.isOnline()) return { ok: false, error: 'offline' };
    if (this.phase() !== 'ready') return { ok: false, error: 'busy' };

    const events = [];
    if (this.autoClose && via !== 'auto_close') {
      events.push({ type: 'auto_close.cancelled', actor, owner: this.autoClose.owner });
      this.autoClose = null;
    }
    this.pending = { actor, via, closeAfterMin, scheduleTime, requestedAt: this.clock.now() };
    if (closeAfterMin) this.autoClose = { owner: actor, at: this.clock.now() + closeAfterMin * 60_000 };
    return { ok: true, events };
  }

  /** Called when the device polls. Returns the pulse to fire, if any. */
  takePending() {
    const pulse = this.pending;
    if (!pulse) return null;
    this.pending = null;
    this.deliveredAt = this.clock.now();
    return pulse;
  }

  /** @returns {object | null} an event when a stale pulse was dropped */
  expirePending() {
    if (!this.pending || this.clock.now() - this.pending.requestedAt <= this.pendingTtlMs) return null;
    const { actor } = this.pending;
    this.pending = null;
    return { type: 'pulse.expired', actor };
  }

  cancelAutoClose(actor) {
    if (!this.autoClose) return null;
    const { owner } = this.autoClose;
    this.autoClose = null;
    return { type: 'auto_close.cancelled', actor, owner };
  }

  /** Fires the second pulse of an auto-close when it is due. Call every second. */
  tickAutoClose() {
    if (!this.autoClose || this.clock.now() < this.autoClose.at) return [];
    const { owner } = this.autoClose;
    if (!this.isOnline()) {
      this.autoClose = null;
      return [{ type: 'auto_close.skipped_offline', owner }];
    }
    if (this.phase() !== 'ready') return []; // wait for the current movement to finish
    this.autoClose = null;
    return this.request({ actor: owner, via: 'auto_close' }).events;
  }

  autoCloseStatus() {
    return this.autoClose && {
      owner: this.autoClose.owner,
      remainingMs: Math.max(0, this.autoClose.at - this.clock.now()),
    };
  }
}
