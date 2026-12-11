import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { EASE, POP, POP_EXIT } from './motionPresets';

// the wash behind the active result: one element that slides from row to row
const ActiveWash = () => (
  <motion.span layoutId="cmdk-active" transition={{ type: 'tween', duration: 0.14, ease: EASE }} aria-hidden="true" className="absolute inset-0 -z-10 bg-accent-wash" />
);
import { FileText, TextSearch, Plus, Home, Network, Settings, BookPlus, FolderPlus, Trash2, Keyboard, Vault, Command, Volume2, Highlighter, SquareTerminal, GraduationCap } from 'lucide-react';
import { toggleTerminal } from '../lib/terminal/bus';
import { openTutor } from '../lib/tutor/bus';
import { getNotePrefs, setNotePrefs } from '../lib/notePrefs';
import { getTypingPrefs, setTypingPrefs } from '../lib/typingPrefs';
import { getSearchIndex, searchSnippet } from '../lib/api';

/**
 * Jump anywhere, from anywhere — the thing a hierarchical axis bar can't
 * give you. Deep inside a note, Cmd/Ctrl+K and start typing a title; no
 * backing out through Subject → Notebook first.
 *
 * A real modal (unlike the Browse panel): traps focus, closes on Escape or
 * backdrop click, restores focus to whatever opened it.
 */

function score(title, query) {
  const t = title.toLowerCase();
  const q = query.toLowerCase();
  const idx = t.indexOf(q);
  if (idx === -1) return -1;
  return idx === 0 ? 100 - t.length : 50 - idx;
}

