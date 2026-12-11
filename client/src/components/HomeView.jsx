import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import { EASE, SLIDE, UNFOLD, UNMASK, rise } from './motionPresets';
import { useDialog } from './dialogContext';
import { ArrowRight, Plus, Pin, Flame, Network, Vault, FilePlus, ChevronDown, BookOpen, ReceiptText } from 'lucide-react';
import * as api from '../lib/api';
import Receipt from './receipts/Receipt';
import DailyChallenges from './DailyChallenges';
import ReceiptRegister from './receipts/ReceiptRegister';
import { getReceipts, receiptsSynced, totalMinutes, formatMinutes, onDisplay, tauntFor, DISPLAY_HOURS } from '../lib/receipts';

/* ---------------------------------------------------------------------------
   The home sheet is a specimen sheet — and a study desk.

   The hero is still the student's own most recent thought, at display
   scale. Around it: what keeps a study habit going — a streak and the last
   eighteen weeks of work, the notes that are due for another look, a
   one-line capture box, and pinned notes.

   The subject grid uses the weight axis to do real work: a subject's name is
   set heavier the more is actually in it, so workload is legible as
   typographic weight rather than as another badge.
   --------------------------------------------------------------------------- */

function relativeTime(iso) {
  if (!iso) return '—';
  const then = new Date(iso).getTime();
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

/** Maps a count onto the Recursive weight axis. Volume becomes weight. */
function weightFor(count, max) {
  if (!max || max <= 0) return 400;
  const t = Math.min(count / max, 1);
  return Math.round(340 + t * 520); // 340 → 860
}

function greeting() {
  const h = new Date().getHours();
  return h < 5 ? 'Up late' : h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
}

const WEEKS = 18;
const dayKey = (d) => api.localDay(d);

/** Days studied → { cells (oldest first, by week column), streak, activeDays, thisWeek }. */
function buildActivity(counts) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  // the chart ends with the current week (Sunday-first columns)
  const end = new Date(today);
  end.setDate(end.getDate() + (6 - end.getDay()));
  const start = new Date(end);
  start.setDate(start.getDate() - WEEKS * 7 + 1);
  const cells = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const k = dayKey(d);
    cells.push({ key: k, date: new Date(d), count: counts[k] || 0, future: d > today });
  }
  let streak = 0;
  const cursor = new Date(today);
  if (!counts[dayKey(cursor)]) cursor.setDate(cursor.getDate() - 1); // today not started yet still counts the run
  while (counts[dayKey(cursor)]) { streak += 1; cursor.setDate(cursor.getDate() - 1); }
  const weekStart = new Date(today);
  weekStart.setDate(weekStart.getDate() - today.getDay());
  const thisWeek = cells.filter((c) => c.date >= weekStart && !c.future && c.count > 0).length;
  const activeDays = cells.filter((c) => c.count > 0).length;
  return { cells, streak, thisWeek, activeDays };
}

function ActivityChart({ cells, estimated }) {
  const max = Math.max(1, ...cells.map((c) => c.count));
  const level = (n) => (n === 0 ? 0 : n <= max * 0.25 ? 1 : n <= max * 0.5 ? 2 : n <= max * 0.75 ? 3 : 4);
  const total = cells.reduce((a, c) => a + c.count, 0);
  const columns = [];
  for (let i = 0; i < cells.length; i += 7) columns.push(cells.slice(i, i + 7));
  const opacity = [0, 0.3, 0.5, 0.75, 1];
  return (
    <div>
      <div
        role="img"
        aria-label={`${estimated ? 'Notes edited' : 'Study activity'} over the last ${WEEKS} weeks: ${total} ${estimated ? 'note edits' : 'editing sessions'} on ${cells.filter((c) => c.count).length} days.`}
        className="flex gap-[3px] overflow-hidden"
      >
        {columns.map((col, i) => (
          <motion.div
            key={i}
            className="flex flex-col gap-[3px]"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, ease: EASE, delay: 0.5 + i * 0.028 }}
          >
            {col.map((c) => (
              <span
                key={c.key}
                title={c.future ? '' : `${c.date.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })}: ${c.count ? `${c.count} ${estimated ? 'note' : 'session'}${c.count === 1 ? '' : 's'}` : 'nothing'}`}
                className="block h-[11px] w-[11px] rounded-[2px] transition-transform duration-150 ease-axis hover:scale-[1.35]"
                style={{
                  background: c.future ? 'transparent' : c.count ? 'var(--accent)' : 'var(--divider)',
                  opacity: c.future ? 0 : c.count ? opacity[level(c.count)] : 1,
                }}
              />
            ))}
          </motion.div>
        ))}
      </div>
      <div className="mt-2 flex items-center gap-1.5 text-[11px] text-ink-muted" aria-hidden="true">
        Less
        {[0, 1, 2, 3, 4].map((l) => (
          <span key={l} className="block h-[9px] w-[9px] rounded-[2px]" style={{ background: l ? 'var(--accent)' : 'var(--divider)', opacity: l ? opacity[l] : 1 }} />
        ))}
        More
      </div>
    </div>
  );
}

