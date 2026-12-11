import { useEffect, useRef, useState } from 'react';
import { useTerminalState } from '../../lib/terminal/bus';
import { useTutorState, selectPanelVisible } from '../../lib/tutor/bus';
import { ChevronsUpDown, ChevronsDownUp, Keyboard, Highlighter } from 'lucide-react';
import { useContextMenu } from '../contextMenuUtils';
import { useTypingPrefs } from '../../lib/typingPrefs';
import { typingMenuItems } from '../typingMenu';
import { useNotePrefs, setNotePrefs } from '../../lib/notePrefs';
import { FORMAT_ACTIONS, QUICK_FORMAT_IDS, ALIGN_ACTIONS } from './FormatActions';
import { shortcutLabel } from '../contextMenuUtils';
import FontSizeControl from './FontSizeControl';
import { formatFontSize, selectionFontSize } from './FontSize';

const QUICK_INSERT_TYPES = ['code', 'diagram'];

function RailBtn({ onClick, active, title, icon: Icon, label, showLabel }) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={title}
      aria-pressed={active ?? undefined}
      className={`flex items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors w-full ${
        active ? 'text-primary bg-primary/10' : 'text-ink-muted hover:text-ink hover:bg-surface-sunk'
      }`}
    >
      <Icon size={14} className="shrink-0" />
      {showLabel && <span className="truncate">{label}</span>}
    </button>
  );
}

/**
 * Always-on quick-access rail — distinct from FormatToolbar's BubbleMenu
 * (which only appears on text selection). Fixed to the right edge so it's
 * reachable from anywhere in the note without hunting for it. Collapsed
 * by default to the handful of most-used actions (bold/italic/inline
 * code + the two most common inserts); click the chevron to expand into
 * the full set — every FORMAT_ACTIONS entry plus every insertable block
 * type, each with a visible label once there's room for one.
 */
