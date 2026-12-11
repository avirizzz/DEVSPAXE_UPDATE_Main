import { useEffect, useRef, useState } from 'react';
import { X, Volume2, VolumeX } from 'lucide-react';
import { useTypingPrefs, setTypingPrefs, getTypingPrefs } from '../lib/typingPrefs';
import { keyDown, keyUp } from '../lib/keySound';

/**
 * Typing feedback for the whole app:
 *  - mechanical keyboard sounds as you type (if turned on)
 *  - a small pop-up keyboard whose keycaps press down as you type (if turned on)
 * Both are switched from the editor rail or Settings; the pop-up can be
 * dragged anywhere and remembers where you left it.
 */

// A compact 60% layout. [code, label, width in key units, colour]
const LAYOUT = [
  [['Backquote', '`'], ['Digit1', '1'], ['Digit2', '2'], ['Digit3', '3'], ['Digit4', '4'], ['Digit5', '5'], ['Digit6', '6'], ['Digit7', '7'], ['Digit8', '8'], ['Digit9', '9'], ['Digit0', '0'], ['Minus', '-'], ['Equal', '='], ['Backspace', 'Back space', 2, 'orange']],
  [['Tab', 'Tab', 1.5, 'grey'], ['KeyQ', 'Q'], ['KeyW', 'W'], ['KeyE', 'E'], ['KeyR', 'R'], ['KeyT', 'T'], ['KeyY', 'Y'], ['KeyU', 'U'], ['KeyI', 'I'], ['KeyO', 'O'], ['KeyP', 'P'], ['BracketLeft', '['], ['BracketRight', ']'], ['Backslash', '\\', 1.5]],
  [['CapsLock', 'Caps', 1.75, 'grey'], ['KeyA', 'A'], ['KeyS', 'S'], ['KeyD', 'D'], ['KeyF', 'F'], ['KeyG', 'G'], ['KeyH', 'H'], ['KeyJ', 'J'], ['KeyK', 'K'], ['KeyL', 'L'], ['Semicolon', ';'], ['Quote', "'"], ['Enter', 'Enter', 2.25, 'green']],
  [['ShiftLeft', 'Shift', 2.25, 'grey'], ['KeyZ', 'Z'], ['KeyX', 'X'], ['KeyC', 'C'], ['KeyV', 'V'], ['KeyB', 'B'], ['KeyN', 'N'], ['KeyM', 'M'], ['Comma', ','], ['Period', '.'], ['Slash', '/'], ['ShiftRight', 'Shift', 2.75, 'grey']],
  [['ControlLeft', 'Ctrl', 1.25, 'grey'], ['AltLeft', 'Alt', 1.25, 'grey'], ['MetaLeft', 'Cmd', 1.25, 'grey'], ['Space', '', 7.5], ['MetaRight', 'Cmd', 1.25, 'grey'], ['AltRight', 'Alt', 1.25, 'grey'], ['ControlRight', 'Ctrl', 1.25, 'grey']],
];
const COLORS = {
  cream: ['#f2ecdc', '#d9d0b8', '#2a2723'],
  grey: ['#a9aaa7', '#85868a', '#1c1c1e'],
  orange: ['#f28457', '#d35b2e', '#2c0d03'],
  green: ['#6cc36a', '#3f9a3d', '#0f2a0e'],
};
const UNIT = 23; // px per key unit
const WIDTH = UNIT * 15 + 16;