export default function CommandPalette({
  open,
  onClose,
  allNotes = [],
  notebooks = [],
  subjects = [],
  onSelectNote,
  onNavigate,
  onGoHome,
  onCreateNote,
  onCreateNotebook,
  onCreateSubject,
  onShowShortcuts,
  triggerRef,
}) {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [index, setIndex] = useState(null); // note text, for searching inside notes
  const [wasOpen, setWasOpen] = useState(open);
  const inputRef = useRef(null);
  const listRef = useRef(null);

  // Fresh, empty search every time it opens (state reset during render,
  // not in an effect — no flash of the old query).
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setQuery(''); setActiveIdx(0); }
  }

  // Re-read note text each time it opens, so edits made since show up.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getSearchIndex()
      .then((rows) => { if (!cancelled) setIndex(rows); })
      .catch((err) => console.error('Search index failed to load:', err));
    return () => { cancelled = true; };
  }, [open]);

  const notebookTitle = (id) => notebooks.find((nb) => nb.id === id)?.title;
  const subjectTitle = (notebookId) => {
    const nb = notebooks.find((n) => n.id === notebookId);
    return nb?.subject_id ? subjects.find((s) => s.id === nb.subject_id)?.title : null;
  };

  const actions = useMemo(() => [
    { id: 'act-new-note', label: 'New note', icon: Plus, run: onCreateNote },
    { id: 'act-new-notebook', label: 'New notebook', icon: BookPlus, run: onCreateNotebook },
    { id: 'act-new-subject', label: 'New subject', icon: FolderPlus, run: onCreateSubject },
    { id: 'act-home', label: 'Go to Home', icon: Home, run: onGoHome },
    { id: 'act-graph', label: 'Go to Graph', icon: Network, run: () => onNavigate('graph') },
    { id: 'act-settings', label: 'Go to Settings', icon: Settings, run: () => onNavigate('settings') },
    { id: 'act-vault', label: 'Open the receipt vault', icon: Vault, run: () => onNavigate('vault') },
    { id: 'act-trash', label: 'Go to Trash', icon: Trash2, run: () => onNavigate('trash') },
    { id: 'act-shortcuts', label: 'Keyboard shortcuts', icon: Command, run: () => onShowShortcuts?.() },
    { id: 'act-tutor', label: 'Ask Spaxe AI', icon: GraduationCap, run: () => openTutor() },
    { id: 'act-terminal', label: 'Terminal: open / hide (Ctrl+`)', icon: SquareTerminal, run: () => toggleTerminal() },
    { id: 'act-popup-keyboard', label: 'Pop-up keyboard: show / hide', icon: Keyboard, run: () => setTypingPrefs({ keyboard: !getTypingPrefs().keyboard }) },
    { id: 'act-code-words', label: 'Highlight code words: on / off', icon: Highlighter, run: () => setNotePrefs({ codeWords: !getNotePrefs().codeWords }) },
    { id: 'act-typing-sounds', label: 'Typing sounds: on / off', icon: Volume2, run: () => setTypingPrefs({ sound: !getTypingPrefs().sound }) },
  ], [onCreateNote, onCreateNotebook, onCreateSubject, onGoHome, onNavigate, onShowShortcuts]);

  const results = useMemo(() => {
    const q = query.trim();
    if (!q) {
      return {
        notes: allNotes.slice(0, 8).map((n) => ({ ...n, _kind: 'note' })),
        text: [],
        actions: [],
      };
    }
    const noteHits = allNotes
      .map((n) => ({ ...n, _kind: 'note', _score: score(n.title || 'Untitled note', q) }))
      .filter((n) => n._score > -1)
      .sort((a, b) => b._score - a._score)
      .slice(0, 8);
    // Notes whose words (not title) match — with the matching line shown.
    const byTitle = new Set(noteHits.map((n) => n.id));
    const known = new Set(allNotes.map((n) => n.id));
    const textHits = q.length < 2 ? [] : (index || [])
      .filter((n) => !byTitle.has(n.id) && known.has(n.id))
      .map((n) => ({ ...allNotes.find((a) => a.id === n.id), _kind: 'text', _snippet: searchSnippet(n.text, q) }))
      .filter((n) => n._snippet)
      .slice(0, 8);
    const actionHits = actions
      .map((a) => ({ ...a, _kind: 'action', _score: score(a.label, q) }))
      .filter((a) => a._score > -1 && a.id !== 'act-tutor');
    actionHits.push({ id: 'act-tutor', label: `Ask Spaxe AI: “${q}”`, icon: GraduationCap, run: () => openTutor({ prompt: q }), _kind: 'action', _score: 0 });
    return { notes: noteHits, text: textHits, actions: actionHits };
  }, [query, allNotes, actions, index]);

  const flat = [...results.notes, ...results.text, ...results.actions];

  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => inputRef.current?.focus(), 0);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [activeIdx, open]);

  useEffect(() => {
    if (open) return;
    // Modal just closed — give focus back to whatever opened it.
    triggerRef?.current?.focus();
  }, [open, triggerRef]);


  const commit = (item) => {
    if (!item) return;
    if (item._kind === 'note' || item._kind === 'text') onSelectNote(item.id, item.notebook_id);
    else item.run?.();
    onClose();
  };

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, Math.max(flat.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      commit(flat[activeIdx]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Tab') {
      // Single-field modal: keep focus from ever leaving the input.
      e.preventDefault();
    }
  };

  return (
    <AnimatePresence>
    {open && (
    <motion.div
      key="cmdk"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1, transition: POP }}
      exit={{ opacity: 0, transition: POP_EXIT }}
      className="fixed inset-0 z-[100] flex items-start justify-center bg-ink/40 px-4 pt-[14vh]"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <motion.div
        initial={{ opacity: 0, y: -8, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.2, ease: EASE } }}
        exit={{ opacity: 0, scale: 0.985, transition: POP_EXIT }}
        role="dialog"
        aria-modal="true"
        aria-label="Jump to"
        className="flex max-h-[60vh] w-full max-w-xl flex-col border border-divider-strong bg-paper shadow-none"
      >
        <div className="flex shrink-0 items-center gap-2 border-b border-divider px-4 py-3">
          <span className="label">Jump</span>
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActiveIdx(0); }}
            onKeyDown={handleKeyDown}
            placeholder="A note, words inside one, an action…"
            aria-label="Jump to a note or action"
            aria-autocomplete="list"
            aria-activedescendant={flat[activeIdx] ? `cmdk-${flat[activeIdx]._kind}-${flat[activeIdx].id}` : undefined}
            className="mono flex-1 bg-transparent text-[15px] text-ink placeholder:text-ink-muted outline-none"
          />
          <kbd className="label !text-[10px] border border-divider px-1.5 py-0.5">ESC</kbd>
        </div>

        <motion.div layoutScroll ref={listRef} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto py-1">
          {flat.length === 0 && (
            <p className="px-4 py-6 text-center text-[13px] text-ink-muted">Nothing matches “{query}”.</p>
          )}

          {results.notes.length > 0 && (
            <div>
              {!query && <p className="label px-4 pb-1 pt-2">Recent</p>}
              {results.notes.map((n) => {
                const idx = flat.indexOf(n);
                return (
                  <button
                    key={n.id}
                    id={`cmdk-note-${n.id}`}
                    role="option"
                    aria-selected={idx === activeIdx}
                    data-active={idx === activeIdx}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => commit(n)}
                    className="relative isolate flex w-full items-center gap-3 px-4 py-2.5 text-left"
                  >
                    {idx === activeIdx && <ActiveWash />}
                    <FileText size={14} aria-hidden="true" className="shrink-0 text-ink-muted" />
                    <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{n.title || 'Untitled note'}</span>
                    <span className="label !text-[10px] shrink-0">
                      {subjectTitle(n.notebook_id) ? `${subjectTitle(n.notebook_id)} / ` : ''}
                      {notebookTitle(n.notebook_id) || ''}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {results.text.length > 0 && (
            <div>
              <p className="label px-4 pb-1 pt-3">In note text</p>
              {results.text.map((n) => {
                const idx = flat.indexOf(n);
                return (
                  <button
                    key={`text-${n.id}`}
                    id={`cmdk-text-${n.id}`}
                    role="option"
                    aria-selected={idx === activeIdx}
                    data-active={idx === activeIdx}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => commit(n)}
                    className="relative isolate flex w-full items-start gap-3 px-4 py-2.5 text-left"
                  >
                    {idx === activeIdx && <ActiveWash />}
                    <TextSearch size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-muted" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[14px] text-ink">{n.title || 'Untitled note'}</span>
                      <span className="block truncate text-[12px] text-ink-muted">
                        {n._snippet.before}<mark className="bg-accent-wash text-ink">{n._snippet.match}</mark>{n._snippet.after}
                      </span>
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {results.actions.length > 0 && (
            <div>
              <p className="label px-4 pb-1 pt-3">Actions</p>
              {results.actions.map((a) => {
                const idx = flat.indexOf(a);
                const Icon = a.icon;
                return (
                  <button
                    key={a.id}
                    id={`cmdk-action-${a.id}`}
                    role="option"
                    aria-selected={idx === activeIdx}
                    data-active={idx === activeIdx}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onClick={() => commit(a)}
                    className="relative isolate flex w-full items-center gap-3 px-4 py-2.5 text-left"
                  >
                    {idx === activeIdx && <ActiveWash />}
                    <Icon size={14} aria-hidden="true" className="shrink-0 text-ink-muted" />
                    <span className="text-[14px] text-ink">{a.label}</span>
                  </button>
                );
              })}
            </div>
          )}
        </motion.div>
      </motion.div>
    </motion.div>
    )}
    </AnimatePresence>
  );
}
