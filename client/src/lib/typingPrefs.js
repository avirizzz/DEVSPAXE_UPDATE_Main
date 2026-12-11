import { useSyncExternalStore } from 'react';

/** Typing feedback preferences (sound, keyboard, volume 0.5-1.7, pos { right, bottom } px), per browser and shared live. */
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
