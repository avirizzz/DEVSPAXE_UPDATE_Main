import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextStyle from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
// tippy.js powers the slash menu, the "[[" menu and the selection toolbar;
// without its stylesheet those popups render invisibly.
import 'tippy.js/dist/tippy.css';
import { Terminal, Code2, Image as ImageIcon, GitMerge, Box, Loader2, Database, Sigma, Radical, Workflow, Container, Ship, SquareTerminal, PanelBottomOpen, Waypoints } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import * as api from '../../lib/api';
import { createEmbedExtension } from './createEmbedExtension';
import { createSlashCommandExtension } from './SlashCommand';
import { createNoteLinkExtension } from './NoteLinkCommand';
import { InternalLinkNode } from './InternalLinkNode';
import { EmbedContext } from './EmbedContext';
import FormatToolbar from './FormatToolbar';
import EditorToolbar from './EditorToolbar';
import { TrailingParagraph } from './TrailingParagraph';
import { FontSize } from './FontSize';
import { CodeWords } from './CodeWordsExtension';
import { MathInline, MathBlock } from './MathNodes';
import { createBlockStore } from './blockStore';
import { buildDocFromBlocks, isRealDoc, EMBED_NODE_TYPES } from './legacyDoc';
import { deepEqual, collectEmbedRefs } from './docUtils';
import { newDiagramContent } from '../diagrams/templates';
import PseudocodeBlock from '../PseudocodeBlock';
import CodeBlock from '../CodeBlock';
import ImageBlock from '../ImageBlock';
import DiagramBlock from '../DiagramBlock';
import WebProjectBlock from '../WebProjectBlock';
import DatasetBlock from '../DatasetBlock';
import PipelineBlock from '../PipelineBlock';
import DockerBlock from '../DockerBlock';
import KubeBlock from '../KubeBlock';
import TerminalBlock from '../TerminalBlock';
import { DOCKER_TEMPLATES } from '../../lib/dockerfile';
import { KUBE_TEMPLATES } from '../../lib/kube';
import { PIPELINE_TEMPLATES } from '../../lib/pipelineRun';
import { registerNote, sendToTerminal, currentNote } from '../../lib/terminal/bus';
import { registerTutorNote, registerAnchor, setTutorSelection, clearTutorSelection } from '../../lib/tutor/bus';
import { normalizeCalloutAttrs, normalizeLedger, readLedger } from '../../lib/tutor/noteStore';
import { TUTOR_EXTENSIONS, restoreDocAttrsTr } from './TutorCallout';
import { noteDir } from '../../lib/terminal/blockFiles';

const EMBED_EXTENSIONS = [
  createEmbedExtension({ name: 'codeEmbed', Component: CodeBlock, label: 'code block', needsAllBlocks: true }),
  createEmbedExtension({ name: 'pseudocodeEmbed', Component: PseudocodeBlock, label: 'pseudocode block' }),
  createEmbedExtension({ name: 'imageEmbed', Component: ImageBlock, label: 'image', resizable: 'width' }),
  createEmbedExtension({ name: 'diagramEmbed', Component: DiagramBlock, label: 'diagram' }),
  // WebProjectBlock keeps its running dev server in a module-level
  // singleton. ProseMirror can recreate a NodeView during undo/redo or
  // cut/paste; the block waits a moment before stopping its server on
  // unmount, so the recreated copy takes the running server over.
  createEmbedExtension({ name: 'webprojectEmbed', Component: WebProjectBlock, label: 'web app' }),
  createEmbedExtension({ name: 'datasetEmbed', Component: DatasetBlock, label: 'dataset', resizable: 'width' }),
  createEmbedExtension({ name: 'pipelineEmbed', Component: PipelineBlock, label: 'pipeline', needsAllBlocks: true }),
  createEmbedExtension({ name: 'dockerEmbed', Component: DockerBlock, label: 'Dockerfile' }),
  createEmbedExtension({ name: 'kubeEmbed', Component: KubeBlock, label: 'Kubernetes block' }),
  createEmbedExtension({ name: 'terminalEmbed', Component: TerminalBlock, label: 'terminal' }),
];

// Paragraphs and headings line up left / centre / right / justified (Cmd/Ctrl+Shift+L/E/R/J).
const TEXT_ALIGN = TextAlign.configure({ types: ['heading', 'paragraph'] });

