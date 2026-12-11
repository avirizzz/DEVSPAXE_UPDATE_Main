import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'framer-motion';
import { MousePointer2 } from 'lucide-react';
import { currentTutorNote, getAnchor, nextHint, setOverlay, useTutorState } from '../../lib/tutor/bus';
import { nextHintLevel } from '../../lib/tutor/controller';
import { btnOutline, btnPrimary } from './ui';
import { LEVELS, MAX_HINT_LEVEL } from '../../lib/tutor/ladder';
import useTypewriter from './useTypewriter';

/**
 * The tutor's hands on the note: a pointer that glides to what the tutor is
 * talking about, a box around it, and a card with the hints.
 *
 * It draws whatever `state.overlay` says — { id, target, title, hints, level } —
 * and follows the target as the note scrolls. Nothing here takes the mouse
 * except the card. When the target is scrolled out of sight, all three hide and
 * come back when it returns.
 */

const Z = 'z-[45]'; // over the note and its toolbar (z-40); under dialogs (z-50) and the command palette (z-100)
const MOVED = 0.5; // px: smaller moves than this are not worth a render
const INFLATE = 2; // px the box stands off from the target
const GAP = 10; // px between the target and the card
const EDGE = 8; // px the card keeps from the edge of the note area
const GLIDE = { type: 'spring', stiffness: 170, damping: 24, mass: 0.9 };

const anchorKey = (target) => (target.kind === 'text' ? 'note' : target.blockId);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));

/** Where the target is right now, cut down to the part of the note that shows. Null when none of it does. */
function locate(target) {
  if (!target || typeof target !== 'object') return null;
  let found;
  try { found = getAnchor(anchorKey(target))?.resolve(target) ?? null; } catch { found = null; }
  const r = found?.rect;
  if (!r || found.visible === false) return null;

  // the note's scroll area, so the hint never draws over the terminal or a side panel
  const bounds = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  let scroller;
  try { scroller = currentTutorNote()?.scrollEl?.() ?? null; } catch { scroller = null; }
  if (scroller?.getBoundingClientRect) {
    const s = scroller.getBoundingClientRect();
    bounds.left = Math.max(bounds.left, s.left);
    bounds.top = Math.max(bounds.top, s.top);
    bounds.right = Math.min(bounds.right, s.right);
    bounds.bottom = Math.min(bounds.bottom, s.bottom);
  }

  const full = { left: r.left - INFLATE, top: r.top - INFLATE, right: r.left + r.width + INFLATE, bottom: r.top + r.height + INFLATE };
  const left = Math.max(full.left, bounds.left);
  const top = Math.max(full.top, bounds.top);
  const right = Math.min(full.right, bounds.right);
  const bottom = Math.min(full.bottom, bounds.bottom);
  if (!(right - left > 1 && bottom - top > 1)) return null;

  return {
    left, top, width: right - left, height: bottom - top,
    // which sides run on past the edge of the note area: those are drawn open
    cutTop: full.top < top - MOVED, cutBottom: full.bottom > bottom + MOVED,
    cutLeft: full.left < left - MOVED, cutRight: full.right > right + MOVED,
    bounds,
  };
}

const NUMBERS = ['left', 'top', 'width', 'height'];
const SIDES = ['left', 'top', 'right', 'bottom'];
const FLAGS = ['cutTop', 'cutBottom', 'cutLeft', 'cutRight'];
function sameSpot(a, b) {
  if (!a || !b) return a === b;
  return a.key === b.key
    && NUMBERS.every((k) => Math.abs(a[k] - b[k]) <= MOVED)
    && SIDES.every((k) => Math.abs(a.bounds[k] - b.bounds[k]) <= MOVED)
    && FLAGS.every((k) => a[k] === b[k]);
}

/** Below the target; above it when there is no room below; in the far corner when there is room for neither. */
function placeCard(spot, size) {
  const b = spot.bounds;
  const minLeft = b.left + EDGE;
  const maxLeft = Math.max(minLeft, b.right - size.w - EDGE);
  const minTop = b.top + EDGE;
  const maxTop = Math.max(minTop, b.bottom - size.h - EDGE);
  let left = clamp(spot.left, minLeft, maxLeft);
  let top;
  const below = spot.top + spot.height + GAP;
  const above = spot.top - GAP - size.h;
  if (below <= maxTop) top = below;
  else if (above >= minTop) top = above;
  else { top = maxTop; left = maxLeft; } // the target fills the view: sit bottom-right, off the start of its lines
  // and never off the screen, however small the note area is
  left = clamp(left, EDGE, Math.max(EDGE, window.innerWidth - size.w - EDGE));
  top = clamp(top, EDGE, Math.max(EDGE, window.innerHeight - size.h - EDGE));
  return { left, top };
}

