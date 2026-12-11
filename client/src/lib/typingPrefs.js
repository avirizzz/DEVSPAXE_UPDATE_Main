import { useSyncExternalStore } from 'react';

/**
 * Typing feedback preferences, kept per browser and shared live between the
 * editor rail, Settings and the pop-up keyboard:
 *   sound    — mechanical keyboard sounds while typing anywhere in the app
 *   keyboard — the small pop-up keyboard that mirrors your key presses
 *   volume   — 0.5 quiet · 1 normal · 1.7 loud
 *   pos      — where the pop-up keyboard was dragged to ({ right, bottom } px)
 */
const KEY = 'devspaxe_typing_prefs';
const DEFAULTS = { sound: true, keyboard: false, volume: 1, pos: null };
const listeners = new Set();

let prefs = (() => {
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { return { ...DEFAULTS }; }
})();

export const getTypingPrefs = () => prefs;

export function setTypingPrefs(patch) {
  prefs = { ...prefs, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}

const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

export function useTypingPrefs() {
  return useSyncExternalStore(subscribe, getTypingPrefs, getTypingPrefs);
}