export default function EditorToolbar({ editor, commands = [] }) {
  const [expanded, setExpanded] = useState(false);
  const sizeInputRef = useRef(null);
  const typing = useTypingPrefs();
  const terminal = useTerminalState();
  // On wide screens the tutor panel (w-80) sits at the right edge: stay clear of it.
  const tutor = useTutorState();
  const tutorPanel = selectPanelVisible(tutor);
  const { codeWords } = useNotePrefs();
  const codeWordsTitle = codeWords ? 'Code words in text are highlighted — turn off' : 'Highlight code words in text (if, this.next, arr[i])';
  const typingMenu = useContextMenu();
  const openTyping = (e) => typingMenu.open(e, typingMenuItems(typing));
  const focusSizeRef = useRef(false);
  // editor.isActive(...)/doc content can change without this component's
  // own props changing (BubbleMenu/EditorContent re-render on Tiptap's own
  // schedule; a plain sibling component doesn't) — re-render on every
  // transaction so active-state highlighting (bold/heading/etc) stays correct.
  const [, forceUpdate] = useState(0);
  useEffect(() => {
    if (!editor) return;
    const rerender = () => forceUpdate((n) => n + 1);
    editor.on('transaction', rerender);
    editor.on('selectionUpdate', rerender);
    return () => {
      editor.off('transaction', rerender);
      editor.off('selectionUpdate', rerender);
    };
  }, [editor]);

  // The collapsed rail's size button expands the rail, then puts the
  // cursor in the size box that just appeared.
  useEffect(() => {
    if (expanded && focusSizeRef.current) {
      focusSizeRef.current = false;
      sizeInputRef.current?.focus();
    }
  }, [expanded]);

  if (!editor) return null;

  const quickFormats = FORMAT_ACTIONS.filter((a) => QUICK_FORMAT_IDS.includes(a.id));
  const quickCommands = commands.filter((c) => QUICK_INSERT_TYPES.includes(c.type));
  const formatsToShow = expanded ? FORMAT_ACTIONS : quickFormats;
  const commandsToShow = expanded ? commands : quickCommands;

  // stay centred in the part of the screen the note still has when the terminal is docked below
  if (terminal.open && terminal.maximized) return null;
  return (
    <div
      className={`fixed right-4 ${tutorPanel ? 'lg:right-[21rem]' : ''} top-1/2 -translate-y-1/2 z-40 flex flex-col gap-1 rounded-xl border border-app-border-strong bg-surface-hover shadow-lg transition-all ${
        expanded ? 'w-44 p-2' : 'w-10 p-1 items-center'
      }`}
      style={terminal.open ? { top: `calc((100vh - ${terminal.height}px) / 2)`, maxHeight: `calc(100vh - ${terminal.height}px - 16px)`, overflowY: 'auto' } : undefined}
    >
      {expanded ? (
        <FontSizeControl editor={editor} inputRef={sizeInputRef} className="mb-1" />
      ) : (
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => { focusSizeRef.current = true; setExpanded(true); }}
          title="Font size"
          aria-label={`Font size ${formatFontSize(selectionFontSize(editor)) || 'mixed'} points — change`}
          className="flex h-8 w-8 items-center justify-center rounded-md border border-divider text-[11px] tabular-nums text-ink-soft hover:border-divider-strong hover:text-ink transition-colors"
        >
          {formatFontSize(selectionFontSize(editor)) || '–'}
        </button>
      )}

      {formatsToShow.map((action) => {
        const Icon = action.icon;
        return expanded ? (
          <RailBtn
            key={action.id}
            icon={Icon}
            label={action.label}
            title={action.label}
            active={action.isActive(editor)}
            onClick={() => action.run(editor)}
            showLabel
          />
        ) : (
          <button
            key={action.id}
            type="button"
            onClick={() => action.run(editor)}
            title={action.label}
            aria-label={action.label}
            aria-pressed={action.isActive(editor)}
            className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
              action.isActive(editor) ? 'text-primary bg-primary/10' : 'text-ink-muted hover:text-ink hover:bg-surface-sunk'
            }`}
          >
            <Icon size={14} />
          </button>
        );
      })}

      {/* Alignment: all four side by side when expanded; collapsed, one
          button showing the current alignment that steps to the next. */}
      {expanded ? (
        <div className="mt-1 flex items-center justify-between gap-0.5" role="group" aria-label="Text alignment">
          {ALIGN_ACTIONS.map((a) => {
            const Icon = a.icon;
            const on = a.isActive(editor);
            return (
              <button key={a.id} type="button" onClick={() => a.run(editor)} title={`${a.label} (${shortcutLabel(a.shortcut)})`} aria-label={a.label} aria-pressed={on}
                className={`flex h-7 flex-1 items-center justify-center rounded-md transition-colors ${on ? 'text-primary bg-primary/10' : 'text-ink-muted hover:text-ink hover:bg-surface-sunk'}`}>
                <Icon size={14} />
              </button>
            );
          })}
        </div>
      ) : (() => {
        const i = Math.max(0, ALIGN_ACTIONS.findIndex((a) => a.isActive(editor)));
        const cur = ALIGN_ACTIONS[i];
        const next = ALIGN_ACTIONS[(i + 1) % ALIGN_ACTIONS.length];
        const Icon = cur.icon;
        return (
          <button type="button" onClick={() => next.run(editor)} title={`${cur.label} — click for ${next.label.toLowerCase()}`} aria-label={`Text alignment: ${cur.label}. Change to ${next.label}`}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-surface-sunk hover:text-ink">
            <Icon size={14} />
          </button>
        );
      })()}

      <div className={expanded ? 'h-px bg-divider my-1' : 'w-5 h-px bg-divider my-0.5'} />

      {commandsToShow.map((command) => {
        const Icon = command.icon;
        return expanded ? (
          <RailBtn
            key={command.type}
            icon={Icon}
            label={command.label}
            title={`Insert ${command.label}`}
            onClick={() => command.run(editor)}
            showLabel
          />
        ) : (
          <button
            key={command.type}
            type="button"
            onClick={() => command.run(editor)}
            title={`Insert ${command.label}`}
            aria-label={`Insert ${command.label}`}
            className="flex h-8 w-8 items-center justify-center rounded-md text-ink-muted hover:text-ink hover:bg-surface-sunk transition-colors"
          >
            <Icon size={14} />
          </button>
        );
      })}

      <div className={expanded ? 'h-px bg-divider my-1' : 'w-5 h-px bg-divider my-0.5'} />

      {expanded ? (
        <RailBtn icon={Highlighter} label="Code words" title={codeWordsTitle} onClick={() => setNotePrefs({ codeWords: !codeWords })} active={codeWords} showLabel />
      ) : (
        <button type="button" onClick={() => setNotePrefs({ codeWords: !codeWords })} title={codeWordsTitle} aria-label="Highlight code words in text" aria-pressed={codeWords}
          className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${codeWords ? 'text-primary bg-primary/10' : 'text-ink-muted hover:text-ink hover:bg-surface-sunk'}`}>
          <Highlighter size={14} />
        </button>
      )}
      {expanded ? (
        <RailBtn icon={Keyboard} label="Typing feel" title="Typing sounds and the pop-up keyboard" onClick={openTyping} active={typing.sound || typing.keyboard} showLabel />
      ) : (
        <button type="button" onClick={openTyping} title="Typing sounds and the pop-up keyboard" aria-label="Typing sounds and the pop-up keyboard" aria-haspopup="menu"
          className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${typing.sound || typing.keyboard ? 'text-primary bg-primary/10' : 'text-ink-muted hover:text-ink hover:bg-surface-sunk'}`}>
          <Keyboard size={14} />
        </button>
      )}

      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        title={expanded ? 'Collapse toolbar' : 'More options'}
        aria-label={expanded ? 'Collapse toolbar' : 'Expand toolbar for more options'}
        aria-expanded={expanded}
        className={`flex items-center justify-center rounded-md text-ink-muted hover:text-primary hover:bg-surface-sunk transition-colors ${expanded ? 'w-full gap-2 px-2 py-1.5 text-xs' : 'h-8 w-8'}`}
      >
        {expanded ? <ChevronsDownUp size={14} /> : <ChevronsUpDown size={14} />}
        {expanded && <span>Fewer options</span>}
      </button>
      {typingMenu.element}
    </div>
  );
}
