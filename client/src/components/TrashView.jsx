import { useCallback, useEffect, useState } from 'react';
import { Trash2, RotateCcw, BookOpen, FileText, Loader2, Database } from 'lucide-react';
import * as api from '../lib/api';
import { useDialog } from './dialogContext';

const KEEP_DAYS = 30;

function daysLeft(iso) {
  const left = KEEP_DAYS - Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return Math.max(0, left);
}

/**
 * Notes and notebooks moved to the trash. Restore puts them back where they
 * were; "Delete forever" (or 30 days here) removes them for good.
 */
export default function TrashView({ onRestored }) {
  const { confirmAsync } = useDialog();
  const [state, setState] = useState({ loading: true, enabled: true, notebooks: [], notes: [], error: '' });
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      const { study } = await api.getFeatures();
      if (!study) { setState({ loading: false, enabled: false, notebooks: [], notes: [], error: '' }); return; }
      await api.purgeOldTrash(KEEP_DAYS);
      const t = await api.getTrash();
      setState({ loading: false, enabled: true, ...t, error: '' });
    } catch (err) {
      setState((s) => ({ ...s, loading: false, error: err.message || 'Couldn’t load the trash.' }));
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => { if (!cancelled) load(); });
    return () => { cancelled = true; };
  }, [load]);

  const act = async (key, fn) => {
    setBusy(key);
    try {
      await fn();
      await load();
      onRestored?.();
    } catch (err) {
      setState((s) => ({ ...s, error: err.message || 'That didn’t work.' }));
    } finally {
      setBusy(null);
    }
  };

  const total = state.notebooks.length + state.notes.length;

  const emptyTrash = async () => {
    if (!(await confirmAsync('Empty the trash?', `Deletes ${total} item${total === 1 ? '' : 's'} for good. This can't be undone.`))) return;
    act('empty', async () => {
      for (const nb of state.notebooks) await api.deleteNotebookForever(nb.id);
      for (const n of state.notes) await api.deleteNoteForever(n.id);
    });
  };

  const row = 'flex items-center gap-3 border-b border-divider px-1 py-3';
  const btn = 'flex items-center gap-1.5 px-2.5 py-1.5 text-[12px] font-medium disabled:opacity-40';

  return (
    <div className="min-h-0 flex-1 overflow-y-auto bg-paper">
      <div className="mx-auto w-full max-w-3xl px-6 py-10">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="display text-[2rem] text-ink" style={{ fontWeight: 600 }}>Trash</h1>
            <p className="mt-1 text-[14px] text-ink-soft">Deleted notes stay here for {KEEP_DAYS} days, then they’re removed for good.</p>
          </div>
          {state.enabled && total > 0 && (
            <button type="button" onClick={emptyTrash} disabled={!!busy} className={`${btn} border border-danger/40 text-danger hover:bg-danger-wash`}>
              <Trash2 size={13} aria-hidden="true" /> Empty trash
            </button>
          )}
        </div>

        {state.error && <p role="alert" className="mb-4 text-[13px] text-danger">{state.error}</p>}

        {state.loading ? (
          <p className="flex items-center gap-2 text-[13px] text-ink-muted"><Loader2 size={14} className="animate-spin" aria-hidden="true" /> Loading…</p>
        ) : !state.enabled ? (
          <div className="flex gap-3 border border-divider bg-surface p-5">
            <Database size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-muted" />
            <div className="text-[14px] text-ink-soft">
              <p className="font-medium text-ink">Trash needs one database update</p>
              <p className="mt-1">Run section 13 of <code className="mono text-[12px]">RUN_THIS_IN_SUPABASE.sql</code> in the Supabase SQL editor. Until then, nothing can be deleted, so nothing can be lost.</p>
            </div>
          </div>
        ) : total === 0 ? (
          <p className="py-10 text-center text-[14px] text-ink-muted">The trash is empty.</p>
        ) : (
          <ul aria-label="Deleted items" className="border-t border-divider">
            {state.notebooks.map((nb) => (
              <li key={`nb-${nb.id}`} className={row}>
                <BookOpen size={15} aria-hidden="true" className="shrink-0 text-ink-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] text-ink">{nb.title || 'Untitled notebook'}</p>
                  <p className="mono text-[11px] text-ink-muted">Notebook · {nb.noteCount} note{nb.noteCount === 1 ? '' : 's'} · {daysLeft(nb.deleted_at)} days left</p>
                </div>
                <button type="button" disabled={!!busy} onClick={() => act(`r-${nb.id}`, () => api.restoreNotebook(nb.id, nb.deleted_at))} className={`${btn} text-ink-soft hover:text-accent`}>
                  {busy === `r-${nb.id}` ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} aria-hidden="true" />} Restore
                </button>
                <button type="button" disabled={!!busy} aria-label={`Delete ${nb.title || 'notebook'} forever`}
                  onClick={async () => { if (await confirmAsync('Delete forever?', `“${nb.title || 'Untitled notebook'}” and its ${nb.noteCount} note${nb.noteCount === 1 ? '' : 's'} will be gone for good.`)) act(`d-${nb.id}`, () => api.deleteNotebookForever(nb.id)); }}
                  className={`${btn} text-ink-muted hover:text-danger`}>
                  Delete forever
                </button>
              </li>
            ))}
            {state.notes.map((n) => (
              <li key={`n-${n.id}`} className={row}>
                <FileText size={15} aria-hidden="true" className="shrink-0 text-ink-muted" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[14px] text-ink">{n.title || 'Untitled note'}</p>
                  <p className="mono text-[11px] text-ink-muted">From {n.notebooks?.title || 'a notebook'} · {daysLeft(n.deleted_at)} days left</p>
                </div>
                <button type="button" disabled={!!busy} onClick={() => act(`r-${n.id}`, () => api.restoreNote(n.id))} className={`${btn} text-ink-soft hover:text-accent`}>
                  {busy === `r-${n.id}` ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} aria-hidden="true" />} Restore
                </button>
                <button type="button" disabled={!!busy} aria-label={`Delete ${n.title || 'note'} forever`}
                  onClick={async () => { if (await confirmAsync('Delete forever?', `“${n.title || 'Untitled note'}” will be gone for good.`)) act(`d-${n.id}`, () => api.deleteNoteForever(n.id)); }}
                  className={`${btn} text-ink-muted hover:text-danger`}>
                  Delete forever
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