function Keycap({ label, w = 1, color = 'cream', down }) {
  const [hi, lo, ink] = COLORS[color];
  return (
    <span
      className="relative block shrink-0 rounded-[3px] p-[2px] transition-transform duration-[60ms]"
      style={{
        width: w * UNIT - 3,
        height: UNIT - 2,
        background: `linear-gradient(180deg, ${lo}, ${hi})`,
        transform: down ? 'translateY(2px)' : 'none',
        boxShadow: down ? 'inset 0 1px 2px rgba(0,0,0,0.4), 0 0 0 1px var(--accent)' : '0 2px 0 #0e0d0c, 0 2px 3px rgba(0,0,0,0.35)',
      }}
    >
      <span className="block h-full w-full rounded-[2px]" style={{ background: down ? lo : `linear-gradient(160deg, ${hi} 30%, ${lo})`, boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.5)' }} />
      <span className="absolute left-[5px] top-[3px] font-sans font-extrabold uppercase leading-none" style={{ color: ink, fontSize: label.length > 1 ? 6.5 : 9 }}>{label}</span>
    </span>
  );
}

export default function TypingFeedback() {
  const prefs = useTypingPrefs();
  const [down, setDown] = useState(() => new Set());
  const [dragPos, setDragPos] = useState(null); // live position while dragging
  const drag = useRef(null);

  // Listen to every key, everywhere — notes, code, fields — before anything can stop it.
  useEffect(() => {
    if (!prefs.sound && !prefs.keyboard) return undefined;
    const onDown = (e) => {
      if (e.repeat) return; // a held key doesn't click again, just like a real one
      const p = getTypingPrefs();
      if (p.sound) keyDown(e.code, p.volume);
      if (p.keyboard) setDown((s) => (s.has(e.code) ? s : new Set(s).add(e.code)));
    };
    const onUp = (e) => {
      const p = getTypingPrefs();
      if (p.sound) keyUp(e.code, p.volume);
      // macOS sends no key-up for keys pressed while Cmd is held: let go of everything with Cmd
      if (p.keyboard) setDown((s) => { if (e.key === 'Meta') return new Set(); if (!s.has(e.code)) return s; const n = new Set(s); n.delete(e.code); return n; });
    };
    const clear = () => setDown(new Set());
    window.addEventListener('keydown', onDown, true);
    window.addEventListener('keyup', onUp, true);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', onDown, true);
      window.removeEventListener('keyup', onUp, true);
      window.removeEventListener('blur', clear);
    };
  }, [prefs.sound, prefs.keyboard]);

  if (!prefs.keyboard) return null;

  const pos = dragPos || prefs.pos || { right: 20, bottom: 20 };
  const startDrag = (e) => {
    if (e.button !== 0 || e.target.closest('button')) return;
    e.preventDefault();
    drag.current = { x: e.clientX, y: e.clientY, start: pos };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const moveDrag = (e) => {
    if (!drag.current) return;
    const { x, y, start } = drag.current;
    setDragPos({
      right: Math.min(window.innerWidth - 80, Math.max(-WIDTH + 80, start.right - (e.clientX - x))),
      bottom: Math.min(window.innerHeight - 40, Math.max(0, start.bottom - (e.clientY - y))),
    });
  };
  const endDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    if (dragPos) setTypingPrefs({ pos: dragPos });
    setDragPos(null);
  };

  return (
    <div
      role="region"
      aria-label="Pop-up keyboard"
      className="fixed z-[95] select-none rounded-[8px] border border-[#b9b19a] p-2 shadow-[0_10px_30px_rgba(0,0,0,0.35),inset_0_1px_0_rgba(255,255,255,0.6)]"
      style={{ right: pos.right, bottom: pos.bottom, width: WIDTH + 16, background: 'linear-gradient(180deg, #e4ddc8, #cdc5ac)' }}
    >
      <div
        className="mb-1.5 flex cursor-grab items-center justify-between px-0.5 active:cursor-grabbing"
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        title="Drag to move"
      >
        <span className="rounded-[2px] bg-[#8d8f92] px-1.5 py-[1px] font-sans text-[8px] font-extrabold tracking-[0.2em] text-[#f1f1ef] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]">DEVSPAXE · KEYS</span>
        <span className="flex items-center gap-1">
          <button type="button" onClick={() => setTypingPrefs({ sound: !prefs.sound })} aria-pressed={prefs.sound}
            aria-label={prefs.sound ? 'Turn typing sounds off' : 'Turn typing sounds on'} title={prefs.sound ? 'Typing sounds on' : 'Typing sounds off'}
            className="rounded p-0.5 text-[#4c473c] hover:bg-black/10">{prefs.sound ? <Volume2 size={13} /> : <VolumeX size={13} />}</button>
          <button type="button" onClick={() => setTypingPrefs({ keyboard: false })} aria-label="Hide the pop-up keyboard"
            className="rounded p-0.5 text-[#4c473c] hover:bg-black/10"><X size={13} /></button>
        </span>
      </div>
      <div aria-hidden="true" className="flex flex-col gap-[3px] rounded-[4px] bg-[#2b2826] p-2 shadow-[inset_0_2px_5px_rgba(0,0,0,0.7)]">
        {LAYOUT.map((row, r) => (
          <div key={r} className="flex gap-[3px]">
            {row.map(([code, label, w, color]) => <Keycap key={code} label={label} w={w} color={color} down={down.has(code)} />)}
          </div>
        ))}
      </div>
    </div>
  );
}