const NEW_BLOCK = {
  code: () => ({ node: 'codeEmbed', content: { text: '' }, language: 'javascript' }),
  pseudocode: () => ({ node: 'pseudocodeEmbed', content: { text: '', title: '' } }),
  image: () => ({ node: 'imageEmbed', content: { align: 'center', scale: 100, caption: '', title: '' } }),
  diagram: () => ({ node: 'diagramEmbed', content: newDiagramContent('array') }),
  // Theory of computation: diagram blocks that open on a state diagram
  dfa: () => ({ node: 'diagramEmbed', blockType: 'diagram', content: newDiagramContent('dfa') }),
  nfa: () => ({ node: 'diagramEmbed', blockType: 'diagram', content: newDiagramContent('nfa') }),
  pda: () => ({ node: 'diagramEmbed', blockType: 'diagram', content: newDiagramContent('pda') }),
  tm: () => ({ node: 'diagramEmbed', blockType: 'diagram', content: newDiagramContent('tm') }),
  webproject: () => ({ node: 'webprojectEmbed', content: { template: 'vanilla', files: null } }),
  dataset: () => ({ node: 'datasetEmbed', content: { name: '', csv: '' } }),
  pipeline: () => ({ node: 'pipelineEmbed', content: { yaml: PIPELINE_TEMPLATES[0].yaml } }),
  docker: () => ({ node: 'dockerEmbed', content: { dockerfile: DOCKER_TEMPLATES[0].dockerfile, dockerignore: DOCKER_TEMPLATES[0].dockerignore } }),
  kubernetes: () => ({ node: 'kubeEmbed', content: { yaml: KUBE_TEMPLATES[0].yaml } }),
  terminal: () => ({ node: 'terminalEmbed', content: { command: '' } }),
};

const COMMAND_DEFS = [
  { type: 'code', label: 'Code', icon: Code2, keywords: 'code snippet run javascript python cpp java' },
  { type: 'pseudocode', label: 'Pseudocode', icon: Terminal, keywords: 'pseudocode algorithm' },
  { type: 'diagram', label: 'Diagram', icon: GitMerge, keywords: 'diagram visualize array stack queue tree graph sort' },
  { type: 'dfa', label: 'Automaton (DFA, NFA, PDA, TM)', icon: Waypoints, keywords: 'automaton automata toc theory of computation state diagram transition dfa deterministic finite regular language fsm state machine' },
  { type: 'nfa', label: 'NFA', icon: Waypoints, hidden: true, keywords: 'nfa nondeterministic finite automaton automata epsilon toc theory of computation state diagram regular' },
  { type: 'pda', label: 'Pushdown automaton', icon: Waypoints, hidden: true, keywords: 'pda pushdown automaton automata stack context-free cfg toc theory of computation state diagram' },
  { type: 'tm', label: 'Turing machine', icon: Waypoints, hidden: true, keywords: 'tm turing machine automaton automata tape decidable toc theory of computation state diagram' },
  { type: 'image', label: 'Image', icon: ImageIcon, keywords: 'image picture photo upload' },
  { type: 'webproject', label: 'Web App', icon: Box, keywords: 'web app html css js react project' },
  { type: 'dataset', label: 'Dataset (CSV)', icon: Database, keywords: 'dataset csv data table pandas ml machine learning spreadsheet' },
  { type: 'pipeline', label: 'CI/CD pipeline', icon: Workflow, keywords: 'ci cd pipeline github actions yaml workflow deploy devops build test' },
  { type: 'docker', label: 'Dockerfile', icon: Container, keywords: 'docker dockerfile container image devops build' },
  { type: 'kubernetes', label: 'Kubernetes', icon: Ship, keywords: 'kubernetes k8s kubectl deployment service pod yaml manifest cluster devops' },
  { type: 'terminal', label: 'Terminal', icon: SquareTerminal, keywords: 'terminal shell bash linux console command line cli sh run' },
  { type: 'formula', label: 'Formula', icon: Sigma, keywords: 'math formula equation latex fraction', run: (editor) => editor.chain().focus().insertMathBlock().run() },
  { type: 'inlineFormula', label: 'Inline formula', icon: Radical, keywords: 'math inline formula equation latex', run: (editor) => editor.chain().focus().insertInlineMath().run() },
];

const DOC_SAVE_DELAY = 800;
const BLOCK_SAVE_DELAY = 800;
// Embed rows no longer referenced by the doc are deleted on load, but only
// once they're this old — so an undo-able delete from the last few minutes,
// or a block a collaborator inserted whose doc save hasn't landed yet, is
// never cleaned up from under anyone.
const GC_MIN_AGE_MS = 10 * 60 * 1000;

