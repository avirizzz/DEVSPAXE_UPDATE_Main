import { Scissors, Copy, ClipboardPaste, TextSelect, MessageSquareCode, Wand, Search, Replace, Pencil } from 'lucide-react';

/**
 * Cut/copy/paste and editing commands for a Monaco editor, for the
 * right-click menus of code-like blocks (Monaco's own menu is turned off —
 * it can't sit inside the note's menus and theme).
 */
export function makeEditorActions(getEditor) {
  const selectedText = () => {
    const e = getEditor();
    const sel = e?.getSelection();
    if (!e || !sel) return '';
    // nothing selected: the whole line, like VS Code
    return sel.isEmpty() ? `${e.getModel().getLineContent(sel.startLineNumber)}\n` : e.getModel().getValueInRange(sel);
  };
  return {
    copy: () => navigator.clipboard.writeText(selectedText()).catch(() => {}),
    cut: () => {
      const e = getEditor();
      if (!e) return;
      const sel = e.getSelection();
      const range = sel.isEmpty()
        ? { startLineNumber: sel.startLineNumber, startColumn: 1, endLineNumber: sel.startLineNumber + 1, endColumn: 1 }
        : sel;
      navigator.clipboard.writeText(selectedText()).catch(() => {});
      e.executeEdits('menu', [{ range, text: '', forceMoveMarkers: true }]);
      e.focus();
    },
    paste: async () => {
      const e = getEditor();
      if (!e) return;
      try {
        const text = await navigator.clipboard.readText();
        e.executeEdits('menu', [{ range: e.getSelection(), text, forceMoveMarkers: true }]);
        e.focus();
      } catch { /* clipboard permission denied — Cmd/Ctrl+V still works */ }
    },
    trigger: (id) => { const e = getEditor(); if (!e) return; e.focus(); e.trigger('menu', id, null); },
  };
}

/** The editing section of a code block's menu. */
export function editorMenuItems(actions, { readOnly = false, formattable = false, comments = true } = {}) {
  return [
    !readOnly && { label: 'Cut', icon: Scissors, shortcut: 'Mod+X', onSelect: actions.cut },
    { label: 'Copy', icon: Copy, shortcut: 'Mod+C', onSelect: actions.copy },
    !readOnly && { label: 'Paste', icon: ClipboardPaste, shortcut: 'Mod+V', onSelect: actions.paste },
    { label: 'Select all', icon: TextSelect, shortcut: 'Mod+A', onSelect: () => actions.trigger('editor.action.selectAll') },
    '-',
    !readOnly && comments && { label: 'Toggle comment', icon: MessageSquareCode, shortcut: 'Mod+/', onSelect: () => actions.trigger('editor.action.commentLine') },
    !readOnly && { label: 'Format code', icon: Wand, shortcut: 'Shift+Alt+F', disabled: !formattable, onSelect: () => actions.trigger('editor.action.formatDocument') },
    { label: 'Find', icon: Search, shortcut: 'Mod+F', onSelect: () => actions.trigger('actions.find') },
    !readOnly && { label: 'Find and replace', icon: Replace, onSelect: () => actions.trigger('editor.action.startFindReplaceAction') },
    !readOnly && { label: 'Change all occurrences', icon: Pencil, shortcut: 'Mod+F2', onSelect: () => actions.trigger('editor.action.changeAll') },
  ];
}
