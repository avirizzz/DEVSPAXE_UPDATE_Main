import { useCallback, useSyncExternalStore } from 'react';

/** Every `blocks` row an open note references, keyed by id, with per-row subscriptions so an embed re-renders only for its own row. */
export function createBlockStore() {
  const rows = new Map();
  const listeners = new Map();
  const allListeners = new Set();
  let allSnapshot = [];

  const refreshAll = () => {
    allSnapshot = Array.from(rows.values());
    allListeners.forEach((l) => l());
  };

  const notify = (id) => {
    listeners.get(id)?.forEach((l) => l());
    refreshAll();
  };

  return {
    get: (id) => rows.get(id),
    has: (id) => rows.has(id),
    all: () => allSnapshot,
    set(row) {
      rows.set(row.id, row);
      notify(row.id);
    },
    patch(id, updates) {
      const current = rows.get(id);
      if (!current) return null;
      const next = { ...current, ...updates };
      rows.set(id, next);
      notify(id);
      return next;
    },
    remove(id) {
      rows.delete(id);
      notify(id);
    },
    replaceAll(list) {
      rows.clear();
      list.forEach((r) => rows.set(r.id, r));
      listeners.forEach((set) => set.forEach((l) => l()));
      refreshAll();
    },
    subscribe(id, listener) {
      if (!listeners.has(id)) listeners.set(id, new Set());
      listeners.get(id).add(listener);
      return () => listeners.get(id)?.delete(listener);
    },
    subscribeAll(listener) {
      allListeners.add(listener);
      return () => allListeners.delete(listener);
    },
  };
}

export function useBlock(store, id) {
  const subscribe = useCallback((cb) => store.subscribe(id, cb), [store, id]);
  const getSnapshot = useCallback(() => store.get(id), [store, id]);
  return useSyncExternalStore(subscribe, getSnapshot);
}

const EMPTY = [];
const noopSubscribe = () => () => {};
const emptySnapshot = () => EMPTY;

// Only CodeBlock needs every row (HTML↔CSS block linking), so this is
// opt-in — everything else would otherwise re-render on every keystroke
// anywhere in the note.
export function useAllBlocks(store, enabled) {
  const subscribe = useCallback((cb) => store.subscribeAll(cb), [store]);
  const getSnapshot = useCallback(() => store.all(), [store]);
  return useSyncExternalStore(enabled ? subscribe : noopSubscribe, enabled ? getSnapshot : emptySnapshot);
}