/** A number that counts up to its value when it arrives, and again when it changes. */
function CountUp({ value, className, style }) {
  const reduce = useReducedMotion();
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => Math.round(v));
  useEffect(() => {
    if (reduce) { mv.set(value); return undefined; }
    const controls = animate(mv, value, { duration: Math.min(1.3, 0.5 + value * 0.03), ease: EASE, delay: 0.3 });
    return () => controls.stop();
  }, [value, reduce, mv]);
  return <motion.span className={className} style={style}>{text}</motion.span>;
}

export default function HomeView({
  subjects = [],
  notebooks = [],
  session,
  onSelectSubject,
  onCreateSubject,
  onRenameSubject,
  onDeleteSubject,
  onSelectNote,
  onCreateNote,
  allNotes = [],
  noteActions = {},
  onOpenGraph,
  onOpenVault,
  onCreateNotebook,
  registerOpen = false,
  onRegisterOpenChange,
  onReceiptPrinted,
  onTreeChanged,
}) {
  const setRegisterOpen = (v) => onRegisterOpenChange?.(v);
  const { confirmAsync, promptAsync } = useDialog();
  const [recentNotes, setRecentNotes] = useState([]);
  const [activity, setActivity] = useState(null); // [{day, edits}] or null when not tracked yet
  const [loading, setLoading] = useState(true);
  const [density, setDensity] = useState(3); // 2–5 columns, the sheet's axis control
  const [receipts, setReceipts] = useState([]);
  const [receiptsInAccount, setReceiptsInAccount] = useState(true);
  const [openSubject, setOpenSubject] = useState(null); // subject id, or '~none' for uncategorised, shown below the grid
  const [now, setNow] = useState(() => Date.now()); // the receipt on display is judged as of now

  const userName =
    session?.user?.user_metadata?.username ||
    session?.user?.email?.split('@')[0] ||
    'there';

  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getRecentNotes(7), api.getStudyActivity(WEEKS * 7 + 7), getReceipts().catch(() => []), receiptsSynced().catch(() => false)])
      .then(([recent, act, slips, synced]) => {
        if (cancelled) return;
        setRecentNotes(recent);
        setActivity(act);
        setReceipts(slips);
        setReceiptsInAccount(synced);
      })
      .catch((err) => console.error('HomeView fetch error:', err))
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [notebooks, allNotes.length]);

  const noteCounts = useMemo(() => {
    const counts = {};
    allNotes.forEach((n) => { counts[n.notebook_id] = (counts[n.notebook_id] || 0) + 1; });
    return counts;
  }, [allNotes]);

  /** Notes per subject, routed through each subject's notebooks. */
  const subjectVolume = useMemo(() => {
    const vol = {};
    subjects.forEach((s) => { vol[s.id] = 0; });
    notebooks.forEach((nb) => {
      if (nb.subject_id && vol[nb.subject_id] != null) {
        vol[nb.subject_id] += noteCounts[nb.id] || 0;
      }
    });
    return vol;
  }, [subjects, notebooks, noteCounts]);

  const maxVolume = useMemo(
    () => Math.max(1, ...Object.values(subjectVolume)),
    [subjectVolume]
  );

  // Real study sessions once tracked; until then, an estimate from when notes were created and edited.
  const estimated = !activity;
  const study = useMemo(() => {
    const counts = {};
    if (activity) activity.forEach((r) => { counts[r.day] = r.edits; });
    else allNotes.forEach((n) => [n.updated_at, n.created_at].forEach((iso) => { if (iso) { const k = dayKey(new Date(iso)); counts[k] = (counts[k] || 0) + 1; } }));
    return buildActivity(counts);
  }, [activity, allNotes]);

  const pinned = allNotes.filter((n) => n.pinned);
  // what goes on today's receipt: the notes you touched today
  const todayKey = dayKey(new Date());
  const touchedToday = allNotes.filter((n) => n.updated_at && dayKey(new Date(n.updated_at)) === todayKey);
  const loose = notebooks.filter((nb) => !nb.subject_id);
  const resume = recentNotes[0];
  const rest = recentNotes.slice(1);
  const totalNotes = allNotes.length;
  const notebookTitle = (id) => notebooks.find((nb) => nb.id === id)?.title;

  // A subject opens right here, under the grid: its notebooks and their notes.
  const toggleSubject = (id) => {
    setOpenSubject((cur) => (cur === id ? null : id));
    if (id !== '~none') onSelectSubject?.(id);
  };
  const openNotebooks = openSubject == null ? [] : openSubject === '~none' ? loose : notebooks.filter((nb) => nb.subject_id === openSubject);
  const openTitle = openSubject === '~none' ? 'Uncategorised' : subjects.find((sub) => sub.id === openSubject)?.title || 'Untitled';

  const handleRenameSubject = async (e, s) => {
    e.stopPropagation();
    const next = await promptAsync('Rename subject', '', s.title || '');
    if (next && next.trim()) onRenameSubject?.(s.id, next.trim());
  };

  const handleDeleteSubject = async (e, s) => {
    e.stopPropagation();
    const ok = await confirmAsync(
      'Delete subject?',
      'The notebooks inside it are kept — they just become uncategorised.'
    );
    if (ok) onDeleteSubject?.(s.id);
  };

  const panel = 'flex min-w-0 flex-col gap-4 p-6';
  // how far through the day it is, for the small rule beside the date
  const clock = new Date();
  const dayFrac = (clock.getHours() * 60 + clock.getMinutes()) / 1440;

  return (
    <motion.div layoutScroll className="flex-1 min-h-0 overflow-y-auto bg-paper">
      <div className="mx-auto w-full max-w-[1180px] px-6 py-10 sm:px-8 lg:px-12">

        {/* ── Masthead ─────────────────────────────────────────────────── */}
        <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 pb-10">
          <div>
            <motion.p className="label flex items-center gap-3" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5, ease: EASE }}>
              <span>{clock.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span>
              {/* the day so far: a hairline with a mark where now is */}
              <span aria-hidden="true" title="How far through today" className="relative hidden h-px w-24 bg-divider sm:block">
                <motion.span className="absolute inset-0 origin-left bg-ink-muted" initial={{ scaleX: 0 }} animate={{ scaleX: dayFrac }} transition={{ duration: 1.1, ease: EASE, delay: 0.35 }} />
                <motion.span className="absolute top-[-2px] h-[5px] w-[5px] rounded-full bg-accent" style={{ left: `calc(${(dayFrac * 100).toFixed(2)}% - 2px)` }} initial={{ opacity: 0, scale: 0 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 420, damping: 20, delay: 1.25 }} />
              </span>
            </motion.p>
            <h1 className="display mt-3 overflow-hidden pb-[0.18em] text-[clamp(2rem,4.4vw,3.25rem)] text-ink" style={{ fontWeight: 640 }}>
              <motion.span className="block" {...UNMASK}>
                {greeting()}, {userName}.
              </motion.span>
            </h1>
          </div>
          <motion.div className="flex items-center gap-4" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.5, ease: EASE, delay: 0.3 }}>
            <p className="label">
              {totalNotes} {totalNotes === 1 ? 'note' : 'notes'} · {notebooks.length}{' '}
              {notebooks.length === 1 ? 'notebook' : 'notebooks'}
            </p>
            {onOpenGraph && totalNotes > 1 && (
              <button type="button" onClick={onOpenGraph} className="group flex items-center gap-1.5 text-ink-soft transition-colors duration-150 ease-axis hover:text-accent">
                <Network size={13} aria-hidden="true" className="transition-transform duration-300 ease-axis group-hover:rotate-12" /><span className="label !text-inherit">Graph</span>
              </button>
            )}
          </motion.div>
        </header>

        {/* ── Study desk: streak, review queue, capture ─────────────────── */}
        <motion.section {...rise(1)} aria-label="Study" className="hairline-grid grid grid-cols-1 border-t border-divider md:grid-cols-2 xl:grid-cols-3">
          <div className={`hairline-cell ${panel}`}>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="label">Streak</h2>
              {estimated && <span className="text-[11px] text-ink-muted" title="Counted from when notes were created and edited. Run the database update for real study sessions.">estimated</span>}
            </div>
            <p className="flex items-baseline gap-2">
              <Flame size={22} aria-hidden="true" className={study.streak ? 'flame-lit text-accent' : 'text-ink-muted'} />
              <CountUp value={study.streak} className="display text-[3rem] leading-none tabular-nums text-ink" style={{ fontWeight: 680 }} />
              <span className="text-[14px] text-ink-soft">{study.streak === 1 ? 'day' : 'days'} in a row</span>
            </p>
            <p className="text-[13px] text-ink-muted">
              {study.thisWeek} {study.thisWeek === 1 ? 'day' : 'days'} this week · {study.activeDays} days in the last {WEEKS} weeks
            </p>
            <ActivityChart cells={study.cells} estimated={estimated} />
            {(() => {
              // this month, from the receipts you've printed
              const thisMonth = receipts.filter((r) => String(r.day).slice(0, 7) === todayKey.slice(0, 7));
              return (
                <dl className="mt-2 grid grid-cols-2 gap-4 border-t border-divider pt-4">
                  <div><dt className="label">This month</dt><dd className="display mt-1 text-[1.4rem] text-ink" style={{ fontWeight: 600 }}>{formatMinutes(thisMonth.reduce((a, r) => a + totalMinutes(r), 0))}</dd></div>
                  <div><dt className="label">Receipts</dt><dd className="display mt-1 text-[1.4rem] text-ink" style={{ fontWeight: 600 }}>{thisMonth.length}</dd></div>
                </dl>
              );
            })()}
          </div>

          {/* The day's receipt: printed on the till, shown here for a day, kept in the vault. */}
          <div className={`hairline-cell ${panel} md:col-span-1 xl:col-span-2`}>
            <div className="flex items-baseline justify-between gap-3">
              <h2 className="label">Today’s receipt</h2>
              {onOpenVault && (
                <button type="button" onClick={onOpenVault} className="flex items-center gap-1.5 text-ink-soft transition-colors duration-150 ease-axis hover:text-accent">
                  <Vault size={13} aria-hidden="true" /><span className="label !text-inherit">The vault{receipts.length ? ` · ${receipts.length}` : ''}</span>
                </button>
              )}
            </div>
            {(() => {
              const shown = onDisplay(receipts, now);
              const lately = receipts.length > 0 && (
                <div>
                  <p className="label mb-2">Lately</p>
                  <ul className="divide-y divide-divider border-y border-divider">
                    {receipts.slice(0, 4).map((r) => (
                      <li key={r.id} className="mono flex justify-between gap-3 py-1.5 text-[12px]">
                        <span>{new Date(`${r.day}T12:00:00`).toLocaleDateString(undefined, { day: '2-digit', month: 'short' })}</span>
                        <span className="text-ink-muted">{(r.items || []).length} {(r.items || []).length === 1 ? 'item' : 'items'}</span>
                        <span className="text-ink">{formatMinutes(totalMinutes(r))}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
              if (shown) {
                const left = Math.max(0, DISPLAY_HOURS * 60 - Math.floor((now - new Date(shown.printed_at).getTime()) / 60000));
                return (
                  <div className="flex flex-col items-center gap-8 lg:flex-row lg:items-start lg:justify-center">
                    <div className="receipt-settled"><Receipt receipt={shown} className="receipt-shadow" /></div>
                    <div className="flex max-w-[16rem] flex-col gap-4 pt-1 text-[13px] leading-relaxed text-ink-soft">
                      <p>On display for another <span className="text-ink">{Math.floor(left / 60)}h {String(left % 60).padStart(2, '0')}m</span>, or until the next one is printed.</p>
                      {lately}
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => setRegisterOpen(true)} className="flex items-center gap-2 border border-divider-strong px-3 py-1.5 text-ink transition-colors duration-150 ease-axis hover:border-ink">
                          <Receipt2Icon /><span className="label !text-ink">Ring up another</span>
                        </button>
                        {onOpenVault && (
                          <button type="button" onClick={onOpenVault} className="flex items-center gap-2 border border-divider-strong px-3 py-1.5 text-ink transition-colors duration-150 ease-axis hover:border-ink">
                            <Vault size={13} aria-hidden="true" /><span className="label !text-ink">Vault</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              }
              const [line1, line2] = tauntFor(todayKey, study.streak);
              return (
                <div className="flex flex-col items-center gap-8 sm:flex-row sm:items-center sm:justify-center">
                  {/* an unprinted slip, stamped */}
                  <div className="relative" aria-hidden="true">
                    <div className="receipt-paper w-[200px] px-4 py-5 text-[10px] opacity-60">
                      <p className="text-center font-bold tracking-[0.2em]">DEVSPAXE</p>
                      <p className="text-center tracking-[0.18em]">STUDY RECEIPT</p>
                      <div className="receipt-rule my-2" />
                      {[70, 55, 80, 40].map((w, i) => <div key={i} className="my-1.5 h-[7px] rounded-sm bg-[#26241f]/15" style={{ width: `${w}%` }} />)}
                      <div className="receipt-rule my-2" />
                      <div className="my-1.5 h-[7px] w-1/2 rounded-sm bg-[#26241f]/15" />
                      <div className="mx-auto mt-3 h-6 w-4/5 rounded-sm bg-[#26241f]/10" />
                    </div>
                    <span className="mono absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 -rotate-12 whitespace-nowrap rounded border-[3px] border-[#c2412d] px-2.5 py-1 text-[15px] font-bold tracking-[0.15em] text-[#c2412d]">NOT RUNG UP</span>
                  </div>
                  <div className="flex max-w-[19rem] flex-col gap-3">
                    <p className="display text-[1.5rem] leading-tight text-ink" style={{ fontWeight: 650 }}>{line1}</p>
                    <p className="text-[14px] leading-relaxed text-ink-soft">{line2}</p>
                    <button type="button" onClick={() => setRegisterOpen(true)} className="mt-1 inline-flex items-center gap-2 self-start bg-accent px-4 py-2.5 text-accent-ink transition-[opacity,transform] duration-150 ease-axis hover:opacity-90 active:scale-[0.97]">
                      <Receipt2Icon /><span className="label !text-accent-ink">Ring up today</span>
                    </button>
                    {lately}
                  </div>
                </div>
              );
            })()}
          </div>
        </motion.section>

        <DailyChallenges subjects={subjects} notebooks={notebooks} onSelectNote={onSelectNote} onTreeChanged={onTreeChanged} />

        {/* ── The resume plate: the hero is the student's own last thought ── */}
        <motion.section {...rise(3)} aria-labelledby="resume-heading" className="mt-14 border-t border-divider pt-8">
          <h2 id="resume-heading" className="label mb-6">Pick up where you left off</h2>

          {loading ? (
            <div className="h-28 w-full max-w-xl animate-pulse bg-surface" aria-hidden="true" />
          ) : resume ? (
            <div className="flex flex-col gap-8 lg:flex-row lg:items-start lg:gap-14">
              <button
                type="button"
                onClick={() => onSelectNote(resume.id, resume.notebook_id)}
                className="group flex-1 text-left"
              >
                <span className="block overflow-hidden pb-3">
                  <motion.span
                    {...UNMASK}
                    className="display grow-rule inline-block text-[clamp(1.75rem,3.4vw,2.75rem)] leading-tight text-ink transition-colors duration-200 ease-axis group-hover:text-accent"
                    style={{ fontWeight: 620 }}
                  >
                    {resume.title || 'Untitled note'}
                  </motion.span>
                </span>
                {resume.snippet && (
                  <span className="prose-measure mt-1 line-clamp-2 block text-[15px] leading-relaxed text-ink-soft">{resume.snippet}</span>
                )}
                <span className="mt-4 flex items-center gap-2 text-accent">
                  <span className="label !text-accent">Resume</span>
                  <ArrowRight
                    size={13}
                    aria-hidden="true"
                    className="transition-transform duration-300 ease-axis group-hover:translate-x-1.5"
                  />
                </span>
              </button>

              <dl className="flex shrink-0 flex-col gap-3 border-l border-divider pl-6 lg:w-64">
                <div>
                  <dt className="label">Notebook</dt>
                  <dd className="mono mt-1 text-[13px] text-ink-soft">
                    {resume.notebooks?.title || 'Uncategorised'}
                  </dd>
                </div>
                <div>
                  <dt className="label">Last touched</dt>
                  <dd className="mono mt-1 text-[13px] text-ink-soft">
                    {relativeTime(resume.updated_at)}
                  </dd>
                </div>
              </dl>
            </div>
          ) : (
            <div className="max-w-xl">
              <p className="display text-[clamp(1.75rem,4vw,2.75rem)] text-ink" style={{ fontWeight: 560 }}>
                Nothing here yet.
              </p>
              <p className="prose-measure mt-3 text-[15px] leading-relaxed text-ink-soft">
                A note holds prose, runnable code and interactive diagrams in one
                document. Start one and add whichever you need.
              </p>
              <button
                type="button"
                onClick={onCreateNote}
                className="group mt-6 inline-flex items-center gap-2 bg-accent px-4 py-2.5 text-accent-ink transition-[opacity,transform] duration-150 ease-axis hover:opacity-90 active:scale-[0.97]"
              >
                <span className="label !text-accent-ink">Create first note</span>
                <ArrowRight size={13} aria-hidden="true" className="transition-transform duration-200 ease-axis group-hover:translate-x-1" />
              </button>
            </div>
          )}
        </motion.section>

        {/* ── Pinned: the notes you keep coming back to ──────────────────── */}
        {pinned.length > 0 && (
          <motion.section {...rise(4)} aria-labelledby="pinned-heading" className="mt-14 border-t border-divider pt-8">
            <h2 id="pinned-heading" className="label mb-5 flex items-center gap-1.5"><Pin size={11} aria-hidden="true" /> Pinned</h2>
            <ul className="hairline-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
              {pinned.map((n) => (
                <li key={n.id} className="hairline-cell grow-edge">
                  <button type="button" onClick={() => onSelectNote(n.id, n.notebook_id)} className="group flex h-full w-full flex-col justify-between gap-4 p-5 text-left transition-colors duration-300 ease-axis hover:bg-surface">
                    <span className="display line-clamp-2 text-[1.15rem] text-ink transition-colors duration-200 ease-axis group-hover:text-accent" style={{ fontWeight: 560 }}>{n.title || 'Untitled note'}</span>
                    <span className="flex items-center justify-between gap-3">
                      <span className="label">{notebookTitle(n.notebook_id) || '—'} · {relativeTime(n.updated_at)}</span>
                      <ArrowRight size={13} aria-hidden="true" className="shrink-0 -translate-x-1.5 text-accent opacity-0 transition-[opacity,transform] duration-300 ease-axis group-hover:translate-x-0 group-hover:opacity-100" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </motion.section>
        )}

        {/* ── Subject grid: weight encodes volume ──────────────────────── */}
        <motion.section {...rise(5)} aria-labelledby="subjects-heading" className="mt-14 border-t border-divider pt-8">
          <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 id="subjects-heading" className="label">Subjects</h2>
              <p className="mono mt-1.5 text-[12px] text-ink-muted">
                Set heavier the more they hold
              </p>
            </div>

            <div className="flex items-center gap-4">
              <label htmlFor="density" className="label">Density</label>
              <input
                id="density"
                type="range"
                min="2"
                max="5"
                step="1"
                value={density}
                onChange={(e) => setDensity(Number(e.target.value))}
                className="axis-track w-28"
                aria-valuetext={`${density} columns`}
              />
              <span className="mono w-14 whitespace-nowrap text-right text-[12px] text-ink-soft">{density} col</span>
              <button
                type="button"
                onClick={onCreateSubject}
                className="flex items-center gap-1.5 border border-divider-strong px-3 py-1.5 text-ink transition-colors duration-150 ease-axis hover:border-ink"
              >
                <Plus size={12} aria-hidden="true" />
                <span className="label !text-ink">New</span>
              </button>
            </div>
          </div>

          {subjects.length === 0 && loose.length === 0 ? (
            <p className="py-6 text-[15px] text-ink-soft">
              No subjects yet. Subjects group notebooks — create one to start organising.
            </p>
          ) : (
            <ul
              className="hairline-grid grid"
              style={{ gridTemplateColumns: `repeat(${density}, minmax(0, 1fr))` }}
            >
              {subjects.map((s) => {
                const vol = subjectVolume[s.id] || 0;
                const nbCount = notebooks.filter((nb) => nb.subject_id === s.id).length;
                const isActive = s.id === openSubject;
                return (
                  <li key={s.id} className="hairline-cell grow-edge group relative">
                    <button
                      type="button"
                      onClick={() => toggleSubject(s.id)}
                      aria-expanded={openSubject === s.id}
                      aria-controls="subject-sheet"
                      className={`flex h-full w-full flex-col justify-between gap-3 p-5 text-left transition-colors duration-300 ease-axis hover:bg-surface ${isActive ? 'bg-surface' : ''}`}
                    >
                      <span
                        className="display text-[clamp(1.1rem,2vw,1.6rem)] text-ink"
                        style={{ fontWeight: weightFor(vol, maxVolume) }}
                      >
                        {s.title || 'Untitled'}
                      </span>
                      <span className="label">
                        {nbCount} {nbCount === 1 ? 'notebook' : 'notebooks'} · {vol}{' '}
                        {vol === 1 ? 'note' : 'notes'}
                      </span>
                      {isActive && (
                        <motion.span layoutId="subject-marker" transition={SLIDE} aria-hidden="true" className="absolute inset-x-0 top-0 h-[2px] bg-accent" />
                      )}
                    </button>

                    <span className="absolute right-3 top-3 flex gap-1 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100">
                      <button
                        type="button"
                        onClick={(e) => handleRenameSubject(e, s)}
                        className="label !text-[10px] px-1.5 py-0.5 hover:!text-ink"
                      >
                        Rename
                      </button>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteSubject(e, s)}
                        className="label !text-[10px] px-1.5 py-0.5 hover:!text-danger"
                      >
                        Delete
                      </button>
                    </span>
                  </li>
                );
              })}

              {loose.length > 0 && (
                <li className="hairline-cell grow-edge relative">
                  <button
                    type="button"
                    onClick={() => toggleSubject('~none')}
                    aria-expanded={openSubject === '~none'}
                    aria-controls="subject-sheet"
                    className={`flex h-full w-full flex-col justify-between gap-3 p-5 text-left transition-colors duration-300 ease-axis hover:bg-surface ${openSubject === '~none' ? 'bg-surface' : ''}`}
                  >
                    {openSubject === '~none' && (
                      <motion.span layoutId="subject-marker" transition={SLIDE} aria-hidden="true" className="absolute inset-x-0 top-0 h-[2px] bg-accent" />
                    )}
                    <span
                      className="display text-[clamp(1.1rem,2vw,1.6rem)] text-ink-muted"
                      style={{ fontWeight: 380 }}
                    >
                      Uncategorised
                    </span>
                    <span className="label">
                      {loose.length} {loose.length === 1 ? 'notebook' : 'notebooks'}
                    </span>
                  </button>
                </li>
              )}
            </ul>
          )}

          {/* The open subject: its notebooks and their notes, right under the grid. */}
          <AnimatePresence initial={false}>
            {openSubject != null && (
            <motion.div key="sheet" {...UNFOLD} id="subject-sheet" className="overflow-hidden" role="region" aria-label={`${openTitle}: notebooks`}>
            <motion.div key={openSubject} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.3, ease: EASE }} className="mt-6 border border-divider">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-divider px-5 py-3">
                <h3 className="display text-[1.25rem] text-ink" style={{ fontWeight: 620 }}>{openTitle}</h3>
                <div className="flex items-center gap-2">
                  {openSubject !== '~none' && onCreateNotebook && (
                    <button type="button" onClick={() => onCreateNotebook(openSubject)} className="flex items-center gap-1.5 border border-divider-strong px-2.5 py-1 text-ink transition-colors duration-150 ease-axis hover:border-ink">
                      <Plus size={12} aria-hidden="true" /><span className="label !text-ink">Notebook</span>
                    </button>
                  )}
                  <button type="button" onClick={() => setOpenSubject(null)} aria-label="Close" className="p-1 text-ink-muted transition-[color,transform] duration-200 ease-axis hover:-translate-y-0.5 hover:text-ink"><ChevronDown size={15} className="rotate-180" /></button>
                </div>
              </div>
              {openNotebooks.length === 0 ? (
                <p className="px-5 py-6 text-[14px] text-ink-soft">No notebooks in {openTitle} yet.</p>
              ) : (
                <ul className="grid grid-cols-1 divide-divider md:grid-cols-2 md:divide-x">
                  {openNotebooks.map((nb) => {
                    const notesIn = allNotes.filter((n) => n.notebook_id === nb.id);
                    return (
                      <li key={nb.id} className="border-b border-divider px-5 py-4">
                        <div className="mb-2 flex items-center justify-between gap-3">
                          <span className="flex min-w-0 items-center gap-2">
                            <BookOpen size={14} aria-hidden="true" className="shrink-0 text-ink-muted" />
                            <span className="truncate text-[15px] font-medium text-ink">{nb.title || 'Untitled notebook'}</span>
                          </span>
                          <button type="button" onClick={() => noteActions.newNoteIn?.(nb.id)} className="flex shrink-0 items-center gap-1 text-[12px] text-ink-soft hover:text-accent">
                            <FilePlus size={13} aria-hidden="true" /> New note
                          </button>
                        </div>
                        {notesIn.length === 0 ? (
                          <p className="text-[13px] text-ink-muted">Empty</p>
                        ) : (
                          <ul className="max-h-56 overflow-y-auto">
                            {notesIn.map((n) => (
                              <li key={n.id}>
                                <button type="button" onClick={() => onSelectNote(n.id, n.notebook_id)}
                                  className="flex w-full items-center justify-between gap-3 py-1.5 text-left text-[14px] text-ink-soft hover:text-accent">
                                  <span className="truncate">{n.title || 'Untitled note'}</span>
                                  <span className="mono shrink-0 text-[11px] text-ink-muted">{relativeTime(n.updated_at)}</span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </motion.div>
            </motion.div>
            )}
          </AnimatePresence>
        </motion.section>

        {/* ── Recent: a specimen table, not a stack of cards ───────────── */}
        {rest.length > 0 && (
          <motion.section {...rise(6)} aria-labelledby="recent-heading" className="mt-14 border-t border-divider pt-8">
            <h2 id="recent-heading" className="label mb-5">Recent</h2>
            <ul className="border-t border-divider">
              {rest.map((n) => (
                <li key={n.id} className="border-b border-divider">
                  <button
                    type="button"
                    onClick={() => onSelectNote(n.id, n.notebook_id)}
                    className="group flex w-full items-center gap-6 py-3.5 text-left transition-colors duration-300 ease-axis hover:bg-surface"
                  >
                    <span className="min-w-0 flex-1 transition-transform duration-300 ease-axis group-hover:translate-x-3">
                      <span className="block truncate text-[15px] text-ink transition-colors duration-150 ease-axis group-hover:text-accent">{n.title || 'Untitled note'}</span>
                      {n.snippet && <span className="mt-0.5 block truncate text-[13px] text-ink-muted">{n.snippet}</span>}
                    </span>
                    <span className="mono hidden w-28 shrink-0 truncate text-right text-[12px] text-ink-muted sm:block">
                      {n.notebooks?.title || '—'}
                    </span>
                    <span className="mono w-16 shrink-0 text-right text-[12px] text-ink-muted">
                      {relativeTime(n.updated_at)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </motion.section>
        )}
      </div>
      <ReceiptRegister
        open={registerOpen}
        onClose={() => setRegisterOpen(false)}
        allNotes={allNotes}
        notebooks={notebooks}
        subjects={subjects}
        synced={receiptsInAccount}
        stats={{ touchedIds: touchedToday.map((n) => n.id), streak: study.streak }}
        onPrinted={(r) => { setNow(Date.now()); setReceipts((list) => [r, ...list.filter((x) => x.id !== r.id)]); onReceiptPrinted?.(r); }}
      />
    </motion.div>
  );
}

function Receipt2Icon() {
  return <ReceiptText size={13} aria-hidden="true" />;
}
