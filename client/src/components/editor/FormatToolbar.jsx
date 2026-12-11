import { BubbleMenu } from '@tiptap/react';
import { Sigma } from 'lucide-react';
import { FORMAT_ACTIONS, ALIGN_ACTIONS } from './FormatActions';
import { shortcutLabel } from '../contextMenuUtils';
import FontSizeControl from './FontSizeControl';
import CodeWordButton from './CodeWordButton';

function Btn({ onClick, active, title, label, children }) {
  return (
    <button
      onMouseDown={(e) => { e.preventDefault(); onClick(); }}
      title={title}
      aria-label={label || title}
      aria-pressed={!!active}
      className={`p-1.5 rounded text-xs transition-colors ${active ? 'text-primary bg-divider' : 'text-ink-soft hover:text-ink hover:bg-surface-sunk'}`}
    >
      {children}
    </button>
  );
}

/**
 * TextBlock.jsx's old per-block hover toolbar (H1/H2/H3/paragraph/bullet
 * + bold/italic/underline/code) had a natural home — it sat above a
 * single, bounded block. In a continuous document there's no single
 * block to hover; a BubbleMenu (appears on text selection) is Tiptap's
 * documented equivalent and covers the same operations, just triggered
 * by selecting text instead of hovering a block. See also EditorToolbar
 * for the always-on equivalent of the same FORMAT_ACTIONS list.
 */
export default function FormatToolbar({ editor }) {
  if (!editor) return null;

  return (
    <BubbleMenu
      editor={editor}
      tippyOptions={{ duration: 100, maxWidth: 'none' }}
      className="pop-in origin-bottom flex max-w-[calc(100vw-24px)] flex-wrap items-center gap-0.5 bg-surface-hover border border-app-border-strong rounded-lg px-1 py-0.5 shadow-lg"
    >
      <FontSizeControl editor={editor} />
      <span className="mx-1 h-5 w-px bg-divider" aria-hidden="true" />
      {FORMAT_ACTIONS.map((action) => {
        const Icon = action.icon;
        return (
          <Btn key={action.id} onClick={() => action.run(editor)} active={action.isActive(editor)} title={action.label}>
            <Icon size={13} />
          </Btn>
        );
      })}
      <span className="mx-1 h-5 w-px bg-divider" aria-hidden="true" />
      {ALIGN_ACTIONS.map((action) => {
        const Icon = action.icon;
        return (
          <Btn key={action.id} onClick={() => action.run(editor)} active={action.isActive(editor)} label={action.label} title={`${action.label} (${shortcutLabel(action.shortcut)})`}>
            <Icon size={13} />
          </Btn>
        );
      })}
      <span className="mx-1 h-5 w-px bg-divider" aria-hidden="true" />
      {editor.schema.nodes.mathInline && (
        <Btn onClick={() => editor.chain().focus().insertInlineMath().run()} title="Turn into a formula (x^2, sqrt(x), a/b…) — ⌘⇧M" label="Turn into a formula">
          <Sigma size={13} />
        </Btn>
      )}
      <CodeWordButton editor={editor} />
    </BubbleMenu>
  );
}
