import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, X, ScanLine, Check, Volume2, VolumeX } from 'lucide-react';
import Receipt, { Barcode } from './Receipt';
import { saveReceipt, totalMinutes, formatMinutes } from '../../lib/receipts';
import { localDay } from '../../lib/api';
import { sound, isMuted, setMuted } from '../../lib/posSound';
import { getTypingPrefs } from '../../lib/typingPrefs';

// Real keystrokes already click when typing sounds are on app-wide; don't click twice.
const physicalClick = () => { if (!getTypingPrefs().sound) sound.key(); };

/**
 * The till, worked like a shop counter:
 *  - every SCAN rings up a new line straight away — a note, or a whole
 *    notebook, from anywhere in the catalog; scan as many as you like
 *  - the keypad keys the minutes into the highlighted line (tap a line on
 *    the screen to pick it); WHAT says what exactly you did in it
 *  - type an item that isn't a note (ITEM, then Enter / ADD)
 *  - ABC opens an on-screen keyboard; your own keyboard types on the till too
 *  - PRINT feeds the receipt out; tear it off and it's done
 * Every key, scan, print and tear makes its sound (mute in the corner).
 */

const MAX_LINES = 15;
const MAX_MINUTES = 720; // 12 hours on one line
const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
const ROWS = ['QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM'];
let lineSeq = 0;

function Key({ label, onPress, tone = 'plain', aria, disabled, active, small }) {
  const tones = {
    plain: 'from-[#45474e] to-[#2f3136] text-[#ecebe6] shadow-[inset_0_1px_0_rgba(255,255,255,0.14),0_2px_0_#16171a]',
    add: 'from-[#f2c45a] to-[#d39a1f] text-[#2a1d02] shadow-[inset_0_1px_0_rgba(255,255,255,0.4),0_2px_0_#7a560c]',
    print: 'from-[#5ccf86] to-[#2f9a59] text-[#04210f] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_0_#185c33]',
    void: 'from-[#e8705f] to-[#b8402f] text-[#2a0904] shadow-[inset_0_1px_0_rgba(255,255,255,0.3),0_2px_0_#6e2015]',
    soft: 'from-[#6b6e76] to-[#4d5057] text-[#f4f3ee] shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_2px_0_#26272b]',
  };
  return (
    <button
      type="button"
      tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
      disabled={disabled}
      aria-label={aria || label}
      className={`mono w-full select-none rounded-md bg-gradient-to-b font-semibold tracking-wider transition-transform duration-75 active:translate-y-[2px] active:shadow-none disabled:opacity-40 ${small ? 'h-7 text-[10px]' : 'h-9 text-[12px]'} ${tones[tone]} ${active ? 'translate-y-[2px] brightness-125 shadow-none' : ''}`}
    >
      {label}
    </button>
  );
}

// A key from an old IBM store keyboard: a square cap with a coloured insert
// and its label printed in the top-left corner.
const CAPS = {
  cream: ['#f2ecdc', '#ddd5bf', '#2a2723'],
  green: ['#6cc36a', '#3f9a3d', '#0f2a0e'],
  orange: ['#f28457', '#d35b2e', '#2c0d03'],
  blue: ['#6fb2ea', '#3f86cc', '#0b1d2e'],
};
function Cap({ label, onPress, color = 'cream', aria, active, big }) {
  const [hi, lo, ink] = CAPS[color];
  return (
    <button
      type="button"
      tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onPress}
      aria-label={aria || label}
      className={`relative h-8 w-full select-none rounded-[3px] p-[3px] transition-transform duration-75 active:translate-y-[2px] ${active ? 'translate-y-[2px]' : ''}`}
      style={{
        background: `linear-gradient(180deg, ${lo}, ${hi})`,
        boxShadow: active ? 'inset 0 1px 2px rgba(0,0,0,0.35)' : '0 2px 0 #0e0d0c, 0 3px 4px rgba(0,0,0,0.4)',
      }}
    >
      <span
        className="block h-full w-full rounded-[2px]"
        style={{ background: `linear-gradient(160deg, ${hi} 30%, ${lo})`, boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.55), inset 0 -1px 0 rgba(0,0,0,0.12)' }}
      />
      <span className={`absolute left-[6px] top-[4px] font-sans font-extrabold uppercase leading-none ${big ? 'text-[12px]' : 'text-[7.5px] tracking-tight'}`} style={{ color: ink }}>
        {label}
      </span>
    </button>
  );
}

