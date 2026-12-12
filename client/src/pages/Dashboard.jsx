import { Component, useContext, useState, useCallback, useEffect, useMemo, useRef, lazy, Suspense } from 'react';
import { supabase } from '../lib/supabase';
import { ThemeContext } from '../lib/themeContext';
import AppSidebar from '../components/AppSidebar';
import CommandPalette from '../components/CommandPalette';
import NoteEditor from '../components/NoteEditor';
import HomeView from '../components/HomeView';
import GraphView from '../components/GraphView';
import SettingsView from '../components/SettingsView';
import TrashView from '../components/TrashView';
import VaultView from '../components/receipts/VaultView';
import ReceiptNudge from '../components/receipts/ReceiptNudge';
import TypingFeedback from '../components/TypingFeedback';
import ShortcutsSheet from '../components/ShortcutsSheet';
import { useDialog } from '../components/dialogContext';
import { toggleTerminal, useTerminalState } from '../lib/terminal/bus';

// The terminal (xterm, the shell, Python, git, docker…) is a lot of code: it loads the first time it's opened.
const TerminalPanel = lazy(() => import('../components/terminal/TerminalPanel'));
import * as api from '../lib/api';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { openTutor, registerTutorApp, selectPanelVisible, setAppView, toggleTutor, useTutorState } from '../lib/tutor/bus';

// The tutor is app-wide and mounted once, here. It is an extra: if it fails to load or render, the app carries on.
const TutorRoot = lazy(() => import('../components/tutor/TutorRoot'));
class TutorBoundary extends Component {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(err) { console.error('tutor failed', err); }
  render() { return this.state.failed ? null : this.props.children; }
}

