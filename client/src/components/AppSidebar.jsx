import { forwardRef, useEffect, useState } from 'react';
import {
  Home, Search, Network, Settings, LogOut, Sun, Moon,
  PanelLeftOpen, PanelLeftClose, ChevronLeft, ChevronRight, Plus, Share2,
  Trash2, Keyboard, Command, SquareTerminal, Pin, PinOff, Pencil, FilePlus, ExternalLink, FolderInput, Vault, GraduationCap,
} from 'lucide-react';
import { motion } from 'framer-motion';
import RailClock from './RailClock';
import { SLIDE } from './motionPresets';
import * as api from '../lib/api';
import { useContextMenu } from './contextMenuUtils';
import { useDialog } from './dialogContext';
import { useTypingPrefs } from '../lib/typingPrefs';
import { typingMenuItems } from './typingMenu';
import { useTerminalState, toggleTerminal } from '../lib/terminal/bus';
import { useTutorState, toggleTutor } from '../lib/tutor/bus';

/* ---------------------------------------------------------------------------
   One element, two states — not a rail plus a bolted-on panel.

   COLLAPSED (56px): the icon rail. Every destination (Home,
   Graph, Settings, theme, clock, sign out) lives here.

   EXPANDED (~280px): the rail's own content is replaced — not joined — by
   the navigator. Picking a subject and browsing inside one are two
   different screens, not two rows sharing a shelf: a subject click PUSHES
   into its notebook list; a notebook click PUSHES into its note list; Back
   pops out, the way a drill-down list works everywhere else. Every screen
   is one plain vertical list, full width, vertical scroll only — nothing
   here wraps sideways or runs out of room as it grows.
   --------------------------------------------------------------------------- */

const RailButton = forwardRef(function RailButton(
  { icon: Icon, label, active, onClick, danger, lit, haspopup },
  ref
) {
  const [hover, setHover] = useState(false);
  return (
    <div className="relative flex justify-center">
      <button
        ref={ref}
        type="button"
        onClick={onClick}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        aria-haspopup={haspopup || undefined}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
        onFocus={() => setHover(true)}
        onBlur={() => setHover(false)}
        className={`group/rail relative flex h-11 w-11 items-center justify-center transition-colors duration-150 ease-axis ${
          active ? 'text-rail-ink' : danger ? 'text-rail-ink-dim hover:text-danger' : 'text-rail-ink-dim hover:text-rail-ink'
        }`}
      >
        {active && (
          <motion.span layoutId="rail-active" transition={SLIDE} aria-hidden="true" className="absolute left-0 top-[calc(50%-0.625rem)] h-5 w-[2px] bg-accent" />
        )}
        <Icon size={17} aria-hidden="true" strokeWidth={1.75} className="transition-transform duration-150 ease-axis group-active/rail:scale-90" />
        {lit && <span aria-hidden="true" className="absolute right-2.5 top-2.5 h-1.5 w-1.5 rounded-full bg-accent" />}
      </button>
      {hover && (
        <span role="tooltip" className="label pointer-events-none absolute left-full top-1/2 z-50 ml-1 -translate-y-1/2 whitespace-nowrap border border-divider-strong bg-paper px-2 py-1 !text-ink">
          {label}
        </span>
      )}
    </div>
  );
});

function Row({ active, onClick, children, meta, dense, onContextMenu, icon: Icon, group = 'main' }) {
  return (
    <button
      type="button"
      onClick={onClick}
      onContextMenu={onContextMenu}
      aria-current={active ? 'true' : undefined}
      className={`relative flex w-full items-center justify-between gap-2 px-4 text-left transition-colors duration-150 ease-axis ${dense ? 'py-2 text-[13px]' : 'py-2.5 text-[14px]'} ${
        active ? 'text-accent' : 'text-ink-soft hover:bg-surface hover:text-ink'
      }`}
    >
      {/* one wash per list: it slides to whichever row becomes the active one */}
      {active && <motion.span layoutId={`nav-active-${group}`} transition={SLIDE} aria-hidden="true" className="absolute inset-0 bg-accent-wash" />}
      <span className="relative flex min-w-0 items-center gap-2">
        {Icon && <Icon size={12} aria-hidden="true" className="shrink-0 text-accent" />}
        <span className="truncate">{children}</span>
      </span>
      {meta != null && <span className="label relative !text-[10px] shrink-0">{meta}</span>}
    </button>
  );
}

