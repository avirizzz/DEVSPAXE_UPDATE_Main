import { motion, useReducedMotion } from 'framer-motion';
import { DEBUG_STEPS } from '../../lib/tutor/debugScript';
import { escalateDebug, endDebug } from '../../lib/tutor/controller';
import { enter, mark, metaLine, prose, textLink, textLinkAccent } from './ui';

const STEP_NAMES = { expected: 'Expected', actual: 'Actual', log: 'Read the log', reproduce: 'Reproduce', narrow: 'Narrow down', root: 'Root cause' };

/** The scripted debug in progress, read like the tutor's latest message: step, question, and a way out. */
export default function DebugCard({ debug, aiOn }) {
  const reduced = useReducedMotion();
  const total = DEBUG_STEPS.length;
  const step = Math.min(total, Math.max(0, Number(debug.session?.step) || 0));
  const done = !!debug.done || step >= total;
  const current = DEBUG_STEPS[step];
  const canAsk = !!debug.canEscalate && aiOn;
  const askTitle = !aiOn ? 'Needs the AI, which is not connected' : !debug.canEscalate ? 'Available from step 4, once you have looked at the problem yourself' : 'Send your answers so far to the AI';

  return (
    <motion.section {...enter(reduced)} aria-label="Debugging session">
      <p className={metaLine}>
        <span aria-hidden="true" className={mark}>◆</span>
        <span className="font-medium text-ink-soft">Debug</span>
        <span aria-hidden="true">·</span>
        <span className="tabular-nums">{done ? 'Complete' : `Step ${step + 1} of ${total} · ${STEP_NAMES[current?.id] ?? current?.id ?? ''}`}</span>
      </p>
      <div role="status" aria-live="polite" className={`mt-1 ${prose}`}>
        {debug.question && <p className="whitespace-pre-wrap break-words">{debug.question}</p>}
        {debug.reask && !done && <p className="mt-1 text-[12.5px] text-ink-muted">Take your time — a few words in your own terms is enough.</p>}
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-1.5 text-xs text-ink-muted">
        <span aria-hidden="true" className="text-ink-muted/70">↳</span>
        {!done && <><span>Answer below</span><span aria-hidden="true">·</span></>}
        <button type="button" aria-disabled={!canAsk} title={askTitle} onClick={() => { if (canAsk) escalateDebug(); }} className={canAsk ? textLinkAccent : textLink}>
          Ask the AI
        </button>
        <span aria-hidden="true">·</span>
        <button type="button" onClick={() => endDebug()} className={textLink}>End</button>
      </div>
    </motion.section>
  );
}
