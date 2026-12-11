import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';
import { useTutorState, closeTutor, selectPanelVisible } from '../../lib/tutor/bus';
import { canShowSolution, handleUserText, refreshAiStatus, runSkill } from '../../lib/tutor/controller';
import TutorStatusBar from './TutorStatusBar';
import LadderMeter from './LadderMeter';
import TutorMessage from './TutorMessage';
import DebugCard from './DebugCard';
import QuizCard from './QuizCard';
import TutorComposer from './TutorComposer';
import { EASE, enter, iconBtn, isLevel, mark, textLinkAccent } from './ui';

const LADDER_KINDS = new Set(['hint', 'design', 'review']);
// messages that are not a reply in prose: no typing, no reply actions
const AGENT_KINDS = new Set(['actions', 'confirm', 'divider']);

const STARTERS = {
  tutor: {
    intro: 'Let’s work it out together. I’ll ask before I tell, and give more help only when you want it. Type /examiner or /reviewer to change how I answer, and /tutor to come back.',
    actions: [
      { id: 'error', label: 'Explain my error' },
      { id: 'test', label: 'Why is a test failing?' },
      { id: 'hint', label: 'Give me a hint' },
      { id: 'debug', label: 'Debug with me' },
      { id: 'quiz', label: 'Quiz me on this note' },
    ],
  },
  examiner: {
    intro: 'Tell me what you’re building. I’ll probe the requirements, trade-offs and edge cases, like an interviewer would.',
    actions: [
      { id: 'compose', label: 'Describe what you’re building' },
      { id: 'design', label: 'Examine the design in this note' },
    ],
  },
  reviewer: {
    intro: 'I’ll read your code like a reviewer and point at what to improve. You do the rewriting.',
    actions: [{ id: 'review', label: 'Review my latest code block' }],
  },
};

const APP_STARTER = {
  intro: 'No note open. I can still find, create and check on your notes.',
  actions: [
    { id: 'due', label: 'What’s due?' },
    { id: 'new', label: 'New note about…', fill: 'New note about ' },
    { id: 'open', label: 'Open…', fill: 'Open ' },
  ],
};

function EmptyState({ starter, onAction, reduced, k }) {
  return (
    <motion.div key={k} {...enter(reduced)} className="pt-1">
      <p className="flex gap-2 text-sm leading-[1.65] text-ink-soft [text-wrap:pretty]">
        <span aria-hidden="true" className={`${mark} pt-[0.45rem]`}>◆</span>
        {starter.intro}
      </p>
      <ul className="mt-3 space-y-1.5 pl-4">
        {starter.actions.map((a, i) => (
          <motion.li key={a.id} {...enter(reduced, 0.08 + i * 0.04)}>
            <button type="button" onClick={() => onAction(a)} className={`${textLinkAccent} group/start text-[13px]`}>
              <span aria-hidden="true" className="inline-block transition-transform duration-200 ease-axis group-hover/start:translate-x-0.5">→</span> {a.label}
            </button>
          </motion.li>
        ))}
      </ul>
    </motion.div>
  );
}

function announceText(m) {
  if (!m) return '';
  if (m.kind === 'confirm') return m.preview?.title ? `Needs your OK: ${m.preview.title}` : '';
  if (m.kind === 'actions') return (m.chips ?? []).map((c) => c.label).filter(Boolean).join('. ');
  return m.text || m.result?.title || '';
}