export default function AppSidebar({
  viewMode,
  onNavigate,
  onOpenPalette,
  paletteTriggerRef,
  onGoHome,
  theme,
  onToggleTheme,
  onLogout,
  atHome,
  subjects = [],
  notebooks = [],
  notes = [],
  activeSubjectId,
  activeNotebookId,
  activeNoteId,
  onSelectSubject,
  onSelectNotebook,
  onSelectNote,
  onCreateSubject,
  onCreateNotebook,
  onCreateNote,
  pinnedNotes = [],
  features = {},
  onOpenShortcuts,
  rowActions = {},
}) {
  const menu = useContextMenu();
  const typing = useTypingPrefs();
  const typingOn = typing.sound || typing.keyboard;
  const terminal = useTerminalState();
  const tutor = useTutorState();
  const typingLabel = 'Typing sounds & pop-up keyboard';
  const openTyping = (e) => menu.open(e, typingMenuItems(typing, { onOpenSettings: () => onNavigate('settings') }));
  const { promptAsync, confirmAsync } = useDialog();
  const needsDb = !features.study;
  const trashLabel = needsDb ? 'Move to trash (run the database update first)' : 'Move to trash';

  // Right-click menus for the navigator's rows.
  const noteMenu = (e, n) => menu.open(e, [
    { label: 'Open', icon: ExternalLink, onSelect: () => onSelectNote(n.id, n.notebook_id) },
    { label: n.pinned ? 'Unpin' : 'Pin to top', icon: n.pinned ? PinOff : Pin, disabled: needsDb, onSelect: () => rowActions.togglePin?.(n.id, !n.pinned) },
    { label: 'Rename…', icon: Pencil, onSelect: async () => { const t = await promptAsync('Rename note', '', n.title || ''); if (t && t.trim()) rowActions.renameNote?.(n.id, t.trim()); } },
    { label: 'Move to notebook', icon: FolderInput, disabled: notebooks.length < 2, submenu: notebooks.filter((nb) => nb.id !== n.notebook_id).map((nb) => ({ label: nb.title || 'Untitled', onSelect: () => rowActions.moveNote?.(n.id, nb.id) })) },
    '-',
    { label: trashLabel, icon: Trash2, danger: true, disabled: needsDb, onSelect: () => rowActions.trashNote?.(n.id) },
  ]);
  const notebookMenu = (e, nb) => menu.open(e, [
    { label: 'Open', icon: ExternalLink, onSelect: () => { onSelectNotebook(nb.id); setLevel('notes'); } },
    { label: 'New note here', icon: FilePlus, onSelect: () => rowActions.newNoteIn?.(nb.id) },
    { label: 'Rename…', icon: Pencil, onSelect: async () => { const t = await promptAsync('Rename notebook', '', nb.title || ''); if (t && t.trim()) rowActions.renameNotebook?.(nb.id, t.trim()); } },
    '-',
    { label: trashLabel, icon: Trash2, danger: true, disabled: needsDb, onSelect: async () => { if (await confirmAsync('Move notebook to trash?', `“${nb.title || 'Untitled'}” and its notes go to the trash. You can restore them for 30 days.`)) rowActions.trashNotebook?.(nb.id); } },
  ]);
  const subjectMenu = (e, sub) => menu.open(e, [
    { label: 'Open', icon: ExternalLink, onSelect: () => pickSubject(sub.id) },
    { label: 'Rename…', icon: Pencil, onSelect: async () => { const t = await promptAsync('Rename subject', '', sub.title || ''); if (t && t.trim()) rowActions.renameSubject?.(sub.id, t.trim()); } },
    '-',
    { label: 'Delete subject', icon: Trash2, danger: true, onSelect: async () => { if (await confirmAsync('Delete subject?', 'The notebooks inside it are kept — they just become uncategorised.')) rowActions.deleteSubject?.(sub.id); } },
  ]);
  const [expanded, setExpanded] = useState(() => localStorage.getItem('navExpanded') !== 'false');
  // Which screen the navigator shows. Independent of what's actually open —
  // Back moves this without touching the note sitting in the editor.
  const [level, setLevel] = useState(activeNotebookId ? 'notes' : activeSubjectId ? 'notebooks' : 'subjects');
  const [sharedNotes, setSharedNotes] = useState([]);
  const [sharedOpen, setSharedOpen] = useState(false);

  const toggleExpanded = () => {
    setExpanded((prev) => {
      const next = !prev;
      localStorage.setItem('navExpanded', String(next));
      return next;
    });
  };

  // A note opened from anywhere else (Home, the command palette, an
  // internal [[link]]) re-points the navigator at where it lives. A Back
  // click inside the navigator itself never triggers this — it doesn't
  // touch activeNoteId, so it isn't fought by this sync.
  // (Adjusted during render when the note changes, rather than in an effect.)
  const [syncedNoteId, setSyncedNoteId] = useState(activeNoteId);
  if (activeNoteId !== syncedNoteId) {
    setSyncedNoteId(activeNoteId);
    if (activeNoteId && activeNotebookId) setLevel('notes');
  }

  useEffect(() => {
    if (!expanded) return;
    api.getSharedNotes().then(setSharedNotes).catch(() => setSharedNotes([]));
  }, [expanded]);

  const activeSubject = subjects.find((s) => s.id === activeSubjectId);
  const activeNotebook = notebooks.find((nb) => nb.id === activeNotebookId);
  const visibleNotebooks = activeSubjectId ? notebooks.filter((nb) => nb.subject_id === activeSubjectId) : notebooks;

  const pickSubject = (id) => { onSelectSubject(id); setLevel('notebooks'); };
  const pickNotebook = (id) => { onSelectNotebook(id); setLevel('notes'); };

  if (!expanded) {
    return (
      <nav aria-label="Primary" className="flex h-full w-14 shrink-0 flex-col items-center gap-1 border-r border-divider bg-rail py-3">
        <a
          href="#main"
          onClick={(e) => { e.preventDefault(); onGoHome(); }}
          aria-label="DEVSPAXE home"
          className="mb-2 flex h-9 w-9 items-center justify-center"
        >
          <span aria-hidden="true" className="text-rail-ink" style={{ fontVariationSettings: "'MONO' 1", fontWeight: 800, fontSize: 17, letterSpacing: '-0.04em' }}>D</span>
        </a>

        <RailButton icon={Home} label="Home" active={atHome} onClick={onGoHome} />
        <RailButton icon={PanelLeftOpen} label="Open navigator" onClick={toggleExpanded} />
        <RailButton ref={paletteTriggerRef} icon={Search} label="Jump to… (⌘K)" onClick={onOpenPalette} />
        <RailButton icon={Network} label="Graph" active={viewMode === 'graph'} onClick={() => onNavigate('graph')} />
        <RailButton icon={Vault} label="Receipt vault" active={viewMode === 'vault'} onClick={() => onNavigate('vault')} />
        <RailButton icon={Trash2} label="Trash" active={viewMode === 'trash'} onClick={() => onNavigate('trash')} />
        <RailButton icon={GraduationCap} label="Spaxe AI (⌘J)" onClick={toggleTutor} lit={tutor.open} />
        <RailButton icon={SquareTerminal} label={terminal.open ? 'Hide the terminal (Ctrl+`)' : 'Terminal (Ctrl+`)'} onClick={toggleTerminal} lit={terminal.open} />

        <div className="mt-auto flex flex-col items-center gap-1">
          <RailButton icon={Keyboard} label={typingLabel} onClick={openTyping} lit={typingOn} haspopup="menu" />
          <RailButton icon={Command} label="Keyboard shortcuts (?)" onClick={onOpenShortcuts} />
          <RailClock />
          <RailButton icon={theme === 'dark' ? Sun : Moon} label={theme === 'dark' ? 'Switch to light' : 'Switch to night'} onClick={onToggleTheme} />
          <RailButton icon={Settings} label="Settings" active={viewMode === 'settings'} onClick={() => onNavigate('settings')} />
          <RailButton icon={LogOut} label="Sign out" onClick={onLogout} danger />
        </div>
        {menu.element}
      </nav>
    );
  }

  return (
    <nav aria-label="Navigator" className="flex h-full w-[17.5rem] shrink-0 flex-col border-r border-divider bg-paper">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-divider px-3 py-2.5">
        {level === 'subjects' ? (
          <span className="label !text-ink">Subjects</span>
        ) : (
          <button
            type="button"
            onClick={() => setLevel(level === 'notes' ? 'notebooks' : 'subjects')}
            className="flex min-w-0 items-center gap-1 text-left text-[13px] text-ink-soft hover:text-ink"
          >
            <ChevronLeft size={13} aria-hidden="true" className="shrink-0" />
            <span className="truncate" style={{ fontVariationSettings: "'MONO' 0" }}>
              {level === 'notes' ? (activeNotebook?.title || 'Notebook') : (activeSubject?.title || 'All subjects')}
            </span>
          </button>
        )}
        <div className="flex shrink-0 items-center gap-0.5">
          <button type="button" onClick={onOpenPalette} aria-label="Jump to… (⌘K)" className="p-1 text-ink-muted hover:text-ink">
            <Search size={14} aria-hidden="true" />
          </button>
          <button type="button" onClick={toggleExpanded} aria-label="Collapse navigator" className="p-1 text-ink-muted hover:text-ink">
            <PanelLeftClose size={14} aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* PINNED — always on top, whichever screen the navigator is on. */}
      {pinnedNotes.length > 0 && (
        <div className="shrink-0 border-b border-divider pb-1">
          <p className="label px-4 pb-1 pt-3">Pinned</p>
          <motion.ul layoutScroll className="max-h-40 overflow-y-auto">
            {pinnedNotes.map((n) => (
              <li key={n.id}>
                <Row dense group="pinned" icon={Pin} active={n.id === activeNoteId} onClick={() => onSelectNote(n.id, n.notebook_id)} onContextMenu={(e) => noteMenu(e, n)}>
                  {n.title || 'Untitled note'}
                </Row>
              </li>
            ))}
          </motion.ul>
        </div>
      )}

      {/* SUBJECTS — its own screen, not a row squeezed above notebooks. */}
      {level === 'subjects' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between px-4 pb-1 pt-3">
            <span className="label">Pick a subject</span>
            <button type="button" onClick={onCreateSubject} aria-label="New subject" className="text-ink-muted hover:text-accent">
              <Plus size={13} aria-hidden="true" />
            </button>
          </div>
          <motion.ul layoutScroll className="min-h-0 flex-1 overflow-y-auto">
            <li>
              <Row group="subjects" active={!activeSubjectId} onClick={() => pickSubject(null)}>All subjects</Row>
            </li>
            {subjects.map((s) => (
              <li key={s.id}>
                <Row
                  group="subjects"
                  active={s.id === activeSubjectId}
                  onClick={() => pickSubject(s.id)}
                  onContextMenu={(e) => subjectMenu(e, s)}
                  meta={<ChevronRight size={12} aria-hidden="true" />}
                >
                  {s.title || 'Untitled'}
                </Row>
              </li>
            ))}
            {subjects.length === 0 && (
              <li className="px-4 py-2 text-[13px] text-ink-muted">No subjects yet</li>
            )}
          </motion.ul>
        </div>
      )}

      {/* NOTEBOOKS — a second, separate screen, scoped to the chosen subject. */}
      {level === 'notebooks' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between px-4 pb-1 pt-3">
            <span className="label">Notebooks</span>
            <button type="button" onClick={onCreateNotebook} aria-label="New notebook" className="text-ink-muted hover:text-accent">
              <Plus size={13} aria-hidden="true" />
            </button>
          </div>
          <motion.ul layoutScroll className="min-h-0 flex-1 overflow-y-auto">
            {visibleNotebooks.length === 0 ? (
              <li className="px-4 py-2 text-[13px] text-ink-muted">Nothing here yet</li>
            ) : (
              visibleNotebooks.map((nb) => (
                <li key={nb.id}>
                  <Row
                    group="notebooks"
                    active={nb.id === activeNotebookId}
                    onClick={() => pickNotebook(nb.id)}
                    onContextMenu={(e) => notebookMenu(e, nb)}
                    meta={<ChevronRight size={12} aria-hidden="true" />}
                  >
                    {nb.title || 'Untitled'}
                  </Row>
                </li>
              ))
            )}
          </motion.ul>
        </div>
      )}

      {/* NOTES — the third screen: full titles, the dominant scroll area. */}
      {level === 'notes' && (
        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center justify-between px-4 pb-1 pt-3">
            <span className="label">Notes</span>
            <button type="button" onClick={onCreateNote} aria-label="New note" className="text-ink-muted hover:text-accent">
              <Plus size={13} aria-hidden="true" />
            </button>
          </div>
          <motion.ul layoutScroll className="min-h-0 flex-1 overflow-y-auto">
            {notes.length === 0 ? (
              <li className="px-4 py-2 text-[13px] text-ink-muted">This notebook is empty</li>
            ) : (
              notes.map((n) => (
                <li key={n.id}>
                  <Row group="notes" active={n.id === activeNoteId} icon={n.pinned ? Pin : undefined} onClick={() => onSelectNote(n.id, n.notebook_id)} onContextMenu={(e) => noteMenu(e, n)}>
                    {n.title || 'Untitled note'}
                  </Row>
                </li>
              ))
            )}
          </motion.ul>
        </div>
      )}

      {sharedNotes.length > 0 && (
        <div className="shrink-0 border-t border-divider">
          <button type="button" onClick={() => setSharedOpen((o) => !o)} aria-expanded={sharedOpen} className="flex w-full items-center gap-1.5 px-4 py-2.5 text-left">
            <Share2 size={11} aria-hidden="true" className="text-ink-muted" />
            <span className="label flex-1">Shared with me</span>
            <span className="label !text-[10px]">{sharedNotes.length}</span>
          </button>
          {sharedOpen && (
            <motion.ul layoutScroll className="max-h-36 overflow-y-auto pb-2">
              {sharedNotes.map((n) => (
                <li key={n.id}>
                  <Row dense group="extra" active={n.id === activeNoteId} onClick={() => onSelectNote(n.id, n.notebook_id)}>
                    {n.title || 'Untitled note'}
                  </Row>
                </li>
              ))}
            </motion.ul>
          )}
        </div>
      )}

      {/* The rail's destinations, still one click away while the navigator is open. */}
      <div className="flex shrink-0 items-center justify-between border-t border-divider px-2 py-1.5" role="toolbar" aria-label="Go to">
        {[
          [Home, 'Home', onGoHome, atHome],
          [Network, 'Graph', () => onNavigate('graph'), viewMode === 'graph'],
          [Vault, 'Receipt vault', () => onNavigate('vault'), viewMode === 'vault'],
          [Trash2, 'Trash', () => onNavigate('trash'), viewMode === 'trash'],
          [GraduationCap, 'Spaxe AI (⌘J)', toggleTutor, false, tutor.open],
          [SquareTerminal, terminal.open ? 'Hide the terminal (Ctrl+`)' : 'Terminal (Ctrl+`)', toggleTerminal, false, terminal.open],
          [Keyboard, typingLabel, openTyping, false, typingOn],
          [Command, 'Keyboard shortcuts (?)', onOpenShortcuts, false],
          [theme === 'dark' ? Sun : Moon, theme === 'dark' ? 'Switch to light' : 'Switch to night', onToggleTheme, false],
          [Settings, 'Settings', () => onNavigate('settings'), viewMode === 'settings'],
        ].map(([Icon, label, onClick, active, lit]) => (
          <button key={label} type="button" onClick={onClick} aria-label={label} title={label} aria-current={active ? 'page' : undefined}
            aria-haspopup={onClick === openTyping ? 'menu' : undefined}
            className={`relative rounded p-1.5 transition-colors ${active ? 'text-accent' : 'text-ink-muted hover:bg-surface hover:text-ink'}`}>
            <Icon size={15} aria-hidden="true" />
            {lit && <span aria-hidden="true" className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full bg-accent" />}
          </button>
        ))}
      </div>
      {menu.element}
    </nav>
  );
}