// Text offset inside a textblock -> document position. Text nodes count the same
// in both; other inline nodes count their textContent in text and nodeSize in
// position. `end` picks the far side of a node when the offset sits on a border.
function textblockPos(block, blockPos, target, end) {
  let text = 0;
  let found = null;
  block.forEach((child, offset) => {
    if (found !== null) return;
    const len = child.isText ? child.text.length : child.textContent.length;
    const from = text;
    const to = text + len;
    if (child.isText) {
      if (target < to || (end && target === to)) found = blockPos + 1 + offset + (target - from);
    } else if (end ? target <= to && target > from : target < to || target === from && len === 0) {
      found = blockPos + 1 + offset + (end ? child.nodeSize : 0);
    }
    text = to;
  });
  return found ?? blockPos + 1 + block.content.size;
}

// The nth occurrence of `quote` across the doc's textblocks -> { from, to } | null.
function findQuote(doc, quote, nth = 0) {
  if (!doc || typeof quote !== 'string' || !quote) return null;
  let seen = 0;
  let result = null;
  doc.descendants((node, pos) => {
    if (result) return false;
    if (!node.isTextblock) return true;
    const text = node.textContent;
    let i = text.indexOf(quote);
    while (i !== -1) {
      if (seen === nth) { result = { from: textblockPos(node, pos, i, false), to: textblockPos(node, pos, i + quote.length, true) }; break; }
      seen += 1;
      i = text.indexOf(quote, i + quote.length);
    }
    return false;
  });
  return result;
}