function HintCard({ overlay, spot, reduced }) {
  const { title, hints, level } = overlay;
  const { messages, session } = useTutorState();
  // a ladder message (AI hint with a level) climbs the ladder; a legacy overlay walks its own hints
  const msg = messages.find((m) => m.id === overlay.id);
  const rung = Number.isInteger(msg?.level) && LEVELS[msg.level] ? LEVELS[msg.level] : null;
  const earlier = hints.slice(0, level);
  const newest = hints[level] ?? '';
  const { shown, done, skip } = useTypewriter(newest, { speed: 25, enabled: !reduced });

  const ref = useRef(null);
  const [size, setSize] = useState(null); // { w, h } once measured
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const measure = () => {
      const w = el.offsetWidth, h = el.offsetHeight;
      setSize((s) => (s && s.w === w && s.h === h ? s : { w, h }));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const showing = !!(spot && size);
  const at = showing ? placeCard(spot, size) : null;
  const hasNext = rung
    ? rung.level < MAX_HINT_LEVEL && !msg.pending && msg.problemId === session?.problemId
    : level < hints.length - 1;

  return (
    <motion.div
      ref={ref}
      role="group"
      aria-label="Spaxe AI hint"
      initial={reduced ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: showing ? 1 : 0, y: 0 }}
      transition={{ duration: reduced ? 0 : 0.18, ease: [0.2, 0, 0, 1] }}
      onClick={() => { if (!done) skip(); }}
      style={{ left: at?.left ?? 0, top: at?.top ?? 0, visibility: showing ? 'visible' : 'hidden', pointerEvents: showing ? 'auto' : 'none' }}
      className="fixed flex max-h-[min(60vh,26rem)] w-[22rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-lg border border-divider-strong bg-paper shadow-[0_4px_24px_rgba(0,0,0,0.14)]"
    >
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-[2px] bg-accent" />
      <div className="min-h-0 flex-1 overflow-y-auto px-3.5 pb-1 pt-3">
        {title || rung ? (
          <div className="mb-2 flex items-baseline justify-between gap-2">
            {title ? <p className="label break-words uppercase text-accent">{title}</p> : <span />}
            {rung ? <span className="mono shrink-0 text-[11px] font-medium text-ink-muted">L{rung.level} · {rung.label}</span> : null}
          </div>
        ) : null}
        {/* The typed text is for the eye; a screen reader gets the whole hint from the live copy. */}
        <div aria-hidden="true" className="flex flex-col gap-1.5">
          {earlier.map((hint, i) => (
            <p key={i} className="whitespace-pre-wrap break-words text-[12.5px] leading-snug text-ink-muted">{hint}</p>
          ))}
          <p className={`whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-ink ${done ? '' : 'cursor-pointer'}`}>
            {shown}
            {!done && <span className="ml-px inline-block h-[1em] w-[2px] translate-y-[2px] animate-pulse bg-accent" />}
            {/* the rest is laid out but unseen, so the card is its final size from the first letter */}
            {!done && <span className="opacity-0">{newest.slice(shown.length)}</span>}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center justify-end gap-1.5 px-3.5 pb-3 pt-2">
        {hasNext && (
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => { e.stopPropagation(); if (rung) nextHintLevel(); else nextHint(); }}
            className={btnOutline}
          >
            {rung ? 'Another hint' : `Another hint (${level + 2}/${hints.length})`}
          </button>
        )}
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => { e.stopPropagation(); setOverlay(null); }}
          className={btnPrimary}
        >
          Got it
        </button>
      </div>
    </motion.div>
  );
}