export default function Dashboard({ session }) {
  const { theme, toggleTheme } = useContext(ThemeContext);
  const [subjects, setSubjects] = useState([]);
  const [notebooks, setNotebooks] = useState([]);
  const [notes, setNotes] = useState([]);
  const [activeSubjectId, setActiveSubjectId] = useState(null);
  const [activeNotebookId, setActiveNotebookId] = useState(null);
  const [activeNoteId, setActiveNoteId] = useState(null);
  const [viewMode, setViewMode] = useState('editor'); // editor | graph | settings | trash
  const [allNotes, setAllNotes] = useState([]); // All notes across all notebooks for internal linking
  const allNotesRef = useRef([]);
  useEffect(() => { allNotesRef.current = allNotes; }, [allNotes]);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const paletteTriggerRef = useRef(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [features, setFeatures] = useState({ study: false, activity: false });
  const [graphFocusId, setGraphFocusId] = useState(null); // a note's local graph, or null for the whole graph
  const [notesTick, setNotesTick] = useState(0); // bump to re-read the all-notes list
  const [registerOpen, setRegisterOpen] = useState(false); // the home page's till
  const [receiptPrinted, setReceiptPrinted] = useState(false);
  const terminal = useTerminalState();
  const [terminalLoaded, setTerminalLoaded] = useState(terminal.open);
  if (terminal.open && !terminalLoaded) setTerminalLoaded(true); // once opened it stays mounted, so its tabs keep running while hidden

  useEffect(() => {
    let cancelled = false;
    api.getFeatures().then((f) => { if (!cancelled) setFeatures(f); });
    return () => { cancelled = true; };
  }, []);

  // "?" opens the shortcuts sheet — unless you're typing somewhere.
  useEffect(() => {
    const onKey = (e) => {
      if (e.key !== '?' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      if (t instanceof Element && t.closest('input, textarea, select, [contenteditable="true"], .monaco-editor, [role="dialog"]')) return;
      e.preventDefault();
      setShortcutsOpen(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Cmd/Ctrl+K jumps to any note from anywhere — including mid-edit, where
  // the axis bar alone would need several clicks back up the hierarchy.
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Ctrl+` opens and hides the terminal, from anywhere (as in VS Code)
  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'Backquote' || e.key === '`')) {
        e.preventDefault();
        toggleTerminal();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSelectSubject = useCallback((id) => {
    setActiveSubjectId(id);
    setActiveNotebookId(null);
    setActiveNoteId(null);
    setNotes([]);
  }, []);

  const handleLogout = async () => {
    await supabase.auth.signOut();
  };

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getSubjects(), api.getNotebooks()])
      .then(([subData, nbData]) => {
        if (cancelled) return;
        setSubjects(subData || []);
        setNotebooks(nbData || []);
      })
      .catch((err) => console.error('Failed to load subjects/notebooks:', err));
    return () => { cancelled = true; };
  }, []);

  // All notes across notebooks: internal links, the palette, pins, the graph, home.
  useEffect(() => {
    let cancelled = false;
    api.getAllNotesLite()
      .then((data) => { if (!cancelled) setAllNotes(data); })
      .catch((err) => console.error('Failed to fetch all notes:', err));
    return () => { cancelled = true; };
  }, [notes, notebooks, notesTick]);
  const refreshNotes = useCallback(() => setNotesTick((t) => t + 1), []);

  // Pick up changes from other tabs, devices or collaborators without a reload; debounced because edits arrive many times a minute.
  useEffect(() => {
    let channel = null;
    let timer = null;
    let cancelled = false;
    supabase.auth.getUser().then(({ data: { user } }) => {
      if (cancelled || !user) return;
      const later = () => { clearTimeout(timer); timer = setTimeout(refreshNotes, 1500); };
      channel = supabase
        .channel(`notes-list-${user.id}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'notes', filter: `user_id=eq.${user.id}` }, later)
        .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'notes', filter: `user_id=eq.${user.id}` }, later)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notes', filter: `user_id=eq.${user.id}` }, (payload) => {
          // only what the list shows: a title, a move, the trash, a pin — not every keystroke in the body
          const a = payload.old || {}, b = payload.new || {};
          if (!('title' in a) || a.title !== b.title || a.notebook_id !== b.notebook_id || a.deleted_at !== b.deleted_at || a.pinned !== b.pinned) later();
        })
        .subscribe();
    });
    return () => { cancelled = true; clearTimeout(timer); if (channel) supabase.removeChannel(channel); };
  }, [refreshNotes]);


  const activeNote = notes.find(n => n.id === activeNoteId);
  const activeNotebook = notebooks.find(nb => nb.id === activeNotebookId);

  const handleTitleChange = useCallback((newTitle) => {
    setNotes(prev => prev.map(n => n.id === activeNoteId ? { ...n, title: newTitle } : n));
  }, [activeNoteId]);

  const handlePrivacyChange = useCallback((isPublic) => {
    setNotes(prev => prev.map(n => n.id === activeNoteId ? { ...n, is_public: isPublic } : n));
  }, [activeNoteId]);

  // Home page: navigate to a notebook
  const handleHomeSelectNotebook = useCallback((notebookId, createNote = false) => {
    setActiveNotebookId(notebookId);
    setActiveNoteId(null);
    setViewMode('editor');
    
    const nb = notebooks.find(n => n.id === notebookId);
    if (nb && nb.subject_id) {
      setActiveSubjectId(nb.subject_id);
    } else {
      setActiveSubjectId(null);
    }

    api.getNotes(notebookId).then(data => {
      setNotes(data);
      if (createNote && data.length === 0) {
        api.createNote(notebookId).then(note => {
          setNotes([note]);
          setActiveNoteId(note.id);
        });
      }
    });
  }, [notebooks]);

  // Navigate directly to a note (from home, or internal links)
  const handleSelectNote = useCallback((noteId, givenNotebookId) => {
    // older [[links]] don't carry their note's notebook — look it up
    const notebookId = givenNotebookId || allNotesRef.current.find((n) => n.id === noteId)?.notebook_id;
    setActiveNotebookId(notebookId);
    setActiveNoteId(noteId);
    setViewMode('editor');
    
    const nb = notebooks.find(n => n.id === notebookId);
    if (nb && nb.subject_id) {
      setActiveSubjectId(nb.subject_id);
    } else {
      setActiveSubjectId(null);
    }

    if (notebookId) api.getNotes(notebookId).then(data => setNotes(data));
  }, [notebooks]);

  // Home page: create a notebook
  const handleHomeCreateNotebook = useCallback(async (subjectId = null) => {
    try {
      const nb = await api.createNotebook('New Notebook', subjectId);
      setNotebooks(prev => [...prev, nb]);
      setActiveNotebookId(nb.id);
      setActiveNoteId(null);
      setNotes([]);
      if (subjectId) setActiveSubjectId(subjectId);
    } catch (err) {
      console.error('Failed to create notebook:', err);
    }
  }, []);

  const handleHomeCreateNote = useCallback(async () => {
    try {
      let nbId = null;
      if (activeNotebookId) {
        nbId = activeNotebookId;
      } else if (notebooks.length > 0) {
        nbId = notebooks[0].id;
      } else {
        const nb = await api.createNotebook('Uncategorized Notes');
        setNotebooks(prev => [...prev, nb]);
        nbId = nb.id;
      }
      
      const note = await api.createNote(nbId, 'New Note');
      handleSelectNote(note.id, nbId);
    } catch (err) {
      console.error('Failed to create note:', err);
    }
  }, [activeNotebookId, notebooks, handleSelectNote]);

  // Home page: create a subject
  const handleHomeCreateSubject = useCallback(async () => {
    try {
      const sub = await api.createSubject('New Subject');
      setSubjects(prev => [...prev, sub]);
    } catch (err) {
      console.error('Failed to create subject:', err);
    }
  }, []);

  const handleHomeRenameSubject = useCallback(async (id, newTitle) => {
    try {
      const updated = await api.renameSubject(id, newTitle);
      setSubjects(prev => prev.map(s => s.id === id ? updated : s));
    } catch (err) {
      console.error('Failed to rename subject:', err);
    }
  }, []);

  const handleGoHome = useCallback(() => {
    setActiveNoteId(null);
    setViewMode('editor');
  }, []);

  // note / notebook actions (navigator menus, note header, home)
  const patchNote = useCallback((id, patch) => {
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, ...patch } : n)));
    setAllNotes((prev) => prev.map((n) => (n.id === id ? { ...n, ...patch } : n)));
  }, []);
  // `openNotebookId` is for a caller that has just changed the open notebook (this closure still holds the old one).
  const reloadTree = useCallback(async ({ openNotebookId } = {}) => {
    const [subData, nbData] = await Promise.all([api.getSubjects(), api.getNotebooks()]);
    setSubjects(subData || []);
    setNotebooks(nbData || []);
    const nbId = openNotebookId !== undefined ? openNotebookId : activeNotebookId;
    if (nbId) setNotes(await api.getNotes(nbId));
    refreshNotes();
  }, [activeNotebookId, refreshNotes]);

  // Deleting: the open note/notebook is closed first when it is about to go, and
  // every failure is shown (the api calls never delete anything that was meant to be kept).
  const { alertAsync } = useDialog();
  const closeIfIn = useCallback((notebookIds) => {
    const noteNb = allNotesRef.current.find((n) => n.id === activeNoteId)?.notebook_id;
    if (activeNotebookId && notebookIds.includes(activeNotebookId)) { setActiveNotebookId(null); setActiveNoteId(null); setNotes([]); return true; }
    if (noteNb && notebookIds.includes(noteNb)) { setActiveNoteId(null); }
    return false;
  }, [activeNoteId, activeNotebookId]);

  const handleHomeDeleteSubject = useCallback(async (id, { mode = 'keep' } = {}) => {
    let openNotebookId;
    try {
      if (mode === 'all') {
        const inSubject = notebooks.filter((nb) => nb.subject_id === id).map((nb) => nb.id);
        if (closeIfIn(inSubject)) openNotebookId = null;
        await api.deleteSubjectWithContents(id);
      } else if (mode === 'keep') {
        await api.deleteSubject(id);
      } else {
        throw new Error(`Unknown delete mode: ${mode}`);
      }
      setSubjects((prev) => prev.filter((s) => s.id !== id));
      setActiveSubjectId((prev) => (prev === id ? null : prev));
    } catch (err) {
      console.error('Failed to delete subject:', err);
      await alertAsync("Couldn't delete the subject", err?.message || 'Something went wrong.');
    }
    await reloadTree({ openNotebookId }).catch((err) => console.error('Failed to reload after deleting a subject:', err));
  }, [notebooks, closeIfIn, alertAsync, reloadTree]);
  const noteActions = useMemo(() => ({
    togglePin: async (id, pinned) => { patchNote(id, { pinned }); try { await api.setNotePinned(id, pinned); } catch (err) { console.error(err); patchNote(id, { pinned: !pinned }); } },
    renameNote: async (id, title) => { patchNote(id, { title }); await api.renameNote(id, title).catch((err) => console.error(err)); },
    moveNote: async (id, notebookId) => { await api.moveNote(id, notebookId).catch((err) => console.error(err)); reloadTree(); },
    trashNote: async (id) => {
      try {
        await api.trashNote(id);
        setNotes((prev) => prev.filter((n) => n.id !== id));
        setAllNotes((prev) => prev.filter((n) => n.id !== id));
        if (id === activeNoteId) setActiveNoteId(null);
      } catch (err) { console.error('Move to trash failed:', err); }
    },
    newNoteIn: async (notebookId) => { const note = await api.createNote(notebookId, 'New Note'); handleSelectNote(note.id, notebookId); },
    renameNotebook: async (id, title) => { setNotebooks((prev) => prev.map((nb) => (nb.id === id ? { ...nb, title } : nb))); await api.renameNotebook(id, title).catch((err) => console.error(err)); },
    // { mode: 'all' } deletes it with its notes; { mode: 'keep', targetId: <notebook id> | 'new' } moves the notes there first
    deleteNotebook: async (id, { mode, targetId } = {}) => {
      let openNotebookId;
      try {
        if (mode === 'all') {
          if (closeIfIn([id])) openNotebookId = null;
          await api.deleteNotebookForever(id);
        } else if (mode === 'keep') {
          if (!targetId) throw new Error('Choose a notebook to move the notes into.');
          const target = targetId === 'new' ? (await api.createNotebook('Unsorted', null)).id : targetId;
          await api.deleteNotebookKeepNotes(id, target);
          if (id === activeNotebookId) {
            setActiveNotebookId(target);
            setActiveSubjectId(notebooks.find((nb) => nb.id === target)?.subject_id ?? null);
            openNotebookId = target;
          }
        } else {
          throw new Error(`Unknown delete mode: ${mode}`);
        }
        setNotebooks((prev) => prev.filter((nb) => nb.id !== id));
      } catch (err) {
        console.error('Failed to delete notebook:', err);
        await alertAsync("Couldn't delete the notebook", err?.message || 'Something went wrong.');
      }
      await reloadTree({ openNotebookId }).catch((err) => console.error('Failed to reload after deleting a notebook:', err));
    },
    renameSubject: (id, title) => handleHomeRenameSubject(id, title),
    deleteSubject: (id, opts) => handleHomeDeleteSubject(id, opts),
    addToReview: async (id) => { const at = new Date(Date.now() + 86400000).toISOString(); patchNote(id, { review_at: at, review_step: 0 }); await api.addToReview(id).catch((err) => console.error(err)); },
    markReviewed: async (note) => { try { patchNote(note.id, await api.markReviewed(note)); } catch (err) { console.error(err); } },
    removeFromReview: async (id) => { patchNote(id, { review_at: null, review_step: 0 }); await api.removeFromReview(id).catch((err) => console.error(err)); },
  }), [patchNote, reloadTree, activeNoteId, activeNotebookId, notebooks, closeIfIn, alertAsync, handleSelectNote, handleHomeRenameSubject, handleHomeDeleteSubject]);
  const openLocalGraph = useCallback((id) => { setGraphFocusId(id); setViewMode('graph'); }, []);
  const navigate = useCallback((mode) => { if (mode === 'graph') setGraphFocusId(null); setViewMode(mode); }, []);

  // Tutor: app-wide registration. Refs keep getSnapshot reading the latest state.
  const tutor = useTutorState();
  const reduceMotion = useReducedMotion();
  // the panel gets a moment to leave before its tree unmounts
  const [tutorMounted, setTutorMounted] = useState(tutor.open);
  if (tutor.open && !tutorMounted) setTutorMounted(true);
  useEffect(() => {
    if (tutor.open) return undefined;
    const t = setTimeout(() => setTutorMounted(false), 200);
    return () => clearTimeout(t);
  }, [tutor.open]);
  const tutorLive = useRef({});
  useEffect(() => { tutorLive.current = { viewMode, activeNoteId, subjects, notebooks, allNotes, features, noteActions, handleSelectNote, handleSelectSubject, handleHomeSelectNotebook, handleGoHome, navigate, reloadTree, refreshNotes, patchNote }; });
  useEffect(() => {
    const L = () => tutorLive.current;
    return registerTutorApp({
      getSnapshot: () => {
        const c = L();
        return {
          view: c.viewMode === 'editor' && !c.activeNoteId ? 'home' : c.viewMode === 'editor' ? 'editor' : c.viewMode,
          activeNoteId: c.activeNoteId,
          subjects: c.subjects.map((x) => ({ id: x.id, title: x.title })),
          notebooks: c.notebooks.map((x) => ({ id: x.id, title: x.title, subjectId: x.subject_id ?? null })),
          notes: c.allNotes.map((n) => ({ id: n.id, title: n.title, notebookId: n.notebook_id ?? n.notebookId ?? null, pinned: !!n.pinned, review_at: n.review_at ?? null, review_step: n.review_step ?? 0, updated_at: n.updated_at ?? null })),
          features: c.features,
        };
      },
      actions: {
        openNote: (noteId, notebookId) => { const c = L(); c.handleSelectNote(noteId, notebookId); setViewMode('editor'); },
        openSubject: (id) => { L().handleSelectSubject(id); setViewMode('editor'); },
        openNotebook: (id) => L().handleHomeSelectNotebook(id),
        navigate: (v) => L().navigate(v),
        goHome: () => L().handleGoHome(),
        reloadTree: () => L().reloadTree(),
        refreshNotes: () => L().refreshNotes(),
        patchNote: (id, patch) => L().patchNote(id, patch),
        togglePin: (id, pinned) => L().noteActions.togglePin(id, pinned),
        trash: (id) => L().noteActions.trashNote(id),
        addToReview: (id) => L().noteActions.addToReview(id),
        markReviewed: async (note, { hard } = {}) => {
          try { L().patchNote(note.id, await api.markReviewed(note, { hard: !!hard })); } catch (err) { console.error(err); }
        },
        removeFromReview: (id) => L().noteActions.removeFromReview(id),
      },
    });
  }, []);
  const tutorNoteTitle = allNotes.find((n) => n.id === activeNoteId)?.title;
  useEffect(() => {
    setAppView({ view: viewMode === 'editor' && !activeNoteId ? 'home' : viewMode === 'editor' ? 'editor' : viewMode, noteTitle: activeNoteId ? (tutorNoteTitle ?? null) : null });
  }, [viewMode, activeNoteId, tutorNoteTitle]);

  // Cmd/Ctrl+J toggles the tutor.
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        toggleTutor();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
  const pinnedNotes = useMemo(() => allNotes.filter((n) => n.pinned), [allNotes]);

  const renderMainView = () => {
    if (viewMode === 'graph') {
      return (
        <GraphView
          allNotes={allNotes}
          notebooks={notebooks}
          subjects={subjects}
          focusNoteId={graphFocusId}
          onFocusNote={setGraphFocusId}
          onSelectNote={handleSelectNote}
          onTogglePin={noteActions.togglePin}
          onCreateNote={async (notebookId, title) => { const note = await api.createNote(notebookId, title); refreshNotes(); return note; }}
          features={features}
          onClose={() => setViewMode('editor')}
        />
      );
    }


    if (viewMode === 'vault') {
      return <VaultView onClose={handleGoHome} />;
    }

    if (viewMode === 'trash') {
      return <TrashView onRestored={reloadTree} />;
    }

    if (viewMode === 'settings') {
      return <SettingsView session={session} onClose={() => setViewMode('editor')} />;
    }

    if (activeNoteId) {
      return (
        <NoteEditor
          key={activeNoteId}
          noteId={activeNoteId}
          noteTitle={activeNote?.title}
          notebookTitle={activeNotebook?.title}
          isPublic={activeNote?.is_public}
          onTitleChange={handleTitleChange}
          onPrivacyChange={handlePrivacyChange}
          allNotes={allNotes}
          onNavigateToNote={handleSelectNote}
          features={features}
          info={allNotes.find((n) => n.id === activeNoteId) || null}
          crumbs={{
            subject: subjects.find((sub) => sub.id === activeNotebook?.subject_id) || null,
            notebook: activeNotebook || null,
          }}
          actions={{
            ...noteActions,
            trash: noteActions.trashNote,
            goHome: handleGoHome,
            openSubject: (id) => { handleSelectSubject(id); setViewMode('editor'); },
            openNotebook: (id) => handleHomeSelectNotebook(id),
            openLocalGraph,
            showShortcuts: () => setShortcutsOpen(true),
          }}
        />
      );
    }

    return (
      <HomeView
        subjects={subjects}
        setSubjects={setSubjects}
        notebooks={notebooks}
        session={session}
        activeSubjectId={activeSubjectId}
        onSelectSubject={setActiveSubjectId}
        onSelectNotebook={handleHomeSelectNotebook}
        onCreateNotebook={handleHomeCreateNotebook}
        onCreateSubject={handleHomeCreateSubject}
        onCreateNote={handleHomeCreateNote}
        onRenameSubject={handleHomeRenameSubject}
        onDeleteSubject={handleHomeDeleteSubject}
        onSelectNote={handleSelectNote}
        allNotes={allNotes}
        features={features}
        noteActions={noteActions}
        onOpenGraph={() => navigate('graph')}
        onOpenVault={() => navigate('vault')}
        registerOpen={registerOpen}
        onRegisterOpenChange={setRegisterOpen}
        onReceiptPrinted={() => setReceiptPrinted(true)}
        onCreateNotebook={handleHomeCreateNotebook}
        onTreeChanged={() => { reloadTree(); refreshNotes(); }}
      />
    );
  };

  return (
    <div className="flex h-screen overflow-hidden bg-paper text-ink">
      <AppSidebar
        viewMode={viewMode}
        atHome={viewMode === 'editor' && !activeNoteId}
        onNavigate={navigate}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenShortcuts={() => setShortcutsOpen(true)}
        pinnedNotes={pinnedNotes}
        features={features}
        rowActions={noteActions}
        paletteTriggerRef={paletteTriggerRef}
        onGoHome={handleGoHome}
        theme={theme}
        onToggleTheme={toggleTheme}
        onLogout={handleLogout}
        subjects={subjects}
        notebooks={notebooks}
        notes={notes.map((n) => ({ ...n, pinned: allNotes.find((a) => a.id === n.id)?.pinned ?? n.pinned }))}
        activeSubjectId={activeSubjectId}
        activeNotebookId={activeNotebookId}
        activeNoteId={activeNoteId}
        onSelectSubject={handleSelectSubject}
        onSelectNotebook={(id) => handleHomeSelectNotebook(id)}
        onSelectNote={(id, notebookId) => handleSelectNote(id, notebookId)}
        onCreateSubject={handleHomeCreateSubject}
        onCreateNotebook={() => handleHomeCreateNotebook(activeSubjectId)}
        onCreateNote={handleHomeCreateNote}
      />

      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        allNotes={allNotes}
        notebooks={notebooks}
        subjects={subjects}
        onSelectNote={handleSelectNote}
        onNavigate={navigate}
        onGoHome={handleGoHome}
        onShowShortcuts={() => setShortcutsOpen(true)}
        onCreateNote={handleHomeCreateNote}
        onCreateNotebook={() => handleHomeCreateNotebook(activeSubjectId)}
        onCreateSubject={handleHomeCreateSubject}
        triggerRef={paletteTriggerRef}
      />

      <main id="main" className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {renderMainView()}
        </div>
        {terminalLoaded && <Suspense fallback={null}><TerminalPanel /></Suspense>}
      </main>

      {(tutor.open || tutorMounted) && (
        <TutorBoundary>
          <Suspense fallback={null}>
            <TutorRoot canReview={!!features.study} />
          </Suspense>
        </TutorBoundary>
      )}

      <AnimatePresence>
        {!selectPanelVisible(tutor) && (
          <motion.button
            key="spaxe-ai-launcher"
            type="button"
            onClick={() => openTutor()}
            aria-label="Open Spaxe AI"
            title="Spaxe AI (⌘J)"
            initial={reduceMotion ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 8, transition: { duration: 0.12, ease: 'easeIn' } }}
            whileTap={reduceMotion ? undefined : { scale: 0.96 }}
            transition={{ duration: reduceMotion ? 0 : 0.22, ease: [0.2, 0, 0, 1] }}
            className="fixed bottom-[max(1rem,env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] group z-30 flex items-center gap-1.5 rounded-full border border-divider-strong bg-paper px-3 py-2 text-xs font-medium text-ink-soft transition-colors duration-200 ease-axis hover:border-accent/60 hover:bg-accent-wash hover:text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent max-sm:p-2.5"
          >
            <Sparkles size={14} aria-hidden="true" className="text-accent transition-transform duration-300 ease-axis group-hover:rotate-12 group-hover:scale-110" />
            <span className="hidden sm:inline">Spaxe AI</span>
          </motion.button>
        )}
      </AnimatePresence>

      <ShortcutsSheet open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
      <TypingFeedback />
      <ReceiptNudge lifted={!selectPanelVisible(tutor)} printed={receiptPrinted || registerOpen} onRingUp={() => { handleGoHome(); setRegisterOpen(true); }} />
    </div>
  );
}
