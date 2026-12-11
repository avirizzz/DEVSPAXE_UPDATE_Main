import { useSyncExternalStore } from 'react';

/**
 * Note display preferences, kept per browser and shared live between the
 * editor rail, Settings and the command palette:
 *   codeWords       — colour the code inside ordinary sentences (`if`, `this.next`, `arr[i]`)
 *   codeWordsMode   — 'all': every lowercase keyword · 'smart': only where the sentence reads as code
 *   codeWordsAlways — your own words/phrases, always highlighted as code
 *   codeWordsNever  — words never highlighted, even when they'd normally count
 */
const KEY = 'devspaxe_note_prefs';
const DEFAULTS = { codeWords: true, codeWordsMode: 'all', codeWordsAlways: [], codeWordsNever: [] };
const listeners = new Set();

let prefs = (() => {
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { return { ...DEFAULTS }; }
})();

export const getNotePrefs = () => prefs;

export function setNotePrefs(patch) {
  prefs = { ...prefs, ...patch };
  try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* private mode */ }
  listeners.forEach((l) => l());
}

export const subscribeNotePrefs = (l) => { listeners.add(l); return () => listeners.delete(l); };

export function useNotePrefs() {
  return useSyncExternalStore(subscribeNotePrefs, getNotePrefs, getNotePrefs);
}

const without = (list, word) => list.filter((w) => w.toLowerCase() !== word.toLowerCase());

/** Always highlight `word` as code (and stop ignoring it). */
export function alwaysHighlight(word) {
  const w = word.trim();
  if (!w) return;
  setNotePrefs({ codeWordsAlways: [...without(prefs.codeWordsAlways, w), w], codeWordsNever: without(prefs.codeWordsNever, w), codeWords: true });
}

/** Never highlight `word` (and drop it from your own words). */
export function neverHighlight(word) {
  const w = word.trim();
  if (!w) return;
  setNotePrefs({ codeWordsNever: [...without(prefs.codeWordsNever, w), w], codeWordsAlways: without(prefs.codeWordsAlways, w) });
}

/** Back to the default treatment for `word`. */
export function resetHighlight(word) {
  setNotePrefs({ codeWordsAlways: without(prefs.codeWordsAlways, word), codeWordsNever: without(prefs.codeWordsNever, word) });
}