export default function TutorOverlay() {
  const { overlay } = useTutorState();
  const reduced = !!useReducedMotion();
  const target = overlay?.target ?? null;
  const active = overlay !== null;
  const targetKey = target ? JSON.stringify(target) : '';

  // Where the target is, as last measured: { key, left, top, width, height, cut…, bounds }.
  const [spot, setSpot] = useState(null);
  const spotRef = useRef(null);

  // The pointer is at (tx + ox, ty + oy): t follows the target frame by frame,
  // o is what is left of a glide and springs to zero. A glide that is under way
  // when the note scrolls therefore still lands on the target.
  const tx = useMotionValue(0), ty = useMotionValue(0);
  const ox = useMotionValue(0), oy = useMotionValue(0);
  const x = useTransform([tx, ox], ([a, b]) => a + b);
  const y = useTransform([ty, oy], ([a, b]) => a + b);
  const pointer = useRef({ placed: false, key: null }); // has it been anywhere yet, and which target it last went to

  useEffect(() => {
    if (!target) return undefined;
    const key = JSON.stringify(target);
    let raf = 0;
    let glides = [];
    const stopGlide = () => { glides.forEach((g) => g.stop()); glides = []; };

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const found = locate(target);
      const next = found ? { key, ...found } : null;

      if (next) {
        // the pointer's tip: just left of the target, half-way down what shows of it
        const px = Math.max(next.left - 5, Math.min(next.bounds.left + 50, next.left + 14));
        const py = next.top + next.height / 2;
        const p = pointer.current;
        if (p.key !== key) {
          // a new target: glide from where the pointer is, or in from the tutor's side the first time
          const from = p.placed
            ? { x: clamp(x.get(), 0, window.innerWidth), y: clamp(y.get(), 0, window.innerHeight) }
            : { x: window.innerWidth - 36, y: clamp(py + 80, 40, window.innerHeight - 40) };
          stopGlide();
          tx.set(px); ty.set(py);
          if (reduced) { ox.set(0); oy.set(0); }
          else {
            ox.set(from.x - px); oy.set(from.y - py);
            glides = [animate(ox, 0, GLIDE), animate(oy, 0, GLIDE)];
          }
          p.key = key; p.placed = true;
        } else {
          tx.set(px); ty.set(py); // same target, so this is scrolling: stay on it
        }
      }

      if (!sameSpot(spotRef.current, next)) { spotRef.current = next; setSpot(next); }
    };

    const start = () => { if (!raf && document.visibilityState !== 'hidden') raf = requestAnimationFrame(frame); };
    const stop = () => { if (raf) cancelAnimationFrame(raf); raf = 0; };
    const onVisibility = () => { if (document.visibilityState === 'hidden') stop(); else start(); };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', onVisibility);
      // settle where the glide was heading, so the next one starts from the target
      stopGlide(); ox.set(0); oy.set(0);
    };
  }, [target, reduced, tx, ty, ox, oy, x, y]);

  // Esc takes the hint off — unless something else has a better claim to the key.
  useEffect(() => {
    if (!active) return undefined;
    const onKey = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return;
      const focused = document.activeElement;
      if (focused?.closest?.('[role="dialog"], [role="menu"], [role="listbox"]')) return;
      if (document.querySelector('[aria-modal="true"], .suggest-widget.visible, .find-widget.visible')) return;
      e.preventDefault(); // tells later listeners this Esc has been used
      setOverlay(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [active]);

  if (typeof document === 'undefined') return null;

  // a measurement of the last target must not place this one
  const here = active && spot && spot.key === targetKey ? spot : null;
  const fade = { duration: reduced ? 0 : 0.16, ease: [0.2, 0, 0, 1] };

  return createPortal(
    <>
      {/* Always in the page, so a screen reader hears a hint when it arrives. Plain text only. */}
      <div aria-live="polite" className="sr-only">
        {overlay && (
          <>
            {overlay.title ? <p>{overlay.title}</p> : null}
            {overlay.hints.slice(0, overlay.level + 1).map((hint, i) => <p key={i}>{hint}</p>)}
          </>
        )}
      </div>

      {overlay && (
        <div className={`pointer-events-none fixed inset-0 ${Z}`} data-tutor-overlay="">
          {here && (
            <motion.div
              key={targetKey}
              aria-hidden="true"
              initial={reduced ? false : { opacity: 0, scale: 1.04 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 260, damping: 22, delay: 0.12 }}
              style={{
                left: here.left, top: here.top, width: here.width, height: here.height,
                borderTopWidth: here.cutTop ? 0 : 1.5, borderBottomWidth: here.cutBottom ? 0 : 1.5,
                borderLeftWidth: here.cutLeft ? 0 : 1.5, borderRightWidth: here.cutRight ? 0 : 1.5,
              }}
              className="fixed rounded-[4px] border-solid border-accent bg-accent/10 shadow-[0_0_0_4px_color-mix(in_srgb,var(--accent)_14%,transparent)]"
            />
          )}

          <HintCard key={overlay.id} overlay={overlay} spot={here} reduced={reduced} />

          <motion.div
            aria-hidden="true"
            initial={false}
            animate={{ opacity: here ? 1 : 0 }}
            transition={fade}
            style={{ x, y }}
            className="fixed left-0 top-0 h-0 w-0"
          >
            <motion.div
              animate={reduced || !here ? { x: 0 } : { x: [0, 3, 0] }}
              transition={reduced || !here ? { duration: 0 } : { duration: 2.4, ease: 'easeInOut', repeat: Infinity, delay: 0.8 }}
              className="absolute left-0 top-0 h-0 w-0"
            >
              {/* mirrored, so it points in at the target from the margin; the tip is at this box's corner */}
              <MousePointer2
                size={20}
                strokeWidth={1.5}
                className="absolute -left-[17px] -top-[3px] -scale-x-100 fill-accent text-paper drop-shadow-[0_1px_2px_rgba(0,0,0,0.3)]"
              />
              <span className="absolute right-[9px] top-[15px] whitespace-nowrap rounded-full bg-accent px-1.5 py-[1px] text-[10px] font-semibold leading-[1.5] text-accent-ink shadow-[0_1px_3px_rgba(0,0,0,0.25)]">
                Spaxe AI
              </span>
            </motion.div>
          </motion.div>
        </div>
      )}
    </>,
    document.body,
  );
}
