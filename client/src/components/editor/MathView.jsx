import { useEffect, useRef, useState } from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import 'katex/dist/katex.min.css';
import { renderMath } from '../../lib/mathText';
import MathEditor from './MathEditor';

/**
 * A formula in the note (inline or on its own line), drawn with KaTeX.
 * Click it — or select it and press Enter — to edit it visually.
 */
export default function MathView({ node, updateAttributes, deleteNode, editor, getPos, selected }) {
  const display = node.type.name === 'mathBlock';
  const { latex } = node.attrs;
  const [open, setOpen] = useState(false);
  const anchorRef = useRef(null);
  const editable = editor.isEditable;

  // MathNodes.openMathEditor(pos): a new formula, Enter on a selected one, `$$ `
  useEffect(() => {
    const onOpen = (e) => { if (editable && typeof getPos === 'function' && getPos() === e.detail) setOpen(true); };
    window.addEventListener('devspaxe:edit-math', onOpen);
    return () => window.removeEventListener('devspaxe:edit-math', onOpen);
  }, [editable, getPos]);

  const finish = (next) => {
    setOpen(false);
    const value = next === undefined ? latex : next.trim();
    if (!value) { deleteNode(); editor.commands.focus(); return; }
    if (value !== latex) updateAttributes({ latex: value });
    // carry on typing right after the formula
    requestAnimationFrame(() => {
      const pos = typeof getPos === 'function' ? getPos() : null;
      if (pos != null) editor.chain().focus().setTextSelection(pos + node.nodeSize).run();
    });
  };

  const Tag = display ? 'div' : 'span';
  return (
    <NodeViewWrapper as={Tag} className={display ? 'math-block-node my-3' : 'math-inline-node'} data-latex={latex}>
      <Tag
        ref={anchorRef}
        role={editable ? 'button' : undefined}
        tabIndex={-1}
        title={editable ? 'Click to edit this formula' : undefined}
        aria-label={`Formula: ${latex || 'empty'}`}
        // mouse-up, not click: ProseMirror selects the node on mouse-down and the browser then drops the click
        onMouseUp={(e) => { if (editable && e.button === 0) setOpen(true); }}
        onKeyDown={(e) => { if (editable && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); setOpen(true); } }}
        className={`${display ? 'block overflow-x-auto py-1 text-center' : 'inline-block px-0.5'} rounded ${editable ? 'cursor-pointer hover:bg-accent-wash' : ''} ${selected || open ? 'bg-accent-wash outline outline-1 outline-[var(--accent)]' : ''}`}
      >
        {latex
          ? <span dangerouslySetInnerHTML={{ __html: renderMath(latex, display) }} />
          : <span className="px-1 font-mono text-[0.85em] text-ink-muted">{display ? 'formula' : 'ƒ'}</span>}
      </Tag>
      {open && <MathEditor initial={latex} display={display} anchorRef={anchorRef} onDone={finish} onCancel={() => finish(undefined)} />}
    </NodeViewWrapper>
  );
}
