import { useSyncExternalStore } from 'react';
import { studentCode } from '../codeLanguage';

// How the rest of the app reaches the terminal: open or close the docked
// panel, send it work ("run this block"), and let it see the note that's
// open (to list and run its blocks, and to save edits back into them).

const KEY = 'devspaxe_terminal';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };

let state = { open: false, height: 320, maximized: false, ...read(), requests: [] };
const listeners = new Set();
const emit = () => {
  try { localStorage.setItem(KEY, JSON.stringify({ open: state.open, height: state.height })); } catch { /* storage blocked */ }
  listeners.forEach((l) => l());
};
const subscribe = (l) => { listeners.add(l); return () => listeners.delete(l); };

export const getTerminalState = () => state;
export function useTerminalState() { return useSyncExternalStore(subscribe, getTerminalState); }

export function setTerminal(patch) { state = { ...state, ...patch }; emit(); }
export const toggleTerminal = () => setTerminal({ open: !state.open });

/**
 * Open the terminal and do something there.
 * { files: { "/home/student/notes/x/main.py": "…" }, cwd, command, links: { absPath: { noteId, blockId, field } }, newTab }
 */
export function sendToTerminal(request) {
  state = { ...state, open: true, requests: [...state.requests, { id: Math.random().toString(36).slice(2), ...request }] };
  emit();
}
export function takeRequests() {
  const r = state.requests;
  if (!r.length) return r;
  state = { ...state, requests: [] };
  emit();
  return r;
}

// ── the note that's open ──
let note = null; // { noteId, title(), blocks(), updateBlock(id, patch) }
export function registerNote(ctx) { note = ctx; return () => { if (note === ctx) note = null; }; }
export const currentNote = () => note;

// files that stand for a note's block: saving one in the terminal's editor updates the block
const links = new Map(); // absPath → { noteId, blockId, field }
export function linkFile(path, link) { links.set(path, link); }
export const fileLink = (path) => links.get(path) || null;
export function saveLinkedFile(path, text) {
  const link = links.get(path);
  if (!link || !note || note.noteId !== link.noteId) return false;
  const block = note.blocks().find((b) => b.id === link.blockId);
  if (!block) return false;
  // A challenge block's file was written with its harness around the code: only the student's part goes back.
  if (link.field === 'text') note.updateBlock(block.id, { content: { ...block.content, text: studentCode(block.content, block.language, text) } });
  else if (link.field.startsWith('files.')) note.updateBlock(block.id, { content: { ...block.content, files: { ...(block.content?.files || {}), [link.field.slice(6)]: text } } });
  else note.updateBlock(block.id, { content: { ...block.content, [link.field]: text } });
  return true;
}