export default function TiptapNoteBody({
  noteId,
  readOnly = true,
  publicMode = false,
  allNotes = [],
  onNavigateToNote,
  onSaveStatusChange,
  onOutlineChange,
  onActiveHeadingChange,
  apiRef,
  tutor = false,
}) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const [retryTick, setRetryTick] = useState(0);
  const [missingIds, setMissingIds] = useState(() => new Set());
  const [loadedTick, setLoadedTick] = useState(0);

  const store = useMemo(() => createBlockStore(), []);
  const loadedRef = useRef(false);
  const readOnlyRef = useRef(readOnly);
  const loadedRowsRef = useRef([]);
  const needsPersistRef = useRef(false);
  const gcDoneRef = useRef(false);

  const docTimerRef = useRef(null);
  const docInFlightRef = useRef(false);
  const lastSavedDocRef = useRef(null);
  const blockSavesRef = useRef(new Map()); // id -> { timer, updates }
  const blockInFlightRef = useRef(new Set());
  const errorRef = useRef(false);
  const reconcileTimerRef = useRef(null);
  const reconcilingRef = useRef(false);
  const reconcileAgainRef = useRef(false);
  const fetchedRef = useRef(new Map()); // id -> row | null (cross-note lookups)
  const editorRef = useRef(null);
  const scrollRef = useRef(null);
  const statusCbRef = useRef(onSaveStatusChange);
  const outlineCbRef = useRef(onOutlineChange);
  const activeCbRef = useRef(onActiveHeadingChange);
  const outlineRef = useRef([]);
  const outlineTimerRef = useRef(null);
  const pinnedActiveRef = useRef(null); // { index, until } after jumping from the outline

  useEffect(() => { readOnlyRef.current = readOnly; }, [readOnly]);
  useEffect(() => { statusCbRef.current = onSaveStatusChange; }, [onSaveStatusChange]);
  useEffect(() => { outlineCbRef.current = onOutlineChange; activeCbRef.current = onActiveHeadingChange; }, [onOutlineChange, onActiveHeadingChange]);

  // ── outline: the note's headings, and which one you're reading ──
  const reportActiveHeading = useCallback(() => {
    const editor = editorRef.current;
    const box = scrollRef.current;
    if (!editor || !box || !outlineRef.current.length) return;
    const rect = box.getBoundingClientRect();
    // At the very bottom the last headings can't reach the top: count any heading in view as read.
    const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 2;
    const line = atBottom ? rect.bottom - 40 : rect.top + 90;
    let active = 0;
    outlineRef.current.forEach((h, i) => {
      const dom = editor.view.nodeDOM(h.pos);
      if (dom instanceof HTMLElement && dom.getBoundingClientRect().top <= line) active = i;
    });
    if (pinnedActiveRef.current != null) {
      // a heading picked from the outline stays current until you scroll yourself
      if (Date.now() < pinnedActiveRef.current.until) active = pinnedActiveRef.current.index;
      else pinnedActiveRef.current = null;
    }
    activeCbRef.current?.(active);
  }, []);
  const refreshOutline = useCallback(() => {
    if (outlineTimerRef.current) clearTimeout(outlineTimerRef.current);
    outlineTimerRef.current = setTimeout(() => {
      const editor = editorRef.current;
      if (!editor) return;
      const items = [];
      editor.state.doc.forEach((node, pos) => {
        if (node.type.name === 'heading') items.push({ pos, level: node.attrs.level, text: node.textContent.trim() });
      });
      const same = items.length === outlineRef.current.length && items.every((h, i) => h.pos === outlineRef.current[i].pos && h.text === outlineRef.current[i].text && h.level === outlineRef.current[i].level);
      outlineRef.current = items;
      if (!same) outlineCbRef.current?.(items);
      reportActiveHeading();
    }, 150);
  }, [reportActiveHeading]);

  const reportStatus = useCallback(() => {
    const busy = !!docTimerRef.current || docInFlightRef.current || blockSavesRef.current.size > 0 || blockInFlightRef.current.size > 0;
    statusCbRef.current?.(errorRef.current && !busy ? 'error' : busy ? 'saving' : 'saved');
  }, []);

  // --- saving ---------------------------------------------------------------

  const saveDocNow = useCallback(async () => {
    if (docTimerRef.current) { clearTimeout(docTimerRef.current); docTimerRef.current = null; }
    const editor = editorRef.current;
    if (!editor || readOnlyRef.current || !loadedRef.current) { reportStatus(); return; }
    const doc = editor.getJSON();
    if (deepEqual(doc, lastSavedDocRef.current)) { reportStatus(); return; }
    docInFlightRef.current = true;
    reportStatus();
    try {
      await api.updateNoteDoc(noteId, doc);
      lastSavedDocRef.current = doc;
      errorRef.current = false;
      api.bumpStudyActivity().catch(() => {});
    } catch (err) {
      console.error('Doc save failed:', err);
      errorRef.current = true;
    } finally {
      docInFlightRef.current = false;
      reportStatus();
    }
  }, [noteId, reportStatus]);

  const flushBlock = useCallback(async (id) => {
    const pending = blockSavesRef.current.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    blockSavesRef.current.delete(id);
    blockInFlightRef.current.add(id);
    reportStatus();
    try {
      await api.updateBlock(id, pending.updates);
      errorRef.current = false;
    } catch (err) {
      console.error('Block save failed:', err);
      errorRef.current = true;
    } finally {
      blockInFlightRef.current.delete(id);
      reportStatus();
    }
  }, [reportStatus]);

  const onUpdateBlock = useCallback((id, updates) => {
    if (!store.patch(id, updates)) return;
    if (readOnlyRef.current) return; // view-only: local state (e.g. playback) only, never saved
    const existing = blockSavesRef.current.get(id);
    if (existing) clearTimeout(existing.timer);
    // Merge rather than replace: a language change followed by typing within
    // the debounce window used to drop the language change entirely.
    const merged = { ...(existing?.updates || {}), ...updates };
    const timer = setTimeout(() => flushBlock(id), BLOCK_SAVE_DELAY);
    blockSavesRef.current.set(id, { timer, updates: merged });
    reportStatus();
  }, [store, flushBlock, reportStatus]);

  // the terminal can list this note's blocks, run them, and save edits back
  const allNotesRef = useRef(allNotes);
  useEffect(() => { allNotesRef.current = allNotes; }, [allNotes]);
  useEffect(() => {
    if (readOnly) return undefined;
    return registerNote({
      noteId,
      title: () => allNotesRef.current.find((n) => n.id === noteId)?.title || 'Untitled',
      blocks: () => store.all(),
      updateBlock: onUpdateBlock,
    });
  }, [noteId, readOnly, store, onUpdateBlock]);

  const flushAll = useCallback(() => {
    if (docTimerRef.current) saveDocNow();
    Array.from(blockSavesRef.current.keys()).forEach((id) => flushBlock(id));
  }, [saveDocNow, flushBlock]);

  // --- embed reconciliation ----------------------------------------------
  // Keeps every embed node pointing at its own row in this note:
  //  - the same blockId twice (copy/paste inside the note) → the copy gets
  //    its own cloned row, so the two no longer edit/delete each other;
  //  - a blockId from another note (pasted across notes) → cloned into this
  //    note;
  //  - a blockId that doesn't exist at all → marked missing, shown as such
  //    instead of "Loading…" forever.

  const runReconcile = useCallback(async () => {
    const editor = editorRef.current;
    if (!editor || readOnlyRef.current || !loadedRef.current) return;
    if (reconcilingRef.current) { reconcileAgainRef.current = true; return; }
    reconcilingRef.current = true;
    const newlyMissing = new Set();
    try {
      for (let guard = 0; guard < 25; guard++) {
        const refs = collectEmbedRefs(editor.state.doc, EMBED_NODE_TYPES);
        const counts = new Map();
        refs.forEach((r) => counts.set(r.id, (counts.get(r.id) || 0) + 1));

        const problem = refs.find((r) => r.id && !newlyMissing.has(r.id) && (counts.get(r.id) > 1 || !store.has(r.id)));
        if (!problem) break;

        let source = store.get(problem.id);
        if (!source) {
          if (!fetchedRef.current.has(problem.id)) {
            try { fetchedRef.current.set(problem.id, await api.getBlock(problem.id)); }
            catch { fetchedRef.current.set(problem.id, null); }
          }
          source = fetchedRef.current.get(problem.id);
        }
        if (!source) { newlyMissing.add(problem.id); continue; }
        if (counts.get(problem.id) === 1 && source.note_id === noteId) { store.set(source); continue; }

        const clone = await api.createBlock(noteId, source.type, 0, source.content, source.language);
        store.set(clone);
        // Re-locate after the await — the doc may have changed meanwhile.
        const latest = collectEmbedRefs(editor.state.doc, EMBED_NODE_TYPES).filter((r) => r.id === problem.id);
        const target = latest[latest.length - 1];
        if (target) {
          editor.view.dispatch(editor.state.tr.setNodeMarkup(target.pos, undefined, { blockId: clone.id }));
        }
      }
    } catch (err) {
      console.error('Embed reconcile failed:', err);
    } finally {
      reconcilingRef.current = false;
      if (newlyMissing.size) {
        setMissingIds((prev) => new Set([...prev, ...newlyMissing]));
      }
      if (reconcileAgainRef.current) {
        reconcileAgainRef.current = false;
        runReconcileRef.current?.();
      }
    }
  }, [noteId, store]);

  // Self-reference through a ref (not the callback itself) so the rerun
  // doesn't make runReconcile depend on its own identity.
  const runReconcileRef = useRef(null);
  useEffect(() => { runReconcileRef.current = runReconcile; }, [runReconcile]);

  const scheduleReconcile = useCallback(() => {
    if (reconcileTimerRef.current) clearTimeout(reconcileTimerRef.current);
    reconcileTimerRef.current = setTimeout(() => {
      reconcileTimerRef.current = null;
      runReconcileRef.current?.();
    }, 250);
  }, []);

  // --- editor ----------------------------------------------------------------

  const insertBlock = useCallback(async (editor, type) => {
    if (readOnlyRef.current) return;
    const spec = NEW_BLOCK[type]();
    try {
      const row = await api.createBlock(noteId, spec.blockType || type, 0, spec.content, spec.language ?? null);
      store.set(row);
      // Pair the embed with an empty paragraph so the cursor lands in text
      // right after it — an atom node alone leaves nowhere to type.
      editor.chain().focus().insertContent([{ type: spec.node, attrs: { blockId: row.id } }, { type: 'paragraph' }]).run();
    } catch (err) {
      console.error('Failed to insert block:', err);
      errorRef.current = true;
      reportStatus();
    }
  }, [noteId, store, reportStatus]);

  const commands = useMemo(
    () => [
      ...COMMAND_DEFS.map((c) => ({ ...c, run: c.run || ((editor) => insertBlock(editor, c.type)) })),
      // not a block: opens the docked terminal (Ctrl+`) in this note's folder
      { type: 'terminalPanel', label: 'Terminal panel', icon: PanelBottomOpen, keywords: 'terminal panel dock shell bash console big open', run: () => sendToTerminal({ cwd: noteDir(currentNote()?.title() || 'untitled') }) },
    ],
    [insertBlock]
  );

  const slashCommandExtension = useMemo(() => createSlashCommandExtension(commands), [commands]);
  const noteLinkExtension = useMemo(() => createNoteLinkExtension(), []);

  const extensions = useMemo(
    () => [StarterKit, Underline, TextStyle, FontSize, TEXT_ALIGN, TrailingParagraph, CodeWords, MathInline, MathBlock, ...EMBED_EXTENSIONS, InternalLinkNode, ...TUTOR_EXTENSIONS, slashCommandExtension, noteLinkExtension],
    [slashCommandExtension, noteLinkExtension]
  );

  const editor = useEditor({
    extensions,
    editable: !readOnly,
    content: '',
    onUpdate: () => {
      refreshOutline();
      if (!loadedRef.current || readOnlyRef.current) return;
      if (docTimerRef.current) clearTimeout(docTimerRef.current);
      docTimerRef.current = setTimeout(() => saveDocNow(), DOC_SAVE_DELAY);
      reportStatus();
      scheduleReconcile();
    },
    editorProps: {
      attributes: {
        'aria-label': 'Note content',
        'aria-multiline': 'true',
        role: 'textbox',
      },
    },
  }, [noteId]);

  useEffect(() => { editorRef.current = editor; }, [editor]);

  // Whether the person has put the cursor in this note yet — the tutor inserts
  // its callouts there if so, at the end otherwise. One editor per note.
  const hadSelectionRef = useRef(false);
  useEffect(() => {
    hadSelectionRef.current = false;
    if (!editor) return undefined;
    const onFocus = () => { hadSelectionRef.current = true; };
    editor.on('focus', onFocus);
    return () => { editor.off('focus', onFocus); };
  }, [editor]);

  useEffect(() => {
    if (editor && editor.isEditable === readOnly) editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  useEffect(() => {
    if (editor) editor.commands.setNoteLinkNotes(allNotes);
  }, [editor, allNotes]);

  useImperativeHandle(apiRef, () => ({
    getDoc: () => editorRef.current?.getJSON() ?? null,
    getBlock: (id) => store.get(id),
    flush: flushAll,
    // Scroll a heading (by its doc position) to the top and put the cursor in it.
    scrollToHeading: (pos) => {
      const editor = editorRef.current;
      const box = scrollRef.current;
      const dom = editor?.view.nodeDOM(pos);
      if (!editor || !box || !(dom instanceof HTMLElement)) return;
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      const index = outlineRef.current.findIndex((h) => h.pos === pos);
      if (index >= 0) { pinnedActiveRef.current = { index, until: Date.now() + 1200 }; activeCbRef.current?.(index); }
      box.scrollTo({ top: dom.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop - 24, behavior: reduce ? 'auto' : 'smooth' });
      try { editor.chain().setTextSelection(pos + 1).run(); editor.view.focus(); } catch { /* position may have moved */ }
    },
  }), [store, flushAll]);

  // Selected note text rides along to the tutor panel.
  useEffect(() => {
    if (!editor || !tutor) return undefined;
    let timer = null;
    const onSel = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (editor.isDestroyed) return;
        const sel = editor.state.selection;
        if (sel.empty) { if (editor.isFocused) clearTutorSelection('text'); return; }
        if (sel.node) return; // a NodeSelection (an embed), not text
        const text = editor.state.doc.textBetween(sel.from, sel.to, '\n', ' ');
        if (!text.trim()) return;
        const flat = text.replace(/\s+/g, ' ').trim();
        setTutorSelection({ kind: 'text', text, label: `\u201c${flat.length > 32 ? `${flat.slice(0, 32).trimEnd()}\u2026` : flat}\u201d` });
      }, 150);
    };
    editor.on('selectionUpdate', onSel);
    return () => { clearTimeout(timer); editor.off('selectionUpdate', onSel); clearTutorSelection('text'); };
  }, [editor, tutor]);

  // The tutor: tell it which note is open, and where the note's text is on screen.
  // A layout effect, so it runs before the code blocks' passive effects report signals.
  useLayoutEffect(() => {
    if (!tutor || !noteId) return undefined;
    // Writes go through ordinary transactions, so onUpdate autosaves them.
    const writable = () => {
      const ed = editorRef.current;
      return ed && !ed.isDestroyed && ed.isEditable && !readOnlyRef.current && loadedRef.current ? ed : null;
    };
    const insertCallout = (json) => {
      const ed = writable();
      if (!ed || !json || json.type !== 'tutorCallout') return false;
      try {
        const { state } = ed;
        const attrs = normalizeCalloutAttrs({ createdAt: new Date().toISOString(), ...json.attrs });
        const node = state.schema.nodeFromJSON({ ...json, attrs });
        node.check();
        // After the top-level block holding the cursor (never inside a
        // paragraph, list or another callout); at the end if there's no cursor.
        let pos = state.doc.content.size;
        if (hadSelectionRef.current) {
          const { $to, to } = state.selection;
          pos = $to.depth >= 1 ? $to.after(1) : to;
        }
        ed.view.dispatch(state.tr.insert(pos, node).scrollIntoView());
        return true;
      } catch (err) {
        console.error('Tutor callout insert failed:', err);
        return false;
      }
    };
    const getLedger = () => readLedger({ attrs: editorRef.current?.state.doc.attrs });
    const setLedger = (ledger) => {
      const ed = writable();
      if (!ed || !('tutor' in ed.state.doc.attrs)) return false;
      const value = normalizeLedger(ledger);
      if (JSON.stringify(ed.state.doc.attrs.tutor) === JSON.stringify(value)) return true;
      ed.view.dispatch(ed.state.tr.setDocAttribute('tutor', value).setMeta('addToHistory', false));
      return true;
    };
    const unregisterNote = registerTutorNote({
      noteId,
      getDoc: () => editorRef.current?.getJSON() ?? null,
      scrollEl: () => scrollRef.current,
      insertCallout,
      getLedger,
      setLedger,
    });
    let cache = null; // { doc, quote, nth, range }
    const locate = (target) => {
      const view = editorRef.current?.view;
      if (!view || target?.kind !== 'text') return null;
      const doc = view.state.doc;
      const nth = target.nth ?? 0;
      if (!cache || cache.doc !== doc || cache.quote !== target.quote || cache.nth !== nth) {
        cache = { doc, quote: target.quote, nth, range: findQuote(doc, target.quote, nth) };
      }
      return cache.range ? { view, range: cache.range } : null;
    };
    const unregisterAnchor = registerAnchor('note', {
      resolve: (target) => {
        try {
          const hit = locate(target);
          const box = scrollRef.current;
          if (!hit || !box) return null;
          const { view, range } = hit;
          const a = view.domAtPos(range.from);
          const b = view.domAtPos(range.to);
          const r = document.createRange();
          r.setStart(a.node, a.offset);
          r.setEnd(b.node, b.offset);
          const rects = Array.from(r.getClientRects());
          if (!rects.length) return null;
          const left = Math.min(...rects.map((x) => x.left));
          const top = Math.min(...rects.map((x) => x.top));
          const right = Math.max(...rects.map((x) => x.right));
          const bottom = Math.max(...rects.map((x) => x.bottom));
          const rect = { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top };
          const bb = box.getBoundingClientRect();
          const visible = right > bb.left && left < bb.right && bottom > bb.top && top < bb.bottom;
          return { rect, visible };
        } catch { return null; }
      },
      reveal: (target) => {
        try {
          const hit = locate(target);
          const box = scrollRef.current;
          if (!hit || !box) return;
          let dom = hit.view.domAtPos(hit.range.from).node;
          if (!(dom instanceof HTMLElement)) dom = dom.parentElement;
          if (!dom) return;
          const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
          const offset = dom.getBoundingClientRect().top - box.getBoundingClientRect().top + box.scrollTop;
          box.scrollTo({ top: Math.max(0, offset - box.clientHeight / 3), behavior: reduce ? 'auto' : 'smooth' });
        } catch { /* the text may have moved */ }
      },
    });
    return () => { unregisterAnchor(); unregisterNote(); };
  }, [noteId, tutor]);

  // --- load ------------------------------------------------------------------

  useEffect(() => {
    if (!editor || !noteId) return;
    let cancelled = false;
    loadedRef.current = false;

    (async () => {
      try {
        const [meta, rows] = publicMode
          ? await Promise.all([api.getPublicNote(noteId), api.getPublicBlocks(noteId)])
          : await Promise.all([api.getNoteMeta(noteId), api.getBlocks(noteId)]);
        if (cancelled) return;

        store.replaceAll(rows || []);
        loadedRowsRef.current = rows || [];
        let doc = meta?.doc;
        if (isRealDoc(doc)) {
          lastSavedDocRef.current = doc;
        } else {
          // Still on the old flat-block model (created before the migration
          // ran): convert in place so nothing looks empty, and persist the
          // conversion the first time someone with edit access opens it.
          doc = buildDocFromBlocks(rows || []);
          needsPersistRef.current = (rows || []).length > 0;
        }
        editor.commands.setContent(doc);
        // setContent keeps the old doc's attrs — bring the saved ledger along.
        const attrsTr = restoreDocAttrsTr(editor.state, doc);
        if (attrsTr) editor.view.dispatch(attrsTr);
        refreshOutline();
        loadedRef.current = true;
        setLoadError(null);
        setLoadedTick((t) => t + 1);
      } catch (err) {
        console.error('Failed to load note:', err);
        if (!cancelled) setLoadError(err.message || 'Failed to load this note.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => { cancelled = true; };
  }, [editor, noteId, publicMode, store, retryTick, refreshOutline]);

  // First time the note is both loaded and editable: persist a legacy
  // conversion, reconcile embeds, and garbage-collect stale unreferenced rows.
  useEffect(() => {
    if (!loadedTick || readOnly || publicMode || gcDoneRef.current || !editor) return;
    gcDoneRef.current = true;

    if (needsPersistRef.current) {
      needsPersistRef.current = false;
      saveDocNow();
    }
    runReconcile();

    const referenced = new Set(collectEmbedRefs(editor.state.doc, EMBED_NODE_TYPES).map((r) => r.id));
    const now = Date.now();
    const stale = loadedRowsRef.current.filter((row) =>
      row.type !== 'text' &&
      !referenced.has(row.id) &&
      now - new Date(row.updated_at || row.created_at || 0).getTime() > GC_MIN_AGE_MS
    );
    stale.forEach(async (row) => {
      try {
        if (row.type === 'image' && row.content?.path) {
          await supabase.storage.from('note-images').remove([row.content.path]);
        }
        await api.deleteBlock(row.id);
        store.remove(row.id);
      } catch (err) {
        console.error('Cleanup of unused block failed:', err);
      }
    });
  }, [loadedTick, readOnly, publicMode, editor, saveDocNow, runReconcile, store]);

  // --- realtime collaboration ------------------------------------------------

  useEffect(() => {
    if (!editor || !noteId || publicMode) return;
    const channel = supabase
      .channel(`note-body-${noteId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'blocks', filter: `note_id=eq.${noteId}` }, (payload) => {
        if (payload.eventType === 'DELETE') {
          const id = payload.old?.id;
          if (!id) return;
          store.remove(id);
          setMissingIds((prev) => new Set(prev).add(id));
          return;
        }
        const row = payload.new;
        // Don't let an echo of our own save (or a stale remote version)
        // overwrite an edit still waiting to be saved.
        if (!row || blockSavesRef.current.has(row.id) || blockInFlightRef.current.has(row.id)) return;
        store.set(row);
      })
      .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'notes', filter: `id=eq.${noteId}` }, (payload) => {
        const remote = payload.new?.doc;
        if (!loadedRef.current || !isRealDoc(remote)) return;
        if (docTimerRef.current || docInFlightRef.current) return; // local edits pending — they win
        if (deepEqual(remote, lastSavedDocRef.current)) return; // echo of our own save
        if (deepEqual(remote, editor.getJSON())) { lastSavedDocRef.current = remote; return; }
        const { from, to } = editor.state.selection;
        editor.commands.setContent(remote, false);
        const attrsTr = restoreDocAttrsTr(editor.state, remote);
        if (attrsTr) editor.view.dispatch(attrsTr);
        lastSavedDocRef.current = remote;
        const size = editor.state.doc.content.size;
        try { editor.commands.setTextSelection({ from: Math.min(from, size), to: Math.min(to, size) }); } catch { /* selection may not map */ }
        scheduleReconcile();
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [editor, noteId, publicMode, store, scheduleReconcile]);

  // --- flush on leave ---------------------------------------------------

  useEffect(() => {
    window.addEventListener('beforeunload', flushAll);
    return () => {
      window.removeEventListener('beforeunload', flushAll);
      flushAll();
      if (reconcileTimerRef.current) clearTimeout(reconcileTimerRef.current);
      if (outlineTimerRef.current) clearTimeout(outlineTimerRef.current);
    };
  }, [flushAll]);

  const embedContext = useMemo(
    () => ({ store, readOnly, missingIds, onUpdateBlock, onNavigateToNote: onNavigateToNote || (() => {}) }),
    [store, readOnly, missingIds, onUpdateBlock, onNavigateToNote]
  );

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center gap-2 text-sm text-ink-muted">
        <Loader2 size={16} className="animate-spin" aria-hidden="true" /> Loading note…
      </div>
    );
  }

  if (loadError) {
    return (
      <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
        <p className="text-sm text-danger">Couldn't load this note: {loadError}</p>
        <p className="text-xs text-ink-muted">Your content hasn't been touched — this is a failed load, not empty content.</p>
        <button
          type="button"
          onClick={() => { setLoading(true); setRetryTick((t) => t + 1); }}
          className="rounded-md border border-primary/30 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20"
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <EmbedContext.Provider value={embedContext}>
      <div ref={scrollRef} onScroll={reportActiveHeading} className="relative z-10 min-h-0 flex-1 overflow-y-auto px-6 pb-24 pt-8 sm:pl-14 sm:pr-20">
        <div className="mx-auto max-w-3xl">
          {!readOnly && <FormatToolbar editor={editor} />}
          {!readOnly && <EditorToolbar editor={editor} commands={commands} />}
          <EditorContent editor={editor} className="note-prose" />
          {!readOnly && (
            <p className="mt-8 text-[11px] text-ink-muted">
              Type <kbd className="font-mono">/</kbd> to insert a block, <kbd className="font-mono">[[</kbd> to link a note, or select text to format it.
            </p>
          )}
        </div>
      </div>
    </EmbedContext.Provider>
  );
}
