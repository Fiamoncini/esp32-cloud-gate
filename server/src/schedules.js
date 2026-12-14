// Recurring schedules: "give a pulse at 22:00 on weekdays".

import { toMinuteOfDay } from './time.js';

export const MAX_SCHEDULES = 20;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * @param {unknown} body
 * @returns {{ ok: true, value: { time: string, days: number[] } } | { ok: false, error: string }}
 */
export function parseSchedule(body) {
  const { time, days } = /** @type {any} */ (body ?? {});
  if (typeof time !== 'string' || !TIME_RE.test(time)) return { ok: false, error: 'invalid_time' };
  if (!Array.isArray(days) || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) {
    return { ok: false, error: 'invalid_days' };
  }
  return { ok: true, value: { time, days: [...new Set(days)].sort() } };
}

const runsOn = (schedule, weekday) => schedule.days.length === 0 || schedule.days.includes(weekday);

/**
 * Schedules that should fire in the current minute and have not fired yet.
 * @param {{ time: string, days: number[], enabled: boolean, lastRun?: string }[]} schedules
 * @param {{ weekday: number, hhmm: string, minuteKey: string }} now
 */
export function dueSchedules(schedules, now) {
  return schedules.filter((s) => s.enabled && s.time === now.hhmm && runsOn(s, now.weekday) && s.lastRun !== now.minuteKey);
}

/**
 * True when an enabled schedule fires within the next `windowMin` minutes.
 * Used to avoid starting a firmware update right before the gate must move.
 */
export function scheduleWithin(schedules, now, windowMin) {
  return schedules.some((s) => {
    if (!s.enabled || !runsOn(s, now.weekday)) return false;
    const delta = (toMinuteOfDay(s.time) - now.minuteOfDay + 1440) % 1440;
    return delta <= windowMin;
  });
}
