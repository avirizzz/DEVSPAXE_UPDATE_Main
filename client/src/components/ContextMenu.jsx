import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronRight } from 'lucide-react';
import { clean, shortcutLabel } from './contextMenuUtils';

/**
 * Right-click menu shared by every block. Items:
 *   { label, icon, shortcut, onSelect, disabled, danger, checked, submenu: [items], swatch }
 *   '-'                      a divider
 *   { heading: 'Text' }      a small section heading
 * Falsy entries are skipped, so menus can be built with `cond && item`.
 *
 * Keyboard: ↑/↓ move, → opens a submenu, ← / Esc go back, Enter/Space pick,
 * Home/End jump, Tab closes. It also opens from the keyboard (Shift+F10 or
 * the Menu key) and returns focus to wherever it was opened from.
 */

const actionable = (it) => it && it !== '-' && !it.heading && !it.disabled;

export default function MenuList({ items, x, y, onPick, onClose, depth = 0, autoFocus, flipX }) {
  const ref = useRef(null);
  const [pos, setPos] = useState({ left: x, top: y, ready: false });
  const [active, setActive] = useState(() => (autoFocus ? items.findIndex(actionable) : -1));
  const [openSub, setOpenSub] = useState(null); // { index, x, y, focus }
  const itemRefs = useRef([]);

  // Keep inside the viewport: flip left of the parent / above the pointer when there's no room.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight;
    let left = x, top = y;
    if (left + r.width > vw - 8) left = flipX != null ? flipX - r.width + 4 : vw - r.width - 8;
    if (top + r.height > vh - 8) top = Math.max(8, vh - r.height - 8);
    setPos({ left: Math.max(8, left), top: Math.max(8, top), ready: true });
  }, [x, y, flipX]);

  // Opened with the mouse, nothing is highlighted yet but the arrow keys still work.
  useEffect(() => {
    if (!pos.ready) return;
    if (active >= 0) itemRefs.current[active]?.focus({ preventScroll: true });
    else if (depth === 0) ref.current?.focus({ preventScroll: true });
  }, [active, pos.ready, depth]);

  const move = (dir) => {
    if (!items.some(actionable)) return;
    let i = active;
    for (let n = 0; n < items.length; n++) {
      i = (i + dir + items.length) % items.length;
      if (actionable(items[i])) break;
    }
    setActive(i);
  };

  const openSubmenu = (i, focus) => {
    const el = itemRefs.current[i];
    if (!el) return;
    const r = el.getBoundingClientRect();
    setOpenSub({ index: i, x: r.right - 4, y: r.top - 5, flipX: r.left, focus });
  };

  const activate = (i) => {
    const it = items[i];
    if (!actionable(it)) return;
    if (it.submenu) { openSubmenu(i, true); return; }
    onPick(it);
  };

  const onKeyDown = (e) => {
    e.stopPropagation();
    if (openSub?.focus) return; // the submenu has the keyboard
    if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(items.findIndex(actionable)); }
    else if (e.key === 'End') { e.preventDefault(); const r = [...items].reverse().findIndex(actionable); setActive(items.length - 1 - r); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(active); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); if (items[active]?.submenu) openSubmenu(active, true); }
    else if (e.key === 'ArrowLeft' || e.key === 'Escape') { e.preventDefault(); onClose(depth > 0 && e.key === 'ArrowLeft' ? 'back' : 'all'); }
    else if (e.key === 'Tab') { e.preventDefault(); onClose('all'); }
  };

  return (
    <>
      <div
        ref={ref}
        role="menu"
        tabIndex={-1}
        aria-orientation="vertical"
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
        style={{ left: pos.left, top: pos.top, visibility: pos.ready ? 'visible' : 'hidden' }}
        className={`ctx-menu ${pos.ready ? 'pop-in' : ''} origin-top-left fixed z-[200] max-h-[min(70vh,520px)] min-w-[210px] max-w-[300px] overflow-y-auto rounded-lg border border-app-border-strong bg-surface-hover py-1 text-[13px] shadow-xl outline-none`}
      >
        {items.map((it, i) => {
          if (it === '-') return <div key={`d${i}`} role="separator" className="mx-2 my-1 h-px bg-divider" />;
          if (it.heading) return <div key={`h${i}`} className="px-3 pb-0.5 pt-1.5 text-[10px] font-semibold uppercase tracking-wider text-ink-muted">{it.heading}</div>;
          const Icon = it.icon;
          const isActive = i === active;
          return (
            <button
              key={`${it.label}-${i}`}
              ref={(el) => { itemRefs.current[i] = el; }}
              type="button"
              role={it.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={it.checked !== undefined ? !!it.checked : undefined}
              aria-haspopup={it.submenu ? 'menu' : undefined}
              aria-expanded={it.submenu ? openSub?.index === i : undefined}
              aria-disabled={it.disabled || undefined}
              tabIndex={isActive ? 0 : -1}
              // move, not enter: a menu that opens under a still pointer shouldn't pop a submenu by itself
              onMouseMove={() => {
                if (active === i && (!it.submenu || openSub?.index === i)) return;
                setActive(actionable(it) ? i : -1);
                if (it.submenu && actionable(it)) openSubmenu(i, false);
                else setOpenSub(null);
              }}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => activate(i)}
              className={`flex w-full items-center gap-2.5 px-3 py-1.5 text-left outline-none ${
                it.disabled ? 'cursor-default text-ink-muted/60' : it.danger ? 'text-danger' : 'text-ink'
              } ${isActive && !it.disabled ? (it.danger ? 'bg-danger-wash' : 'bg-surface-sunk') : ''}`}
            >
              <span className="flex w-4 shrink-0 justify-center">
                {it.swatch ? (
                  <span className="h-3 w-3 rounded-full border border-divider-strong" style={{ background: it.swatch }} />
                ) : it.checked ? (
                  <Check size={13} />
                ) : Icon ? (
                  <Icon size={14} className={it.danger ? '' : 'text-ink-soft'} />
                ) : null}
              </span>
              <span className="min-w-0 flex-1 truncate">{it.label}</span>
              {it.swatch && it.checked && <Check size={13} className="shrink-0 text-ink-soft" />}
              {it.shortcut && <span className="shrink-0 pl-3 font-mono text-[11px] text-ink-muted">{shortcutLabel(it.shortcut)}</span>}
              {it.submenu && <ChevronRight size={13} className="shrink-0 text-ink-muted" />}
            </button>
          );
        })}
      </div>
      {openSub && items[openSub.index]?.submenu && (
        <MenuList
          key={openSub.index}
          items={clean(items[openSub.index].submenu)}
          x={openSub.x}
          y={openSub.y}
          depth={depth + 1}
          autoFocus={openSub.focus}
          flipX={openSub.flipX}
          onPick={onPick}
          onClose={(how) => {
            setOpenSub(null);
            if (how === 'back') itemRefs.current[openSub.index]?.focus({ preventScroll: true });
            else onClose(how);
          }}
        />
      )}
    </>
  );
}

