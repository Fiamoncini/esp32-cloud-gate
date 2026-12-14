// Wall-clock helpers in the gate's time zone, independent of the host's zone.

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/**
 * @param {number} epochMs
 * @param {string} timeZone IANA zone, e.g. "America/Sao_Paulo"
 * @returns {{ weekday: number, hhmm: string, minuteKey: string, minuteOfDay: number }}
 */
export function zonedTime(epochMs, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(epochMs));
  const get = (type) => parts.find((p) => p.type === type).value;

  const hour = get('hour');
  const minute = get('minute');
  return {
    weekday: WEEKDAYS[get('weekday')],
    hhmm: `${hour}:${minute}`,
    minuteKey: `${get('year')}-${get('month')}-${get('day')} ${hour}:${minute}`,
    minuteOfDay: Number(hour) * 60 + Number(minute),
  };
}

/** "HH:MM" -> minutes since midnight */
export const toMinuteOfDay = (hhmm) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};
