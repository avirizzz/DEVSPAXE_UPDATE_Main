import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Check, X } from 'lucide-react';
import * as api from '../lib/api';
import { loadDsa, loadSysDesign, pickToday, startDsa, answerSys, markDone } from '../lib/challenges';
import { EASE, POP, POP_EXIT, UNFOLD, rise } from './motionPresets';

const LETTERS = 'ABCD';

/** Today's DSA problem and system-design question, until they're done. */
export default function DailyChallenges({ subjects = [], notebooks = [], onSelectNote, onTreeChanged, className = '', style }) {
  const [state, setState] = useState(null); // { dsa, sys, dsaRow, sysRow, today } once loaded
  const [error, setError] = useState('');
  const [picked, setPicked] = useState(null); // { choice, correct } for the sys card this session
  const busy = useRef(false);
  const [working, setWorking] = useState(false);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const [dsaItems, sysItems, log] = await Promise.all([loadDsa(), loadSysDesign(), api.getChallengeLog()]);
        const today = api.localDay();
        const dsa = pickToday(log, today, dsaItems, 'dsa');
        const sys = pickToday(log, today, sysItems, 'sys');
        const rowOf = (kind, item) => (item ? log.find((r) => r.day === today && r.kind === kind && r.challenge_id === item.id) || null : null);
        const next = { today, dsa, sys, dsaTotal: dsaItems.length, dsaRow: rowOf('dsa', dsa), sysRow: rowOf('sys', sys) };
        // remember what was served today, so skipping a day doesn't skip the roadmap
        const serve = (kind, item, row) => (item && !row ? api.saveChallenge({ day: today, kind, challenge_id: item.id, status: 'served' }).then((r) => r, () => null) : Promise.resolve(row));
        [next.dsaRow, next.sysRow] = await Promise.all([serve('dsa', dsa, next.dsaRow), serve('sys', sys, next.sysRow)]);
        if (live) setState(next);
      } catch (e) {
        console.error('Daily challenges failed to load:', e);
        if (live) setState(false);
      }
    })();
    return () => { live = false; };
  }, []);

  // one action at a time: a double click must not create two notes
  const run = useCallback(async (fn) => {
    if (busy.current) return;
    busy.current = true;
    setWorking(true);
    setError('');
    try { await fn(); } catch (e) {
      console.error(e);
      setError('Something went wrong. Please try again.');
    } finally { busy.current = false; setWorking(false); }
  }, []);

  if (!state) return null;
  const { today, dsa, sys, dsaRow, sysRow } = state;
  const dsaOpen = dsa && dsaRow?.status !== 'done';
  const sysAnswered = picked || (sysRow?.status === 'done' ? { choice: sysRow.answer, correct: sysRow.correct } : null);
  const sysOpen = sys && (picked || sysRow?.status !== 'done');
  if (!dsa && !sys) return null;

  const onStart = () => run(async () => {
    const note = await startDsa(api, { subjects, notebooks, row: dsaRow }, dsa, today);
    if (note.treeChanged) onTreeChanged?.();
    setState((s) => ({ ...s, dsaRow: { ...(s.dsaRow || {}), day: today, kind: 'dsa', challenge_id: dsa.id, status: 'started', note_id: note.id } }));
    onSelectNote?.(note.id, note.notebook_id);
  });
  const onDone = () => run(async () => {
    await markDone(api, dsaRow);
    setState((s) => ({ ...s, dsaRow: { ...s.dsaRow, status: 'done' } }));
  });
  const onAnswer = (choice) => run(async () => {
    if (sysAnswered) return;
    setPicked({ choice, correct: choice === sys.answer });
    try {
      const res = await answerSys(api, { subjects, notebooks }, sys, choice, today);
      if (res.treeChanged) onTreeChanged?.();
    } catch (e) { setPicked(null); throw e; }
  });

  const doneLine = (
    <span className="inline-flex items-center gap-2 text-[13px] text-ink-soft">
      <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent text-accent-ink"><Check size={10} strokeWidth={3} aria-hidden="true" /></span>
      All done for today.
    </span>
  );

  // nothing left open: one calm line instead of the cards
  if (!dsaOpen && !sysOpen) {
    return (
      <motion.section {...rise(1)} aria-labelledby="challenges-heading" className={`mt-14 flex flex-wrap items-center justify-between gap-3 border-t border-divider pt-8 ${className}`} style={style}>
        <h2 id="challenges-heading" className="label">Today&apos;s challenges</h2>
        {doneLine}
      </motion.section>
    );
  }

  const started = dsaRow?.status === 'started';
  const openCount = (dsaOpen ? 1 : 0) + (sys && !sysAnswered ? 1 : 0);
  const day = dsa ? dsa.order + 1 : 0;
  const total = Math.max(state.dsaTotal || 0, day);

  return (
    <motion.section {...rise(1)} aria-labelledby="challenges-heading" className={`mt-14 border-t border-divider pt-8 ${className}`} style={style}>
      <div className="mb-6 flex items-baseline justify-between gap-4">
        <h2 id="challenges-heading" className="label">Today&apos;s challenges</h2>
        <p className="mono text-[12px] text-ink-muted" aria-hidden="true">{openCount === 0 ? 'done' : `${openCount} to go`}</p>
      </div>
      <div className="relative grid grid-cols-1 gap-6">
        <AnimatePresence mode="popLayout">
          {dsaOpen && (
            <motion.article
              key="dsa"
              layout="position"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.55, ease: EASE, delay: 0.12 } }}
              exit={{ opacity: 0, scale: 0.98, transition: POP_EXIT }}
              className="group/card relative grid grid-cols-1 gap-8 border border-divider bg-surface p-6 transition-colors duration-200 ease-axis hover:border-divider-strong lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] lg:gap-0"
            >
              <div className="flex min-w-0 flex-col lg:pr-8">
              {/* the roadmap: how far along the whole set today sits */}
              <div className="flex items-baseline justify-between gap-3">
                <p className="label">
                  <span className="!text-ink">Day {day}</span>{total > 0 && <> of {total}</>}
                </p>
                <p className="mono text-[11px] text-ink-muted" aria-hidden="true">{total > 0 ? `${Math.max(1, Math.round((day / total) * 100))}%` : ''}</p>
              </div>
              <div className="mt-2.5 h-[3px] w-full overflow-hidden bg-divider" aria-hidden="true">
                <motion.div
                  className="h-full w-full origin-left bg-accent"
                  initial={{ scaleX: 0 }}
                  animate={{ scaleX: total > 0 ? Math.max(day / total, 0.012) : 0 }}
                  transition={{ duration: 1.1, ease: EASE, delay: 0.45 }}
                />
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <span className="label inline-flex items-center border border-divider px-2 py-1">{dsa.pattern}</span>
                <Difficulty value={dsa.difficulty} />
              </div>
              <h3 className="display mt-4 text-[clamp(1.4rem,2.2vw,1.75rem)] leading-tight text-ink" style={{ fontWeight: 620 }}>{dsa.title}</h3>
              <p className="mt-3 line-clamp-4 text-sm leading-relaxed text-ink-soft">{String(dsa.description || '').replace(/`/g, '')}</p>
              <div className="flex flex-wrap items-center gap-4 pt-5">
                <motion.button
                  type="button"
                  onClick={onStart}
                  disabled={working}
                  whileTap={{ scale: 0.97 }}
                  transition={POP}
                  className="label group inline-flex items-center gap-2 bg-accent px-4 py-2.5 !text-accent-ink transition-opacity duration-150 ease-axis hover:opacity-90 disabled:opacity-50"
                >
                  {started ? 'Continue' : 'Start'}
                  <ArrowRight size={13} aria-hidden="true" className="transition-transform duration-200 ease-axis group-hover:translate-x-1" />
                </motion.button>
                {started && (
                  <motion.button
                    type="button"
                    onClick={onDone}
                    disabled={working}
                    whileTap={{ scale: 0.97 }}
                    transition={POP}
                    className="label inline-flex items-center gap-1.5 border border-divider-strong px-3 py-2.5 !text-ink transition-colors duration-150 ease-axis hover:border-ink disabled:opacity-50"
                  >
                    <Check size={12} aria-hidden="true" />Mark done
                  </motion.button>
                )}
              </div>
              </div>
              <DsaPreview item={dsa} />
            </motion.article>
          )}
          {sysOpen && (
            <motion.article
              key="sys"
              layout="position"
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0, transition: { duration: 0.55, ease: EASE, delay: 0.22 } }}
              exit={{ opacity: 0, scale: 0.98, transition: POP_EXIT }}
              className="flex flex-col border border-divider bg-surface p-6 transition-colors duration-200 ease-axis hover:border-divider-strong"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="label inline-flex items-center border border-divider px-2 py-1">{sys.category}</span>
                <Difficulty value={sys.difficulty} />
              </div>
              <h3 className="mt-4 text-[1.05rem] font-medium leading-snug text-ink">{sys.question}</h3>
              <ul className="mt-5 grid gap-3 sm:grid-cols-2">
                {sys.options.map((opt, i) => {
                  const isAnswer = sysAnswered && i === sys.answer;
                  const isWrongPick = sysAnswered && i === sysAnswered.choice && !sysAnswered.correct;
                  const tone = isAnswer
                    ? 'border-accent bg-accent-wash text-ink'
                    : isWrongPick
                      ? 'border-danger bg-danger-wash text-ink-muted'
                      : sysAnswered
                        ? 'border-divider text-ink-muted opacity-60'
                        : 'border-divider text-ink-soft hover:border-divider-strong hover:bg-paper hover:text-ink';
                  const key = isAnswer
                    ? 'border-accent bg-accent text-accent-ink'
                    : isWrongPick
                      ? 'border-danger text-danger'
                      : sysAnswered
                        ? 'border-divider text-ink-muted'
                        : 'border-divider-strong text-ink-soft group-hover:border-accent group-hover:text-accent';
                  return (
                    <li key={i} className="h-full">
                      <motion.button
                        type="button"
                        onClick={() => onAnswer(i)}
                        disabled={working || !!sysAnswered}
                        aria-pressed={sysAnswered?.choice === i}
                        animate={isWrongPick ? { x: [0, -5, 4, -3, 2, 0] } : { x: 0 }}
                        whileTap={sysAnswered ? undefined : { scale: 0.985 }}
                        transition={isWrongPick ? { duration: 0.38, ease: 'easeOut' } : POP}
                        className={`group flex h-full w-full items-start gap-3 border px-3.5 py-3 text-left text-sm transition-colors duration-200 ease-axis ${tone}`}
                      >
                        <span className={`mono inline-flex h-6 w-6 shrink-0 items-center justify-center border text-[11px] transition-colors duration-200 ease-axis ${key}`}>{LETTERS[i]}</span>
                        <span className={`min-w-0 flex-1 leading-snug pt-[2px] ${isWrongPick ? 'line-through' : ''}`}>
                          {opt}
                          {isAnswer && <span className="sr-only"> (correct answer)</span>}
                          {isWrongPick && <span className="sr-only"> (your answer, incorrect)</span>}
                        </span>
                        {isAnswer && (
                          <motion.span aria-hidden="true" className="mt-[3px] shrink-0 text-accent" initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} transition={{ type: 'spring', stiffness: 520, damping: 22, delay: 0.08 }}>
                            <Check size={15} strokeWidth={2.5} />
                          </motion.span>
                        )}
                        {isWrongPick && (
                          <motion.span aria-hidden="true" className="mt-[3px] shrink-0 text-danger" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={POP}>
                            <X size={15} strokeWidth={2.5} />
                          </motion.span>
                        )}
                      </motion.button>
                    </li>
                  );
                })}
              </ul>
              <AnimatePresence initial={false}>
                {sysAnswered && (
                  <motion.div key="result" {...UNFOLD} className="overflow-hidden text-sm" role="status">
                    <div className="mt-5 border-t border-divider pt-4">
                      <p className={`label flex items-center gap-2 ${sysAnswered.correct ? '!text-accent' : '!text-ink'}`}>
                        {sysAnswered.correct && (
                          <span className="relative inline-flex h-4 w-4 items-center justify-center" aria-hidden="true">
                            <motion.span className="absolute inset-0 rounded-full border border-accent" initial={{ scale: 1, opacity: 0.7 }} animate={{ scale: 2.6, opacity: 0 }} transition={{ duration: 0.8, ease: 'easeOut', delay: 0.2 }} />
                            <motion.span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-accent text-accent-ink" initial={{ scale: 0 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 480, damping: 18, delay: 0.15 }}>
                              <Check size={10} strokeWidth={3} />
                            </motion.span>
                          </span>
                        )}
                        {sysAnswered.correct ? 'Correct' : 'Not quite'}
                      </p>
                      <p className="mt-2 leading-relaxed text-ink-soft">{sys.explanation}</p>
                      {!dsaOpen && <p className="mt-4">{doneLine}</p>}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
            </motion.article>
          )}
        </AnimatePresence>
      </div>
      {error && <p role="alert" className="mt-3 text-xs text-ink-muted">{error}</p>}
    </motion.section>
  );
}

const LEVELS = { easy: 1, medium: 2, hard: 3 };
const LEVEL_TONE = ['!text-ink-muted', '!text-ink-soft', '!text-accent', '!text-danger'];

/** Difficulty as a word, a three-step meter and a tone: never colour alone. */
function Difficulty({ value }) {
  if (!value) return null;
  const level = LEVELS[String(value).toLowerCase()] || 0;
  return (
    <span className={`label inline-flex items-center gap-2 border border-divider px-2 py-1 ${LEVEL_TONE[level]}`}>
      {level > 0 && (
        <span className="flex items-end gap-[2px]" aria-hidden="true">
          {[1, 2, 3].map((n) => (
            <span key={n} className={`block w-[3px] ${n <= level ? 'bg-current' : 'bg-divider-strong'}`} style={{ height: 3 + n * 3 }} />
          ))}
        </span>
      )}
      {value}
    </span>
  );
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s);

const fmt = (v) => {
  let t;
  try { t = JSON.stringify(v); } catch { t = String(v); }
  return clip(t === undefined ? 'undefined' : t, 120);
};

/** A worked example, the size of the test set and the languages: what the problem looks like before opening it. */
function DsaPreview({ item }) {
  const ex = item.examples?.[0] || item.tests?.[0];
  const params = ex?.in && typeof ex.in === 'object' ? Object.entries(ex.in) : [];
  const tests = item.tests?.length || 0;
  const cons = item.constraints?.length || 0;
  return (
    <div className="flex min-w-0 flex-col border-t border-divider pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
      <div className="flex h-full flex-col border border-divider bg-paper p-4">
        <p className="label">Example</p>
        {ex && (
          <div className="mono mt-3 min-w-0 space-y-1.5 mb-5 text-[12.5px] leading-relaxed text-ink-soft">
            {params.map(([k, v]) => (
              <p key={k} className="break-all"><span className="text-ink-muted">{k} = </span><span className="text-ink">{fmt(v)}</span></p>
            ))}
            <p className="break-all"><span className="text-accent">→ </span><span className="text-ink">{fmt(ex.out)}</span></p>
          </div>
        )}
        <p className="label mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-divider pt-3 [&>*+*]:before:mr-3 [&>*+*]:before:text-divider-strong [&>*+*]:before:content-['/']">
          {tests > 0 && <span>{tests} tests</span>}
          {cons > 0 && <span>{cons} {cons === 1 ? 'constraint' : 'constraints'}</span>}
          <span>Python · C++ · Java · JS</span>
        </p>
      </div>
    </div>
  );
}
