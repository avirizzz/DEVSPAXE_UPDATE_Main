import { useState, useEffect, useCallback, useRef } from 'react';
import { Loader2, Share2, Check, Globe, UserPlus, X, Download, ListTree, Pin, PinOff, MoreHorizontal, Trash2, Network, CalendarCheck, CalendarPlus, CalendarX, ChevronRight, Keyboard, GraduationCap } from 'lucide-react';
import { useContextMenu } from './contextMenuUtils';
import { supabase } from '../lib/supabase';
import * as api from '../lib/api';
import { exportMarkdown, exportJSON, exportPDF } from '../lib/exportNote';
import TiptapNoteBody from './editor/TiptapNoteBody';
import { useTutorState, toggleTutor } from '../lib/tutor/bus';

const loadTutor = () => import('./tutor/TutorRoot');

/**
 * Note chrome — title, sharing, export, save status — around the
 * continuous-document body (TiptapNoteBody), which owns all content
 * loading, saving and live collaboration. The old flat block-list editor
 * this file used to render is gone.
 */
const OUTLINE_KEY = 'note_outline_open';
const readOutlinePref = () => { try { return localStorage.getItem(OUTLINE_KEY) !== 'false'; } catch { return true; } };

function relativeDay(iso) {
  const days = Math.round((new Date(iso).getTime() - Date.now()) / 86400000);
  if (days <= 0) return 'today';
  if (days === 1) return 'tomorrow';
  return `in ${days} days`;
}

/**
 * `crumbs`: { subject: {id, title} | null, notebook: {id, title} | null } for the breadcrumb.
 * `info`: this note's row from the all-notes list (pinned, review_at, review_step).
 * `actions`: shell callbacks — goHome, openSubject, openNotebook, togglePin, trash,
 *   openLocalGraph, addToReview, markReviewed, removeFromReview, showShortcuts.
 * `features`: { study } — whether trash/pins/review exist in the database yet.
 */
