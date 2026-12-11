import { createElement, useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import MenuList from './ContextMenu';

// Helpers for the shared right-click menu (see ContextMenu.jsx for items).

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

// 'Mod+Shift+Z' → '⇧⌘Z' on a Mac, 'Ctrl+Shift+Z' elsewhere.
export function shortcutLabel(combo) {
  if (!combo) return '';
  if (combo === '+') return '+';
  const parts = combo.split('+');
  if (!IS_MAC) return parts.map((p) => (p === 'Mod' ? 'Ctrl' : p)).join('+');
  const sym = { Mod: '⌘', Shift: '⇧', Alt: '⌥', Ctrl: '⌃', Enter: '↩', Delete: '⌫', Backspace: '⌫' };
  const mods = parts.slice(0, -1).map((p) => sym[p] || p);
  const order = ['⌃', '⌥', '⇧', '⌘'];
  mods.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  const key = parts[parts.length - 1];
  return mods.join('') + (sym[key] || key);
}

export const clean = (items) => {
  const out = [];
  (items || []).forEach((it) => {
    if (!it) return;
    if (it === '-' && (!out.length || out[out.length - 1] === '-')) return;
    out.push(it);
  });
  while (out[out.length - 1] === '-') out.pop();
  return out;
};
/**
 * const menu = useContextMenu();
 * <div onContextMenu={(e) => menu.open(e, items)}>…{menu.element}</div>
 */
export function useContextMenu() {
  const [state, setState] = useState(null); // { x, y, items, keyboard }

  const close = useCallback(() => {
    const el = state?.returnTo;
    setState(null);
    if (el && document.contains(el)) el.focus({ preventScroll: true });
  }, [state]);

  const open = useCallback((e, items) => {
    const list = clean(items);
    if (!list.length) return;
    e.preventDefault();
    e.stopPropagation();
    // Keyboard-opened menus arrive without a pointer position: anchor on the element instead.
    let x = e.clientX, y = e.clientY;
    const keyboard = !x && !y;
    if (keyboard) {
      const r = (e.currentTarget || e.target).getBoundingClientRect();
      x = r.left + 16;
      y = r.top + 16;
    }
    setState({ x, y, items: list, keyboard, returnTo: document.activeElement, origin: e.currentTarget || e.target });
  }, []);

  // Clicking elsewhere, scrolling or resizing closes it.
  useEffect(() => {
    if (!state) return undefined;
    const outside = (e) => { if (!(e.target instanceof Element) || !e.target.closest('.ctx-menu')) close(); };
    // Only a scroll that moves what the menu was opened on closes it — not,
    // say, a code editor elsewhere finishing a smooth-scroll animation.
    const origin = state.origin;
    const onScroll = (e) => {
      const t = e.target;
      if (t instanceof Element && t.closest('.ctx-menu')) return;
      if (t === document || t === document.documentElement || t === document.body || (t instanceof Element && origin instanceof Node && t.contains(origin))) close();
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', close);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('blur', close);
    };
  }, [state, close]);

  const pick = useCallback((it) => {
    close();
    it.onSelect?.();
  }, [close]);

  const element = state
    ? createPortal(
        createElement(MenuList, { items: state.items, x: state.x, y: state.y, autoFocus: state.keyboard, onPick: pick, onClose: close }),
        document.body,
      )
    : null;

  return { open, close, element, isOpen: !!state };
}

/** True when a right-click landed in a text field, where the browser's own menu (spelling, paste…) is more useful. */
export const inTextField = (e) => {
  const t = e.target instanceof Element ? e.target : e.target?.parentElement;
  if (!t) return false;
  if (t.closest('input, textarea, select')) return true;
  // The note itself is contenteditable, and embeds sit inside it with
  // contenteditable=false — only a real editable region below that counts.
  const ce = t.closest('[contenteditable]');
  return !!ce && ce.getAttribute('contenteditable') !== 'false' && !ce.classList.contains('ProseMirror');
};