// Mounted only while the panel is open, so "what was already there" means "when it opened".
function PanelBody({ state, noteId, addToReview, canReview }) {
  const { messages, overlay, quiz, session } = state;
  const available = !!state.available;
  const reduced = useReducedMotion();
  const listRef = useRef(null);
  const inputId = useId();
  const [seen] = useState(() => new Set(messages.filter((m) => !m.pending).map((m) => m.id)));
  const [prefill, setPrefill] = useState(null);

  const mode = session?.mode ?? 'tutor';
  const ai = session?.ai ?? {};
  const aiOn = ai.connected !== false;
  const debug = available && session?.debug?.session ? session.debug : null;
  const solutionReady = canShowSolution();

  useEffect(() => { refreshAiStatus(); }, []);
  // the first time it lands at the bottom; after that it glides there
  const landed = useRef(false);
  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (landed.current && !reduced && typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    else el.scrollTop = el.scrollHeight;
    landed.current = true;
  }, [messages, quiz, debug, reduced]);

  let newestAi = null;
  let ladderTip = null;
  let lastReply = null; // anything the tutor said, for the live region
  let latestProse = null; // the newest reply in prose, whose actions stay in view
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.role !== 'tutor' || m.pending) continue;
    if (!lastReply) lastReply = m;
    if (AGENT_KINDS.has(m.kind)) continue;
    if (!latestProse) latestProse = m;
    if (!newestAi && m.source === 'ai' && !m.error) newestAi = m;
    if (!ladderTip && !m.error && isLevel(m.level) && m.problemId === session?.problemId && LADDER_KINDS.has(m.kind)) ladderTip = m;
    if (latestProse && newestAi && ladderTip) break;
  }
  const announce = lastReply && !seen.has(lastReply.id) ? announceText(lastReply) : '';

  const starter = available ? STARTERS[mode] ?? STARTERS.tutor : APP_STARTER;
  const onStarter = (a) => {
    if (a.fill) setPrefill((p) => ({ text: a.fill, key: (p?.key ?? 0) + 1 }));
    else if (a.id === 'compose') document.getElementById(inputId)?.focus();
    else if (a.id === 'due') handleUserText('/due');
    else runSkill(a.id);
  };

  return (
    <>
      <header className="shrink-0 space-y-2 px-4 pb-2 pt-3">
        <div className="flex items-center gap-3">
          <h2 className="text-sm font-semibold tracking-[-0.01em] text-ink">Spaxe AI</h2>
          {available && state.app?.noteTitle && (
            <span className="min-w-0 truncate text-[11px] text-ink-muted" title={state.app.noteTitle}>{state.app.noteTitle}</span>
          )}
          <button type="button" onClick={closeTutor} aria-label="Close Spaxe AI" title="Close" className={`${iconBtn} -mr-1.5 ml-auto`}>
            <X size={16} aria-hidden="true" />
          </button>
        </div>
        {available && session?.problemId && <LadderMeter session={session} />}
        <TutorStatusBar ai={ai} />
      </header>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-4 pt-3">
        {messages.length === 0 && !quiz && !debug ? (
          <EmptyState k={available ? mode : 'app'} starter={starter} reduced={reduced} onAction={onStarter} />
        ) : (
          <ul className="space-y-5">
            {messages.map((m, i) => (
              <TutorMessage
                key={m.id}
                // what was there on opening settles in order, last few only; a new reply follows a beat after the question
                delay={seen.has(m.id) ? Math.max(0, 5 - (messages.length - 1 - i)) * 0.035 : m.role === 'tutor' ? 0.08 : 0}
                msg={m}
                overlay={overlay}
                typed={!reduced && m.id === newestAi?.id && !seen.has(m.id)}
                ladderTip={m.id === ladderTip?.id}
                solutionReady={solutionReady}
                aiOn={aiOn}
                fallback={m.id === newestAi?.id && !!ai.fallback}
                reduced={reduced}
                latest={m.id === latestProse?.id}
                available={available}
              />
            ))}
          </ul>
        )}
        {debug && <div className="mt-5"><DebugCard debug={debug} aiOn={aiOn} /></div>}
        {quiz && <div className="mt-5"><QuizCard quiz={quiz} noteId={noteId} addToReview={addToReview} canReview={canReview} /></div>}
      </div>
      <div aria-live="polite" className="sr-only">{announce}</div>

      <TutorComposer debugActive={!!debug && !debug.done} inputId={inputId} prefill={prefill} available={available} agent={state.agent} />
    </>
  );
}

export default function TutorPanel({ noteId, addToReview, canReview }) {
  const state = useTutorState();
  // with no note on screen the panel still opens once the app has registered (agent work)
  const visible = selectPanelVisible(state);
  return (
    <AnimatePresence>
      {visible && (
    <motion.aside
      key="spaxe-ai"
      aria-label="Spaxe AI"
      initial={{ opacity: 0, x: 16 }}
      animate={{ opacity: 1, x: 0, transition: { duration: 0.26, ease: EASE } }}
      exit={{ opacity: 0, x: 16, transition: { duration: 0.14, ease: 'easeIn' } }}
      className={`fixed inset-y-0 right-0 z-40 flex w-[min(22rem,100vw)] flex-col border-l border-divider bg-paper shadow-xl lg:static lg:z-auto lg:w-80 lg:shrink-0 lg:shadow-none ${state.overlay ? 'max-lg:hidden' : ''}`}
    >
      <PanelBody state={state} noteId={noteId} addToReview={addToReview} canReview={canReview} />
    </motion.aside>
      )}
    </AnimatePresence>
  );
}