export default function NoteEditor({ noteId, noteTitle, notebookTitle, isPublic, onTitleChange, onPrivacyChange, allNotes = [], onNavigateToNote, crumbs = {}, info = null, actions = {}, features = {} }) {
  const { open: tutorOpen } = useTutorState();
  const [outline, setOutline] = useState([]);
  const [activeHeading, setActiveHeading] = useState(0);
  const [outlineOpen, setOutlineOpen] = useState(readOutlinePref);
  const moreMenu = useContextMenu();
  const outlineMenu = useContextMenu();
  const [title, setTitle] = useState(noteTitle || 'Untitled Note');
  const [titleStatus, setTitleStatus] = useState('saved');
  const [bodyStatus, setBodyStatus] = useState('saved');
  const [showShareModal, setShowShareModal] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [copied, setCopied] = useState(false);

  const [noteMeta, setNoteMeta] = useState(null);
  const [localIsPublic, setLocalIsPublic] = useState(!!isPublic);

  // 'owner' | 'editor' | 'viewer' | null (still resolving). Read-only until
  // resolved so a viewer never gets a flash of editability.
  const [role, setRole] = useState(null);
  const readOnly = role !== 'owner' && role !== 'editor';
  const canManageSharing = role === 'owner';

  const [collaborators, setCollaborators] = useState([]);
  const [collabEmail, setCollabEmail] = useState('');
  const [collabRole, setCollabRole] = useState('editor');
  const [collabError, setCollabError] = useState('');

  const titleTimerRef = useRef(null);
  const pendingTitleRef = useRef(null);
  const bodyApiRef = useRef(null);

  // Note metadata + the caller's role, by noteId alone (works for notes
  // opened from "Shared with me" whose notebook isn't in this user's list).
  useEffect(() => {
    if (!noteId) return;
    let cancelled = false;

    (async () => {
      let meta = null;
      try {
        meta = await api.getNoteMeta(noteId);
        if (cancelled) return;
        setNoteMeta(meta);
        setTitle(meta.title ?? 'Untitled Note');
        setLocalIsPublic(!!meta.is_public);
      } catch (err) {
        console.error('Failed to load note metadata:', err);
      }

      try {
        const { data: { user } } = await supabase.auth.getUser();
        if (cancelled) return;
        if (user && meta && meta.user_id === user.id) {
          setRole('owner');
          return;
        }
        const collabs = await api.getCollaborators(noteId);
        if (cancelled) return;
        const mine = collabs.find((c) => c.user_id === user?.id);
        setRole(mine ? mine.role : 'viewer');
      } catch (err) {
        console.error('Failed to resolve collaborator role:', err);
        if (!cancelled) setRole('viewer');
      }
    })();

    return () => { cancelled = true; };
  }, [noteId]);

  const flushTitle = useCallback(() => {
    if (!titleTimerRef.current) return;
    clearTimeout(titleTimerRef.current);
    titleTimerRef.current = null;
    if (pendingTitleRef.current !== null) {
      const t = pendingTitleRef.current;
      pendingTitleRef.current = null;
      api.renameNote(noteId, t).catch((err) => console.error('Flush title save failed:', err));
    }
  }, [noteId]);

  useEffect(() => {
    window.addEventListener('beforeunload', flushTitle);
    return () => {
      window.removeEventListener('beforeunload', flushTitle);
      flushTitle();
    };
  }, [flushTitle]);

  const handleTitleChange = (newTitle) => {
    if (readOnly) return;
    setTitle(newTitle);
    pendingTitleRef.current = newTitle;
    setTitleStatus('saving');
    if (titleTimerRef.current) clearTimeout(titleTimerRef.current);
    titleTimerRef.current = setTimeout(async () => {
      const t = pendingTitleRef.current;
      titleTimerRef.current = null;
      pendingTitleRef.current = null;
      try {
        await api.renameNote(noteId, t);
        onTitleChange?.(t);
        setTitleStatus('saved');
      } catch (err) {
        console.error('Failed to save title:', err);
        setTitleStatus('error');
      }
    }, 800);
  };

  const handleTogglePrivacy = async () => {
    if (readOnly) return;
    try {
      const next = !localIsPublic;
      await api.toggleNotePrivacy(noteId, next);
      setLocalIsPublic(next);
      onPrivacyChange?.(next);
    } catch (err) {
      console.error('Failed to toggle privacy:', err);
    }
  };

  const shareUrl = `${window.location.origin}/share/${noteId}`;

  const handleCopyLink = () => {
    navigator.clipboard.writeText(shareUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const openShareModal = () => {
    const next = !showShareModal;
    setShowShareModal(next);
    if (next) {
      api.getCollaborators(noteId).then(setCollaborators).catch((err) => console.error(err));
    }
  };

  const handleAddCollaborator = async (e) => {
    e.preventDefault();
    if (!collabEmail || !canManageSharing) return;
    try {
      setCollabError('');
      const newCollab = await api.addCollaborator(noteId, collabEmail, collabRole);
      if (newCollab) setCollaborators((prev) => [...prev, newCollab]);
      setCollabEmail('');
    } catch (err) {
      setCollabError(err.message || 'Failed to add collaborator');
    }
  };

  const handleRemoveCollaborator = async (userId) => {
    if (!canManageSharing) return;
    try {
      await api.removeCollaborator(noteId, userId);
      setCollaborators((prev) => prev.filter((c) => c.user_id !== userId));
    } catch (err) {
      console.error('Failed to remove collaborator:', err);
    }
  };

  // Exports are dark unless light is picked (remembered in this browser).
  const [exportTheme, setExportThemeState] = useState(() => {
    try { return localStorage.getItem('export_theme') === 'light' ? 'light' : 'dark'; } catch { return 'dark'; }
  });
  const setExportTheme = (t) => {
    setExportThemeState(t);
    try { localStorage.setItem('export_theme', t); } catch { /* private mode */ }
  };
  const runExport = (fn) => {
    setShowExportMenu(false);
    const doc = bodyApiRef.current?.getDoc();
    if (!doc) return;
    fn(title, doc, (id) => bodyApiRef.current?.getBlock(id), { theme: exportTheme });
  };

  const toggleOutline = (e) => {
    // Narrow screens have no room for the side panel: list the headings in a menu instead.
    if (window.innerWidth < 1024) {
      outlineMenu.open(e, outline.length
        ? outline.map((h, i) => ({ label: `${'  '.repeat(h.level - 1)}${h.text || 'Untitled heading'}`, checked: i === activeHeading ? true : undefined, onSelect: () => bodyApiRef.current?.scrollToHeading(h.pos) }))
        : [{ label: 'No headings yet — add one with Mod+Alt+1', disabled: true }]);
      return;
    }
    setOutlineOpen((o) => {
      try { localStorage.setItem(OUTLINE_KEY, String(!o)); } catch { /* private mode */ }
      return !o;
    });
  };

  const pinned = !!info?.pinned;
  const inReview = !!info?.review_at;
  const needsDb = !features.study;
  const openMore = (e) => moreMenu.open(e, [
    { label: pinned ? 'Unpin' : 'Pin to top', icon: pinned ? PinOff : Pin, disabled: needsDb || readOnly, onSelect: () => actions.togglePin?.(noteId, !pinned) },
    '-',
    !inReview && { label: 'Add to review', icon: CalendarPlus, disabled: needsDb || readOnly, onSelect: () => actions.addToReview?.(noteId) },
    inReview && { label: 'Mark as reviewed', icon: CalendarCheck, onSelect: () => actions.markReviewed?.(info) },
    inReview && { label: 'Stop reviewing', icon: CalendarX, onSelect: () => actions.removeFromReview?.(noteId) },
    '-',
    { label: 'Open local graph', icon: Network, onSelect: () => actions.openLocalGraph?.(noteId) },
    { label: 'Keyboard shortcuts', icon: Keyboard, shortcut: '?', onSelect: () => actions.showShortcuts?.() },
    '-',
    { label: needsDb ? 'Move to trash (run the database update first)' : 'Move to trash', icon: Trash2, danger: true, disabled: needsDb || role !== 'owner', onSelect: () => actions.trash?.(noteId) },
  ]);

  if (!noteId) return null;

  const displayNotebookTitle = noteMeta?.notebooks?.title ?? notebookTitle;
  const status = titleStatus === 'error' || bodyStatus === 'error'
    ? 'error'
    : titleStatus === 'saving' || bodyStatus === 'saving' ? 'saving' : 'saved';

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="relative z-20 flex h-14 shrink-0 items-center justify-between gap-4 border-b border-divider bg-paper/90 px-6 backdrop-blur-md backdrop-saturate-150 supports-[backdrop-filter]:bg-paper/80">
        <nav aria-label="Breadcrumb" className="flex min-w-0 items-center text-sm">
          <ol className="flex min-w-0 items-center gap-1">
            <li className="shrink-0">
              <button type="button" onClick={actions.goHome} className="rounded px-1 py-0.5 text-xs text-ink-muted hover:bg-surface hover:text-ink">Home</button>
            </li>
            {crumbs.subject && (
              <li className="flex min-w-0 shrink items-center gap-1">
                <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-ink-muted" />
                <button type="button" onClick={() => actions.openSubject?.(crumbs.subject.id)} title={crumbs.subject.title}
                  className="max-w-[10rem] truncate rounded px-1 py-0.5 text-xs text-ink-muted hover:bg-surface hover:text-ink">{crumbs.subject.title || 'Untitled subject'}</button>
              </li>
            )}
            {(crumbs.notebook || displayNotebookTitle) && (
              <li className="flex min-w-0 shrink items-center gap-1">
                <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-ink-muted" />
                <button type="button" onClick={() => crumbs.notebook && actions.openNotebook?.(crumbs.notebook.id)} disabled={!crumbs.notebook} title={crumbs.notebook?.title || displayNotebookTitle}
                  className="max-w-[12rem] truncate rounded px-1 py-0.5 text-xs text-ink-muted hover:bg-surface hover:text-ink disabled:hover:bg-transparent">{crumbs.notebook?.title || displayNotebookTitle}</button>
              </li>
            )}
            <li className="flex min-w-0 flex-1 items-center gap-1" aria-current="page">
              <ChevronRight size={12} aria-hidden="true" className="shrink-0 text-ink-muted" />
              {pinned && <Pin size={12} aria-label="Pinned" className="shrink-0 text-accent" />}
          <input
            aria-label="Note title"
            className="min-w-[100px] flex-1 bg-transparent text-sm font-medium text-ink outline-none placeholder:text-ink-muted disabled:cursor-default"
            value={title}
            onChange={(e) => handleTitleChange(e.target.value)}
            placeholder="Note title…"
            readOnly={readOnly}
            disabled={readOnly}
          />
          {role === 'viewer' && (
            <span className="shrink-0 rounded border border-divider-strong px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-ink-muted">View only</span>
          )}
          {inReview && (
            <span className="shrink-0 rounded border border-divider px-1.5 py-0.5 text-[10px] text-ink-muted" title="Next review">Review {relativeDay(info.review_at)}</span>
          )}
            </li>
          </ol>
        </nav>

        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={toggleOutline}
            aria-pressed={outlineOpen}
            title="Outline — the note's headings"
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${outlineOpen ? 'border-divider-strong bg-surface text-ink' : 'border-transparent text-ink-soft hover:border-divider-strong hover:text-ink'}`}
          >
            <ListTree size={14} aria-hidden="true" /> <span className="hidden sm:inline">Outline</span>
          </button>
          <button
            type="button"
            onClick={toggleTutor}
            onMouseEnter={loadTutor}
            onFocus={loadTutor}
            aria-pressed={tutorOpen}
            title="Spaxe AI — hints, error help and quizzes"
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors ${tutorOpen ? 'border-divider-strong bg-surface text-ink' : 'border-transparent text-ink-soft hover:border-divider-strong hover:text-ink'}`}
          >
            <GraduationCap size={14} aria-hidden="true" /> <span className="hidden sm:inline">Spaxe AI</span>
          </button>
          {!needsDb && !readOnly && (
            <button type="button" onClick={() => actions.togglePin?.(noteId, !pinned)} aria-pressed={pinned} aria-label={pinned ? 'Unpin note' : 'Pin note'} title={pinned ? 'Unpin' : 'Pin to the top of the navigator and home'}
              className={`rounded-lg p-1.5 transition-colors ${pinned ? 'text-accent' : 'text-ink-muted hover:text-ink'}`}>
              <Pin size={15} aria-hidden="true" />
            </button>
          )}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowExportMenu(!showExportMenu)}
              aria-haspopup="menu"
              aria-expanded={showExportMenu}
              className="flex items-center gap-1.5 rounded-lg border border-transparent bg-surface px-3 py-1.5 text-xs font-medium text-ink-soft transition-colors hover:border-divider-strong hover:text-ink"
            >
              <Download size={14} aria-hidden="true" /> Export
            </button>
            {showExportMenu && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowExportMenu(false)} />
                <div role="menu" className="absolute right-0 top-full z-50 mt-2 w-52 rounded-xl border border-divider-strong bg-surface py-1 shadow-2xl">
                  <div className="flex items-center justify-between gap-2 border-b border-divider px-3 pb-2 pt-1.5">
                    <span className="text-[11px] text-ink-muted">Page</span>
                    <div className="flex items-center gap-0.5 rounded-lg border border-divider bg-surface-sunk p-0.5" role="radiogroup" aria-label="Export theme">
                      {[['dark', 'Dark'], ['light', 'Light']].map(([id, label]) => (
                        <button key={id} type="button" role="radio" aria-checked={exportTheme === id} onClick={() => setExportTheme(id)}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors ${exportTheme === id ? 'bg-primary/15 text-primary' : 'text-ink-muted hover:text-ink'}`}>{label}</button>
                      ))}
                    </div>
                  </div>
                  {[
                    ['Markdown (.md)', exportMarkdown],
                    ['JSON (.json)', exportJSON],
                    ['PDF (print dialog)', exportPDF],
                  ].map(([label, fn]) => (
                    <button
                      key={label}
                      type="button"
                      role="menuitem"
                      onClick={() => runExport(fn)}
                      className="w-full px-3 py-2 text-left text-xs text-ink-soft transition-colors hover:bg-surface-sunk hover:text-primary"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={openShareModal}
              aria-haspopup="dialog"
              aria-expanded={showShareModal}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${localIsPublic ? 'border-primary/30 bg-primary/15 text-primary' : 'border-transparent bg-surface text-ink-soft hover:border-divider-strong hover:text-ink'}`}
            >
              {localIsPublic ? <Globe size={14} aria-hidden="true" /> : <Share2 size={14} aria-hidden="true" />}
              Share
            </button>
            {showShareModal && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setShowShareModal(false)} />
                <div role="dialog" aria-label="Share note" className="absolute right-0 top-full z-50 mt-2 w-80 rounded-xl border border-divider-strong bg-surface p-4 shadow-2xl">
                  <h4 className="mb-1 font-medium text-ink">Share to web</h4>
                  <p className="mb-4 text-xs text-ink-muted">Anyone with the link can view this note and run its code.</p>

                  <div className="mb-4 flex items-center justify-between">
                    <span className="text-sm text-ink-soft">Public access</span>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={localIsPublic}
                      aria-label="Public access"
                      onClick={handleTogglePrivacy}
                      disabled={readOnly}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${localIsPublic ? 'bg-primary' : 'bg-divider-strong'}`}
                    >
                      <span className={`inline-block h-3 w-3 rounded-full bg-paper transition-transform ${localIsPublic ? 'translate-x-5' : 'translate-x-1'}`} />
                    </button>
                  </div>

                  {localIsPublic && (
                    <div className="mb-6 flex items-center gap-2">
                      <input
                        readOnly
                        aria-label="Public link"
                        value={shareUrl}
                        className="flex-1 rounded border border-divider-strong bg-paper px-2 py-1.5 font-mono text-[10px] text-ink-soft outline-none"
                      />
                      <button type="button" onClick={handleCopyLink} aria-label="Copy link" className="rounded bg-surface-sunk p-1.5 text-ink transition-colors hover:bg-divider">
                        {copied ? <Check size={14} className="text-green-500" /> : <Share2 size={14} />}
                      </button>
                    </div>
                  )}

                  <hr className="mb-4 border-divider" />

                  <h4 className="mb-1 font-medium text-ink">Collaborators</h4>
                  <p className="mb-4 text-xs text-ink-muted">
                    {canManageSharing ? 'Invite others to view or edit this note.' : 'Only the note owner can manage collaborators.'}
                  </p>

                  {canManageSharing && (
                    <form onSubmit={handleAddCollaborator} className="mb-4 flex flex-col gap-2">
                      <div className="flex gap-2">
                        <input
                          type="email"
                          aria-label="Collaborator email"
                          placeholder="Email address…"
                          value={collabEmail}
                          onChange={(e) => setCollabEmail(e.target.value)}
                          className="flex-1 rounded border border-divider-strong bg-paper px-2 py-1.5 text-xs text-ink outline-none focus:border-primary/50"
                        />
                        <select
                          aria-label="Collaborator role"
                          value={collabRole}
                          onChange={(e) => setCollabRole(e.target.value)}
                          className="rounded border border-divider-strong bg-paper px-2 py-1.5 text-xs text-ink outline-none"
                        >
                          <option value="viewer">Viewer</option>
                          <option value="editor">Editor</option>
                        </select>
                      </div>
                      <button
                        type="submit"
                        disabled={!collabEmail}
                        className="flex w-full items-center justify-center gap-2 rounded border border-primary/30 bg-primary/15 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/25 disabled:opacity-50"
                      >
                        <UserPlus size={14} aria-hidden="true" /> Add collaborator
                      </button>
                      {collabError && <p role="alert" className="mt-1 text-xs text-danger">{collabError}</p>}
                    </form>
                  )}

                  {collaborators.length > 0 && (
                    <ul className="mt-4 max-h-40 space-y-2 overflow-y-auto pr-1">
                      {collaborators.map((c) => (
                        <li key={c.user_id} className="flex items-center justify-between rounded border border-divider bg-paper p-2">
                          <div className="flex min-w-0 flex-col">
                            <span className="truncate text-xs text-ink">{c.profiles?.email}</span>
                            <span className="text-[10px] capitalize text-ink-muted">{c.role}</span>
                          </div>
                          {canManageSharing && (
                            <button
                              type="button"
                              onClick={() => handleRemoveCollaborator(c.user_id)}
                              aria-label={`Remove ${c.profiles?.email || 'collaborator'}`}
                              className="rounded p-1 text-ink-muted transition-colors hover:bg-danger-wash hover:text-danger"
                            >
                              <X size={14} />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </>
            )}
          </div>

          <button type="button" onClick={openMore} aria-haspopup="menu" aria-label="More note actions" title="More"
            className="rounded-lg p-1.5 text-ink-muted transition-colors hover:bg-surface hover:text-ink">
            <MoreHorizontal size={16} aria-hidden="true" />
          </button>

          <div role="status" aria-live="polite" className="flex items-center gap-1.5 border-l border-divider-strong pl-3 text-xs text-ink-muted">
            {status === 'saving' && <><Loader2 size={12} className="animate-spin" aria-hidden="true" /> Saving…</>}
            {status === 'saved' && <><span className="h-1.5 w-1.5 rounded-full bg-green-500" aria-hidden="true" /> Saved</>}
            {status === 'error' && <><span className="h-1.5 w-1.5 rounded-full bg-danger" aria-hidden="true" /> Save failed</>}
          </div>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        {outlineOpen && (
          <aside aria-label="Outline" className="hidden w-60 shrink-0 flex-col border-r border-divider lg:flex">
            <p className="label shrink-0 px-4 pb-2 pt-5">Outline</p>
            {outline.length === 0 ? (
              <p className="px-4 text-[12px] leading-relaxed text-ink-muted">Headings you add (type <kbd className="mono">#</kbd> and a space, or use the toolbar) appear here, so you can jump around the note.</p>
            ) : (
              <ol className="min-h-0 flex-1 overflow-y-auto pb-6">
                {outline.map((h, i) => (
                  <li key={`${h.pos}-${i}`}>
                    <button
                      type="button"
                      onClick={() => bodyApiRef.current?.scrollToHeading(h.pos)}
                      aria-current={i === activeHeading ? 'location' : undefined}
                      style={{ paddingLeft: 16 + (h.level - 1) * 14 }}
                      className={`block w-full truncate border-l-2 py-1.5 pr-3 text-left text-[13px] transition-colors ${
                        i === activeHeading ? 'border-accent bg-accent-wash text-accent' : 'border-transparent text-ink-soft hover:bg-surface hover:text-ink'
                      } ${h.level === 1 ? 'font-medium' : ''}`}
                    >
                      {h.text || <span className="italic text-ink-muted">Untitled heading</span>}
                    </button>
                  </li>
                ))}
              </ol>
            )}
          </aside>
        )}
        <TiptapNoteBody
          key={noteId}
          noteId={noteId}
          readOnly={readOnly}
          allNotes={allNotes}
          onNavigateToNote={onNavigateToNote}
          onSaveStatusChange={setBodyStatus}
          onOutlineChange={setOutline}
          onActiveHeadingChange={setActiveHeading}
          apiRef={bodyApiRef}
          tutor
        />
      </div>
      {moreMenu.element}
      {outlineMenu.element}
    </div>
  );
}