export default function ReceiptRegister({ open, onClose, onPrinted, allNotes = [], notebooks = [], subjects = [], stats = {}, synced = true }) {
  const [lines, setLines] = useState([]);
  const [sel, setSel] = useState(-1);
  const [entry, setEntry] = useState('');
  const [field, setField] = useState('item'); // where the on-screen keyboard types: item | what
  const [kb, setKb] = useState(false);
  const [takeaway, setTakeaway] = useState('');
  const [phase, setPhase] = useState('ready'); // ready | printing | printed | torn
  const [printed, setPrinted] = useState(null);
  const [msg, setMsg] = useState(null); // { text, error }
  const [query, setQuery] = useState('');
  const [scanning, setScanning] = useState(null);
  const [pressed, setPressed] = useState(null);
  const [muted, setMutedState] = useState(isMuted);
  const [wasOpen, setWasOpen] = useState(open);
  const dialogRef = useRef(null);
  const itemRef = useRef(null);
  const whatRef = useRef(null);
  const screenRef = useRef(null);
  const tearRef = useRef(null);
  const timers = useRef([]);
  const phaseRef = useRef('ready'); // the phase as of right now, for timers and the auto-tear
  const go = (p) => { phaseRef.current = p; setPhase(p); };

  // a fresh till every time it opens
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) { setLines([]); setSel(-1); setEntry(''); setField('item'); setTakeaway(''); setPhase('ready'); setPrinted(null); setMsg(null); setQuery(''); setScanning(null); }
  }

  useEffect(() => {
    if (!open) return undefined;
    phaseRef.current = 'ready';
    const prev = document.activeElement;
    const t = setTimeout(() => itemRef.current?.focus(), 0);
    const pending = timers.current;
    return () => { clearTimeout(t); pending.forEach(clearTimeout); if (prev instanceof HTMLElement) prev.focus({ preventScroll: true }); };
  }, [open]);
  useEffect(() => { if (!pressed) return undefined; const t = setTimeout(() => setPressed(null), 130); return () => clearTimeout(t); }, [pressed]);
  useEffect(() => { screenRef.current?.querySelector('[data-sel="true"]')?.scrollIntoView({ block: 'nearest' }); }, [sel, lines.length]);
  useEffect(() => { if (phase === 'printed') tearRef.current?.focus(); }, [phase]);

  // the catalog: today's notes first, then every notebook under its subject
  const catalog = useMemo(() => {
    const nbById = new Map(notebooks.map((nb) => [nb.id, nb]));
    const subjectTitle = (id) => subjects.find((s) => s.id === id)?.title;
    const today = localDay();
    const q = query.trim().toLowerCase();
    const match = (n) => !q || (n.title || '').toLowerCase().includes(q) || (nbById.get(n.notebook_id)?.title || '').toLowerCase().includes(q);
    const groups = [];
    const touched = allNotes.filter((n) => n.updated_at && localDay(new Date(n.updated_at)) === today && match(n));
    if (touched.length) groups.push({ key: 'today', title: 'Worked on today', notes: touched });
    [...notebooks]
      .sort((a, b) => (subjectTitle(a.subject_id) || '~').localeCompare(subjectTitle(b.subject_id) || '~') || (a.title || '').localeCompare(b.title || ''))
      .forEach((nb) => {
        const notes = allNotes.filter((n) => n.notebook_id === nb.id && match(n));
        if (notes.length || (q && (nb.title || '').toLowerCase().includes(q)) || !q) groups.push({ key: nb.id, notebook: nb, title: nb.title || 'Untitled notebook', subtitle: subjectTitle(nb.subject_id) || 'Uncategorised', notes });
      });
    return { groups, nbById, subjectTitle };
  }, [allNotes, notebooks, subjects, query]);

  if (!open) return null;

  const busy = phase !== 'ready';
  const total = lines.reduce((a, l) => a + l.minutes, 0);
  const say = (text, error = false) => { setMsg({ text, error }); if (error) sound.error(); };
  const later = (fn, ms) => { const t = setTimeout(fn, ms); timers.current.push(t); };
  const focusScreen = () => screenRef.current?.focus({ preventScroll: true });

  const addLine = (line) => {
    if (lines.length >= MAX_LINES) { say(`MAX ${MAX_LINES} LINES`, true); return false; }
    setLines((list) => [...list, { id: ++lineSeq, detail: '', minutes: 0, ...line }]);
    setSel(lines.length);
    return true;
  };
  const commitEntry = () => {
    const label = entry.trim();
    if (!label) return false;
    if (!addLine({ label: label.slice(0, 32) })) return false;
    setEntry('');
    say('ADDED — KEY IN THE MINUTES');
    sound.fn();
    return true;
  };
  const patchSel = (patch) => setLines((list) => list.map((l, i) => (i === sel ? { ...l, ...(typeof patch === 'function' ? patch(l) : patch) } : l)));

  const digit = (d, physical = false) => {
    if (busy) return;
    setPressed(d);
    const click = physical ? physicalClick : sound.key;
    if (sel < 0 || sel >= lines.length) {
      if (!entry.trim()) { say('SCAN OR TYPE AN ITEM FIRST', true); return; }
      commitEntry();
      setLines((list) => list.map((l, i) => (i === list.length - 1 ? { ...l, minutes: Number(d) } : l)));
      click();
      return;
    }
    click();
    patchSel((l) => ({ minutes: Math.min(MAX_MINUTES, l.minutes * 10 + Number(d)) }));
    setMsg(null);
  };
  const backspaceMinutes = () => { if (sel >= 0) { sound.key(); patchSel((l) => ({ minutes: Math.floor(l.minutes / 10) })); } };
  const typeChar = (ch) => {
    if (busy) return;
    setPressed(ch === ' ' ? 'SPACE' : ch.toUpperCase());
    sound.key();
    if (field === 'what' && sel >= 0) patchSel((l) => ({ detail: (l.detail + ch).slice(0, 60) }));
    else { setField('item'); setEntry((e) => (e + ch).slice(0, 32)); }
  };
  const backspaceText = () => {
    setPressed('⌫TXT');
    sound.key();
    if (field === 'what' && sel >= 0) patchSel((l) => ({ detail: l.detail.slice(0, -1) }));
    else setEntry((e) => e.slice(0, -1));
  };
  const add = () => { setPressed('ADD'); if (!commitEntry()) say('TYPE AN ITEM, OR SCAN ONE', true); else focusScreen(); };
  const voidLine = () => {
    setPressed('VOID');
    if (sel < 0) { say('PICK A LINE TO VOID', true); return; }
    sound.fn();
    setLines((list) => list.filter((_, i) => i !== sel));
    setSel((s) => Math.min(s, lines.length - 2));
    say('LINE VOIDED');
  };
  const clear = () => { setPressed('CLR'); sound.fn(); if (sel >= 0) patchSel({ minutes: 0 }); else setEntry(''); };

  const scan = (key, line) => {
    if (busy || scanning) return;
    setScanning(key);
    later(() => {
      setScanning(null);
      if (addLine(line)) { sound.scan(); say(`SCANNED ${line.label.toUpperCase().slice(0, 16)} — MINUTES?`); focusScreen(); }
    }, reducedMotion() ? 0 : 450);
  };

  const print = async () => {
    setPressed('PRINT');
    let list = lines;
    if (entry.trim()) { say('ADD OR CLEAR THE ITEM YOU’RE TYPING', true); return; }
    if (!list.length) { say('NOTHING RUNG UP YET', true); return; }
    const missing = list.findIndex((l) => !l.minutes);
    if (missing >= 0) { setSel(missing); say(`LINE ${missing + 1} NEEDS MINUTES`, true); focusScreen(); return; }
    setMsg(null);
    go('printing');
    try {
      // notes touched: edited today, or rung up on this receipt
      const touched = new Set([...(stats.touchedIds || []), ...list.map((l) => l.noteId).filter(Boolean)]);
      const items = list.map(({ label, minutes, noteId, notebookId, notebook, detail }) => ({
        label, minutes,
        ...(noteId ? { noteId } : {}), ...(notebookId ? { notebookId } : {}), ...(notebook ? { notebook } : {}), ...(detail.trim() ? { detail: detail.trim() } : {}),
      }));
      const receipt = await saveReceipt({ day: localDay(), items, note: takeaway.trim().slice(0, 80), stats: { notesTouched: touched.size, streak: stats.streak } });
      setPrinted(receipt);
      const feed = reducedMotion() ? 0.05 : 2.6;
      sound.print(feed);
      later(() => go('printed'), feed * 1000 + 100);
      later(() => tear(receipt), feed * 1000 + 2600); // tears itself off if you don't
    } catch (err) {
      console.error('Printing the receipt failed:', err);
      say('PRINTER ERROR — TRY AGAIN', true);
      go('ready');
    }
  };
  const tear = (receipt = printed) => {
    if (phaseRef.current !== 'printed') return;
    go('torn');
    sound.tear();
    later(() => { sound.done(); onPrinted?.(receipt); }, reducedMotion() ? 0 : 700);
  };

  const close = () => { if (phase !== 'printing') onClose?.(); };
  const toggleMute = () => { setMuted(!muted); setMutedState(!muted); };

  // Your own keyboard types on the till: letters into ITEM (or WHAT), digits into the
  // highlighted line's minutes — and the matching on-screen key lights up.
  const onKeyDown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (phase === 'printed' && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tear(); return; }
    const t = e.target;
    const inText = t instanceof HTMLInputElement;
    const isSearch = inText && t.getAttribute('aria-label') === 'Find a note or notebook';
    if (busy || e.metaKey || e.ctrlKey || e.altKey) return;
    if (inText) {
      if (!isSearch && e.key.length === 1) { setPressed(/\d/.test(e.key) ? e.key : e.key === ' ' ? 'SPACE' : e.key.toUpperCase()); physicalClick(); }
      return; // typing in a field works as usual
    }
    if (/^\d$/.test(e.key)) { e.preventDefault(); digit(e.key, true); }
    else if (/^[a-z]$/i.test(e.key) || e.key === ' ') {
      e.preventDefault();
      // a letter starts (or continues) an item name
      setField('item');
      setEntry((v) => (v + e.key).slice(0, 32));
      setPressed(e.key === ' ' ? 'SPACE' : e.key.toUpperCase());
      physicalClick();
      itemRef.current?.focus();
    } else if (e.key === 'Backspace') { e.preventDefault(); setPressed('⌫'); backspaceMinutes(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (entry.trim()) add(); else { setSel(-1); setMsg(null); } }
    else if (e.key === 'ArrowUp' && lines.length) { e.preventDefault(); setSel((s) => Math.max(0, (s < 0 ? lines.length : s) - 1)); }
    else if (e.key === 'ArrowDown' && lines.length) { e.preventDefault(); setSel((s) => Math.min(lines.length - 1, s + 1)); }
  };

  const lcdInput = 'min-w-0 flex-1 bg-transparent uppercase text-[#1d2810] outline-none placeholder:text-[#1d2810]/45 disabled:opacity-50';
  const ringCount = (pred) => lines.filter(pred).length;
  const selLine = lines[sel];

  return (
    <div className="fixed inset-0 z-[130] flex items-start justify-center overflow-y-auto bg-black/55 px-4 py-8" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label="Ring up today’s study session" tabIndex={-1} onKeyDown={onKeyDown}
        className="relative flex w-full max-w-[740px] flex-col items-center gap-6 outline-none lg:flex-row lg:items-start lg:justify-center">
        <div className="absolute -top-2 right-0 flex gap-2 lg:-right-12">
          <button type="button" onClick={toggleMute} aria-label={muted ? 'Turn sounds on' : 'Mute sounds'} aria-pressed={muted}
            className="rounded-full bg-paper p-1.5 text-ink-soft shadow hover:text-ink">{muted ? <VolumeX size={16} /> : <Volume2 size={16} />}</button>
          <button type="button" onClick={close} disabled={phase === 'printing'} aria-label="Close the till"
            className="rounded-full bg-paper p-1.5 text-ink-soft shadow hover:text-ink disabled:opacity-40"><X size={16} /></button>
        </div>

        {/* ── the terminal ── */}
        <div className="flex flex-col items-center">
          <div className="relative z-10 w-[310px] rounded-[22px] bg-gradient-to-b from-[#2e3036] to-[#1b1c20] p-3.5 shadow-[0_18px_40px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.12)]">
            <div className="mb-2 flex items-center justify-between px-1">
              <span className="mono text-[9px] tracking-[0.25em] text-[#9b9da3]">DEVSPAXE · POS-1</span>
              <span aria-hidden="true" className={`h-2 w-2 rounded-full ${phase === 'printing' || scanning ? 'animate-pulse bg-[#f2c45a]' : msg?.error ? 'bg-[#e8705f]' : 'bg-[#5ccf86]'}`} />
            </div>

            {/* LCD */}
            <div className="mono rounded-lg bg-[#c8d3a6] px-3 py-2.5 text-[11px] leading-[1.45] text-[#1d2810] shadow-[inset_0_2px_6px_rgba(0,0,0,0.35)]" role="group" aria-label="Terminal screen">
              <div className="flex justify-between opacity-80">
                <span>{new Date().toLocaleDateString(undefined, { day: '2-digit', month: 'short' }).toUpperCase()}</span>
                <span>{lines.length} LINE{lines.length === 1 ? '' : 'S'} · {formatMinutes(total).toUpperCase()}</span>
              </div>
              <div className="my-1 border-t border-dashed border-[#1d2810]/40" />
              {phase !== 'ready' ? (
                <p className="py-7 text-center leading-relaxed tracking-wider" aria-live="polite">
                  {phase === 'printing' ? <>PRINTING<span className="animate-pulse">…</span></> : phase === 'printed' ? <>TEAR ALONG THE EDGE ↓</> : <>RECEIPT NO.{String(printed?.number || 0).padStart(4, '0')}<br />TOTAL {formatMinutes(totalMinutes(printed || {})).toUpperCase()}<br />THANK YOU</>}
                </p>
              ) : (
                <>
                  <ul ref={screenRef} tabIndex={-1} aria-label="Lines rung up — the highlighted one takes the minutes" className="max-h-[7.5em] min-h-[3em] overflow-y-auto outline-none">
                    {lines.length === 0 && <li className="opacity-60">SCAN A NOTE OR TYPE AN ITEM</li>}
                    {lines.map((l, i) => (
                      <li key={l.id} data-sel={i === sel}>
                        <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => { setSel(i); sound.key(); focusScreen(); }}
                          aria-current={i === sel ? 'true' : undefined}
                          className={`block w-full px-1 text-left ${i === sel ? 'bg-[#1d2810] text-[#c8d3a6]' : ''}`}>
                          <span className="flex justify-between gap-2">
                            <span className="truncate uppercase">{i + 1}. {l.label}</span>
                            <span className="shrink-0">{l.minutes ? `${l.minutes}M` : '—M'}{i === sel && <span className="animate-pulse">▌</span>}</span>
                          </span>
                          {(l.notebook || l.detail) && <span className="block truncate pl-3 text-[9.5px] uppercase opacity-75">{l.notebook}{l.notebook && l.detail ? ' · ' : ''}{l.detail}</span>}
                        </button>
                      </li>
                    ))}
                  </ul>
                  <div className="my-1 border-t border-dashed border-[#1d2810]/40" />
                  <label className="flex items-center gap-1">
                    <span className={`w-10 shrink-0 ${field === 'item' ? 'font-bold' : 'opacity-70'}`}>ITEM</span>
                    <input ref={itemRef} value={entry} maxLength={32} placeholder="TYPE ONE, THEN ENTER"
                      onFocus={() => setField('item')}
                      onChange={(e) => { setEntry(e.target.value); setMsg(null); }}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); add(); } }}
                      aria-label="Type an item that isn't a note" className={lcdInput} />
                  </label>
                  <label className="flex items-center gap-1">
                    <span className={`w-10 shrink-0 ${field === 'what' ? 'font-bold' : 'opacity-70'}`}>WHAT</span>
                    <input ref={whatRef} value={selLine?.detail || ''} maxLength={60} disabled={!selLine}
                      placeholder={selLine ? `IN ${selLine.label.toUpperCase().slice(0, 14)}?` : 'PICK A LINE'}
                      onFocus={() => setField('what')}
                      onBlur={() => setField('item')}
                      onChange={(e) => patchSel({ detail: e.target.value })}
                      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); focusScreen(); } }}
                      aria-label="What exactly you studied in the highlighted line" className={lcdInput} />
                  </label>
                  <p className={`min-h-[1.45em] ${msg?.error ? 'font-bold' : 'opacity-80'}`} role={msg?.error ? 'alert' : undefined} aria-live="polite">
                    {msg ? (msg.error ? `! ${msg.text}` : `BEEP · ${msg.text}`) : selLine ? `MINUTES FOR LINE ${sel + 1}: KEYPAD` : ''}
                  </p>
                </>
              )}
            </div>

            {/* keypad */}
            <div className="mt-3 grid grid-cols-4 gap-1.5">
              {['7', '8', '9'].map((d) => <Key key={d} label={d} onPress={() => digit(d)} disabled={busy} active={pressed === d} />)}
              <Key label="VOID" tone="void" aria="Remove the highlighted line" onPress={voidLine} disabled={busy} active={pressed === 'VOID'} />
              {['4', '5', '6'].map((d) => <Key key={d} label={d} onPress={() => digit(d)} disabled={busy} active={pressed === d} />)}
              <Key label="CLR" tone="soft" aria="Clear the minutes" onPress={clear} disabled={busy} active={pressed === 'CLR'} />
              {['1', '2', '3'].map((d) => <Key key={d} label={d} onPress={() => digit(d)} disabled={busy} active={pressed === d} />)}
              <Key label="ADD" tone="add" aria="Add the typed item" onPress={add} disabled={busy} active={pressed === 'ADD'} />
              <Key label="0" onPress={() => digit('0')} disabled={busy} active={pressed === '0'} />
              <Key label={kb ? 'ABC ▲' : 'ABC'} tone="soft" aria={kb ? 'Hide the letter keyboard' : 'Show the letter keyboard'} onPress={() => { sound.fn(); setKb((v) => !v); }} disabled={busy} />
              <Key label="⌫" aria="Delete the last digit" onPress={() => { setPressed('⌫'); backspaceMinutes(); }} disabled={busy} active={pressed === '⌫'} />
              <Key label="PRINT" tone="print" aria="Print the receipt" onPress={print} disabled={busy} active={pressed === 'PRINT'} />
            </div>

            {/* the letter keyboard, styled after an IBM store keyboard */}
            {kb && !busy && (
              <div className="mt-2.5 rounded-[7px] border border-[#b9b19a] p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_2px_6px_rgba(0,0,0,0.35)]"
                style={{ background: 'linear-gradient(180deg, #e4ddc8, #cdc5ac)' }} aria-label="Letter keyboard">
                <div className="mb-1.5 flex items-center justify-between px-0.5">
                  <span className="rounded-[2px] bg-[#8d8f92] px-1.5 py-[1px] font-sans text-[8px] font-extrabold tracking-[0.2em] text-[#f1f1ef] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]">ABC · 4683</span>
                  <span className="font-sans text-[8px] font-bold uppercase tracking-[0.15em] text-[#4c473c]">Typing into {field === 'what' && selLine ? 'what' : 'item'}</span>
                </div>
                <div className="rounded-[4px] bg-[#2b2826] p-1.5 shadow-[inset_0_2px_5px_rgba(0,0,0,0.7)]">
                  {ROWS.map((row, r) => (
                    <div key={row} className="mb-1 flex gap-[3px]" style={{ paddingInline: r * 10 }}>
                      {[...row].map((c) => <Cap key={c} big label={c} onPress={() => typeChar(c.toLowerCase())} active={pressed === c} />)}
                      {r === 2 && <div className="w-14 shrink-0"><Cap color="orange" label="Back space" aria="Delete a letter" onPress={backspaceText} active={pressed === '⌫TXT'} /></div>}
                    </div>
                  ))}
                  <div className="flex gap-[3px]">
                    <div className="w-[4.25rem] shrink-0"><Cap color="blue" label={field === 'what' ? 'To item' : 'To what'} aria="Switch which field the keyboard types into" onPress={() => { sound.fn(); setField((f) => (f === 'what' ? 'item' : sel >= 0 ? 'what' : 'item')); }} /></div>
                    <div className="flex-1"><Cap label="Space" onPress={() => typeChar(' ')} active={pressed === 'SPACE'} /></div>
                    <div className="w-[4.25rem] shrink-0"><Cap color="green" label="Enter" onPress={() => (field === 'item' ? add() : (sound.fn(), focusScreen()))} /></div>
                  </div>
                </div>
              </div>
            )}

            <input value={takeaway} onChange={(e) => setTakeaway(e.target.value)} maxLength={80} disabled={busy}
              placeholder="Takeaway of the day (optional)" aria-label="Takeaway of the day"
              className="mono mt-2 w-full rounded-md border border-white/10 bg-[#141518] px-2.5 py-1.5 text-[11px] text-[#e6e5df] outline-none placeholder:text-[#7c7e84] focus:border-white/30 disabled:opacity-40" />

            <div className="mx-6 mt-3.5 h-[7px] rounded-full bg-[#050506] shadow-[inset_0_2px_3px_rgba(0,0,0,0.9),0_1px_0_rgba(255,255,255,0.08)]" aria-hidden="true" />
            {/* the stub left in the slot once torn */}
            {phase === 'torn' && <div aria-hidden="true" className="receipt-paper absolute bottom-[3px] left-1/2 h-[9px] w-[260px] -translate-x-1/2" style={{ '--zig': '6px' }} />}
          </div>

          {/* the slip feeding out of the slot */}
          <div className="relative -mt-[11px] overflow-hidden px-4 pb-10">
            {printed && (
              <div key={printed.id} className={phase === 'printing' ? 'receipt-feeding' : phase === 'torn' ? 'receipt-tear' : ''}>
                <Receipt receipt={printed} className="receipt-shadow" />
              </div>
            )}
          </div>
          {phase === 'printed' && (
            <button ref={tearRef} type="button" onClick={() => tear()} className="relative z-10 -mt-6 rounded-md bg-paper px-4 py-1.5 text-[13px] font-medium text-ink shadow hover:bg-surface">
              ✂︎ Tear it off
            </button>
          )}
          {phase === 'torn' && (
            <div className="relative z-10 -mt-4 flex flex-col items-center gap-2">
              <p className="text-[13px] text-white/85">Torn off — it’s on your dashboard for the next 24 hours.</p>
              <button type="button" autoFocus onClick={close} className="rounded-md bg-paper px-4 py-1.5 text-[13px] font-medium text-ink hover:bg-surface">Done</button>
              {!synced && <p className="max-w-[300px] text-center text-[11px] text-white/60">Saved on this device. Run section 14 of RUN_THIS_IN_SUPABASE.sql to keep receipts in your account.</p>}
            </div>
          )}
        </div>

        {/* ── the catalog: scan notes, or whole notebooks ── */}
        {phase === 'ready' && (
          <section aria-label="Catalog of your notes" className="flex max-h-[80vh] w-full max-w-[350px] flex-col overflow-hidden rounded-xl border border-divider bg-paper shadow-xl">
            <div className="border-b border-divider px-4 pb-3 pt-3.5">
              <h2 className="flex items-center gap-2 text-[14px] font-semibold text-ink"><ScanLine size={15} aria-hidden="true" /> Catalog</h2>
              <p className="mt-0.5 text-[12px] text-ink-muted">Scan everything you studied — notes or whole notebooks, from anywhere. Each scan is its own line with its own time.</p>
              <div className="mt-2.5 flex items-center gap-2 border border-divider bg-surface px-2.5 py-1.5 focus-within:border-accent">
                <Search size={13} aria-hidden="true" className="text-ink-muted" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a note or notebook…" aria-label="Find a note or notebook"
                  className="min-w-0 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-muted" />
              </div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto pb-2">
              {catalog.groups.length === 0 && <p className="px-4 py-6 text-[13px] text-ink-muted">{query ? `Nothing matches “${query}”.` : 'No notes yet — type an item on the till instead.'}</p>}
              {catalog.groups.map((g) => {
                const nbKey = g.notebook && `nb-${g.notebook.id}`;
                const nbCount = g.notebook ? ringCount((l) => l.notebookId === g.notebook.id) : 0;
                return (
                  <div key={g.key}>
                    {g.notebook ? (
                      <button type="button" onClick={() => scan(nbKey, { label: g.title, notebookId: g.notebook.id, notebook: g.subtitle })}
                        title="Scan the whole notebook" aria-label={`Scan the whole notebook ${g.title}`}
                        className={`relative flex w-full items-center gap-3 border-t border-divider bg-surface/70 px-4 pb-1.5 pt-2.5 text-left hover:bg-surface ${scanning === nbKey ? 'scan-row' : ''}`}>
                        <span className="min-w-0 flex-1">
                          <span className="label block truncate">{g.title}</span>
                          <span className="block truncate text-[11px] text-ink-muted">{g.subtitle} · scan the whole notebook</span>
                        </span>
                        {nbCount > 0 && <span className="mono flex items-center text-[11px] text-accent"><Check size={12} aria-hidden="true" />{nbCount > 1 ? `×${nbCount}` : ''}</span>}
                        <span className="relative shrink-0 text-ink"><Barcode seed={nbKey} className="block h-4 w-14" />{scanning === nbKey && <span className="scan-laser" />}</span>
                      </button>
                    ) : (
                      <p className="label border-t border-divider px-4 pb-1 pt-2.5">{g.title}</p>
                    )}
                    <ul>
                      {g.notes.map((n) => {
                        const key = `${g.key}-${n.id}`;
                        const nb = catalog.nbById.get(n.notebook_id);
                        const count = ringCount((l) => l.noteId === n.id);
                        return (
                          <li key={key}>
                            <button type="button"
                              onClick={() => scan(key, { label: (n.title || 'Untitled note').slice(0, 32), noteId: n.id, notebook: nb?.title || '' })}
                              aria-label={`Scan ${n.title || 'Untitled note'}`}
                              className={`relative flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-surface ${scanning === key ? 'scan-row' : ''}`}>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-[14px] text-ink">{n.title || 'Untitled note'}</span>
                                {g.key === 'today' && <span className="block truncate text-[11px] text-ink-muted">{nb?.title || ''}</span>}
                              </span>
                              {count > 0 && <span className="mono flex items-center text-[11px] text-accent" aria-label={`rung up ${count} time${count === 1 ? '' : 's'}`}><Check size={12} aria-hidden="true" />{count > 1 ? `×${count}` : ''}</span>}
                              <span className="relative shrink-0 text-ink-soft"><Barcode seed={n.id} className="block h-4 w-14" />{scanning === key && <span className="scan-laser" />}</span>
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
