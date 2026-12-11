import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Keyboard, Braces, X } from 'lucide-react';
import { renderMath, MATH_PALETTE } from '../../lib/mathText';

/**
 * The formula editor: a MathLive field you type into like a calculator —
 * `/` makes a fraction, `^` a power, `sqrt`, `alpha`, `<=`, `->` turn into
 * their symbols — plus a palette of common pieces, an on-screen math
 * keyboard, and the raw LaTeX for anyone who wants it. Enter or clicking
 * away saves; Esc cancels.
 *
 * MathLive is loaded only when a formula is first edited. If it can't load
 * (offline), the LaTeX box with a live preview still works.
 */

const FONTS = 'https://cdn.jsdelivr.net/npm/mathlive@0.111.0/fonts/';
const WIDTH = 440;

export default function MathEditor({ initial, display, anchorRef, onDone, onCancel }) {
  const panelRef = useRef(null);
  const hostRef = useRef(null);
  const fieldRef = useRef(null);
  const [latex, setLatex] = useState(initial || '');
  const [showLatex, setShowLatex] = useState(false);
  const [failed, setFailed] = useState(false);
  const [place, setPlace] = useState(null);
  const latexRef = useRef(latex);
  const done = useRef(onDone);
  const cancel = useRef(onCancel);
  useEffect(() => { latexRef.current = latex; done.current = onDone; cancel.current = onCancel; });

  // under the formula, kept on screen
  useLayoutEffect(() => {
    const measure = () => {
      const anchor = anchorRef.current;
      if (!anchor) return;
      const r = anchor.getBoundingClientRect();
      const width = Math.min(WIDTH, window.innerWidth - 16);
      const left = Math.max(8, Math.min(window.innerWidth - width - 8, display ? r.left + r.width / 2 - width / 2 : r.left));
      const below = r.bottom + 8;
      const h = panelRef.current?.offsetHeight || 260;
      const top = below + h > window.innerHeight - 8 && r.top - h - 8 > 8 ? r.top - h - 8 : below;
      setPlace({ top, left, width });
    };
    measure();
    window.addEventListener('scroll', measure, true);
    window.addEventListener('resize', measure);
    return () => { window.removeEventListener('scroll', measure, true); window.removeEventListener('resize', measure); };
  }, [anchorRef, display, showLatex]);

  // the MathLive field
  useEffect(() => {
    let field = null;
    let cancelled = false;
    import('mathlive').then(({ MathfieldElement }) => {
      if (cancelled || !hostRef.current) return;
      MathfieldElement.fontsDirectory = FONTS;
      MathfieldElement.soundsDirectory = null;
      field = new MathfieldElement();
      field.value = initial || '';
      field.mathVirtualKeyboardPolicy = 'manual';
      field.smartFence = true;
      field.setAttribute('aria-label', 'Formula');
      field.className = 'math-editor-field';
      field.addEventListener('input', () => setLatex(field.value));
      // before MathLive sees them: Enter saves, Esc cancels
      field.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopPropagation(); done.current(field.value); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancel.current(); }
      }, { capture: true });
      hostRef.current.appendChild(field);
      fieldRef.current = field;
      requestAnimationFrame(() => field.focus());
    }).catch(() => { if (!cancelled) { setFailed(true); setShowLatex(true); } });
    return () => {
      cancelled = true;
      try { window.mathVirtualKeyboard?.hide(); } catch { /* not loaded */ }
      field?.remove();
    };
  }, [initial]);

  // clicking anywhere else saves (but not the on-screen math keyboard)
  useEffect(() => {
    const onDown = (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      if (panelRef.current?.contains(t) || t.closest('.ML__keyboard, .MLK__backdrop, .ui-menu-container') || anchorRef.current?.contains(t)) return;
      done.current(latexRef.current);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [anchorRef]);

  const insert = (template) => {
    const f = fieldRef.current;
    if (f) { f.executeCommand(['insert', template, { selectionMode: 'placeholder', focus: true }]); f.focus(); return; }
    setLatex((l) => `${l}${template.replace(/#[@?0]/g, '')}`);
  };
  const setFromLatex = (value) => {
    setLatex(value);
    if (fieldRef.current) fieldRef.current.value = value;
  };
  const toggleKeyboard = () => {
    const kb = window.mathVirtualKeyboard;
    if (!kb) return;
    fieldRef.current?.focus();
    if (kb.visible) kb.hide(); else kb.show();
  };

  return createPortal(
    <div
      ref={panelRef}
      role="dialog"
      aria-label={display ? 'Edit formula' : 'Edit inline formula'}
      className="math-editor fixed z-[300] rounded-xl border border-app-border-strong bg-paper p-2.5 shadow-2xl"
      style={{ top: place?.top ?? -9999, left: place?.left ?? 0, width: place?.width ?? WIDTH }}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); cancel.current(); } }}
    >
      {!failed && <div ref={hostRef} className="rounded-lg border border-app-border bg-surface px-2 py-1 text-[1.15rem] focus-within:border-[var(--accent)]" />}

      <div className="mt-2 flex flex-wrap gap-1" role="toolbar" aria-label="Insert into the formula">
        {MATH_PALETTE.map(([face, template, tip]) => (
          <button key={tip} type="button" title={tip} aria-label={tip} onMouseDown={(e) => e.preventDefault()} onClick={() => insert(template)}
            className="flex h-7 min-w-[1.9rem] items-center justify-center rounded border border-app-border bg-surface px-1 text-[11px] text-ink hover:border-[var(--accent)] hover:bg-accent-wash"
            dangerouslySetInnerHTML={{ __html: renderMath(face) }} />
        ))}
      </div>

      {showLatex && (
        <div className="mt-2">
          <textarea value={latex} onChange={(e) => setFromLatex(e.target.value)} spellCheck={false} aria-label="LaTeX"
            onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || failed)) { e.preventDefault(); done.current(latex); } }}
            placeholder="\frac{a}{b}"
            className="h-16 w-full resize-y rounded-md border border-app-border bg-surface-sunk p-2 font-mono text-xs text-ink outline-none focus:border-[var(--accent)]" />
          {failed && latex && <div className="mt-1 overflow-x-auto text-center" dangerouslySetInnerHTML={{ __html: renderMath(latex, display) }} />}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-[10px] leading-snug text-ink-muted">
          {failed ? 'Write LaTeX, e.g. \\frac{a}{b}, x^2, \\sqrt{x}' : <>Type it like a calculator: <b>/</b> fraction · <b>^</b> power · <b>sqrt</b> · <b>alpha</b> · <b>&lt;=</b> · <b>Enter</b> to finish</>}
        </p>
        <div className="flex shrink-0 items-center gap-1">
          {!failed && (
            <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={toggleKeyboard} title="On-screen math keyboard" aria-label="On-screen math keyboard"
              className="rounded p-1.5 text-ink-muted hover:bg-surface-sunk hover:text-ink"><Keyboard size={14} /></button>
          )}
          <button type="button" onClick={() => setShowLatex((v) => !v)} title="Show the LaTeX" aria-label="Show the LaTeX" aria-pressed={showLatex}
            className={`rounded p-1.5 ${showLatex ? 'bg-accent-wash text-[var(--accent)]' : 'text-ink-muted hover:bg-surface-sunk hover:text-ink'}`}><Braces size={14} /></button>
          <button type="button" onClick={() => done.current('')} title="Remove this formula" aria-label="Remove this formula"
            className="rounded p-1.5 text-ink-muted hover:bg-danger-wash hover:text-danger"><X size={14} /></button>
          <button type="button" onClick={() => done.current(latex)} className="flex items-center gap-1 rounded-md bg-[var(--accent)] px-2.5 py-1 text-xs font-medium text-accent-ink hover:opacity-90">
            <Check size={13} /> Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
