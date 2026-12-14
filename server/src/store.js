// Tiny JSON persistence for schedules, history and push subscriptions.
// Writes go to a temp file first and are renamed into place, so a crash in the
// middle of a write never leaves a truncated file behind.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const DEFAULTS = { schedules: [], history: [], subscriptions: [], nextId: 1 };
export const HISTORY_LIMIT = 200;

/** @param {string | null} file  null keeps everything in memory (tests) */
export function createStore(file) {
  let data = structuredClone(DEFAULTS);
  if (file) {
    try {
      data = { ...data, ...JSON.parse(readFileSync(file, 'utf8')) };
    } catch (err) {
      if (err.code !== 'ENOENT') console.warn(`[store] could not read ${file}, starting empty:`, err.message);
    }
  }

  let timer = null;
  const flush = () => {
    timer = null;
    if (!file) return;
    const tmp = `${file}.tmp`;
    writeFileSync(tmp, JSON.stringify(data));
    renameSync(tmp, file);
  };

  return {
    get data() {
      return data;
    },
    /** Debounced: many changes in the same tick become one write. */
    save() {
      if (file && !timer) timer = setTimeout(flush, 100);
    },
    flush,
  };
}
