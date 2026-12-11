import { useContext, useEffect, useRef, useState } from 'react';
import { NodeViewWrapper } from '@tiptap/react';
import { GripVertical, Trash2, AlertTriangle } from 'lucide-react';
import { EmbedContext } from './EmbedContext';
import { useBlock, useAllBlocks } from './blockStore';
import { makeBlockActions, blockMenuItems } from './blockActions';
import { useContextMenu, inTextField } from '../contextMenuUtils';

/**
 * One shared NodeView body for every embed type. The Tiptap node only
 * stores {blockId}; the row itself lives in the block store and this view
 * subscribes to exactly that row.
 *
 * Deleting an embed only removes the node — never the row. That's what
 * makes Cmd+Z after a delete bring the block back intact instead of
 * pointing at a row that no longer exists. Unreferenced rows are cleaned
 * up later by TiptapNoteBody's garbage collection pass.
 */
export default function EmbedView({ node, extension, deleteNode, selected, editor, getPos, updateAttributes }) {
  const { store, readOnly, missingIds, onUpdateBlock } = useContext(EmbedContext);
  const { Component, dataType, needsAllBlocks, label, resizable = 'both' } = extension.options;
  const { blockId } = node.attrs;
  const block = useBlock(store, blockId);
  const allBlocks = useAllBlocks(store, needsAllBlocks);
  const wrapperRef = useRef(null);
  const menu = useContextMenu();
  const blockActions = readOnly ? null : makeBlockActions({ editor, getPos, node, deleteNode, updateAttributes, label, resizable });

  // ── resizing ──
  // Drag the right edge for width, the bottom edge for height, the corner
  // for both. While dragging only local state changes; letting go saves it
  // to the note in one step (so one Cmd+Z undoes it). Double-click an edge
  // to reset it.
  const [live, setLive] = useState(null); // { width, height } mid-drag
  const width = live?.width !== undefined ? live.width : node.attrs.width;
  const height = live?.height !== undefined ? live.height : node.attrs.height;
  const align = node.attrs.align || 'left';
  const canWidth = !readOnly && resizable !== 'none';
  const canHeight = !readOnly && resizable === 'both';

  const startResize = (e, dims) => {
    if (e.button > 0) return;
    e.preventDefault();
    e.stopPropagation();
    const wrap = wrapperRef.current;
    const column = wrap?.closest('.react-renderer')?.getBoundingClientRect().width || wrap?.parentElement?.getBoundingClientRect().width;
    if (!wrap || !column) return;
    const startW = wrap.getBoundingClientRect().width;
    const startH = node.attrs.height || wrap.querySelector('[data-resize-area]')?.getBoundingClientRect().height || 300;
    const x0 = e.clientX, y0 = e.clientY;
    const handle = e.currentTarget;
    handle.setPointerCapture?.(e.pointerId);
    const next = {};
    const onMove = (ev) => {
      if (dims.includes('w')) {
        // a centred block grows on both sides, so it moves twice as fast
        let pct = ((startW + (ev.clientX - x0) * (align === 'center' ? 2 : 1)) / column) * 100;
        pct = Math.round(Math.min(100, Math.max(25, pct)));
        for (const snap of [50, 75, 100]) if (Math.abs(pct - snap) <= 2) pct = snap;
        next.width = pct >= 100 ? null : pct;
      }
      if (dims.includes('h')) next.height = Math.round(Math.min(1600, Math.max(100, startH + (ev.clientY - y0))));
      setLive({ ...next });
    };
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove);
      handle.removeEventListener('pointerup', onUp);
      handle.removeEventListener('pointercancel', onUp);
      setLive(null);
      if (Object.keys(next).length) updateAttributes(next);
    };
    handle.addEventListener('pointermove', onMove);
    handle.addEventListener('pointerup', onUp);
    handle.addEventListener('pointercancel', onUp);
  };
  // Keyboard: arrows resize the focused handle (Shift = bigger steps).
  const keyResize = (e, dim) => {
    const step = e.shiftKey ? 4 : 1;
    if (dim === 'w' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      e.preventDefault();
      const cur = node.attrs.width || 100;
      const pct = Math.min(100, Math.max(25, cur + (e.key === 'ArrowRight' ? 5 : -5) * step));
      updateAttributes({ width: pct >= 100 ? null : pct });
    } else if (dim === 'h' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault();
      const cur = node.attrs.height || wrapperRef.current?.querySelector('[data-resize-area]')?.getBoundingClientRect().height || 300;
      updateAttributes({ height: Math.round(Math.min(1600, Math.max(100, cur + (e.key === 'ArrowDown' ? 20 : -20) * step))) });
    }
  };
  const handleBase = 'absolute z-20 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 outline-none';
  const grip = 'absolute rounded-full bg-primary/70';


  // Blocks with their own right-click menu (code, diagrams) open it first and
  // mark the event handled; everything else gets the block actions. Text
  // fields and code editors keep the browser's menu (spelling, paste…).
  const onContextMenu = (e) => {
    if (e.defaultPrevented || !blockActions || inTextField(e)) return;
    const t = e.target instanceof Element ? e.target : null;
    if (t?.closest('.monaco-editor')) return;
    menu.open(e, blockMenuItems(blockActions).slice(1));
  };

  // ProseMirror marks every draggable node's wrapper `draggable=true`, so
  // pressing and dragging anywhere inside a block — the drawing canvas, a
  // graph node, a text selection in an input — started a native drag of the
  // WHOLE block (and cancelled the pointer gesture). Only the grip handle
  // may start a block drag.
  useEffect(() => {
    // The draggable element is Tiptap's outer renderer node (the wrapper's
    // parent), not the NodeViewWrapper itself.
    const inner = wrapperRef.current;
    const el = inner?.closest('.react-renderer') || inner?.parentElement;
    if (!el) return undefined;
    el.draggable = false;
    const guard = (e) => {
      const t = e.target instanceof Element ? e.target : e.target?.parentElement;
      if (t?.closest('[data-drag-handle]')) return;
      // let people drag selected text out of inputs / code editors as usual
      if (t?.closest('input, textarea, .monaco-editor')) return;
      e.preventDefault();
    };
    el.addEventListener('dragstart', guard, true);
    return () => el.removeEventListener('dragstart', guard, true);
  });

  if (!block) {
    const missing = missingIds.has(blockId);
    return (
      <NodeViewWrapper data-type={dataType} className="my-3">
        <div className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-xs ${missing ? 'border-danger/40 bg-danger-wash text-danger' : 'border-divider text-ink-muted'}`}>
          <span className="flex items-center gap-2">
            {missing && <AlertTriangle size={13} aria-hidden="true" />}
            {missing ? `This ${label} no longer exists — it was deleted elsewhere.` : `Loading ${label}…`}
          </span>
          {missing && !readOnly && (
            <button type="button" onClick={deleteNode} className="rounded px-2 py-1 font-medium hover:bg-danger/10">
              Remove
            </button>
          )}
        </div>
      </NodeViewWrapper>
    );
  }

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      data-type={dataType}
      onContextMenu={onContextMenu}
      style={width ? { width: `${width}%`, marginLeft: align === 'left' ? undefined : 'auto', marginRight: align === 'center' ? 'auto' : undefined } : undefined}
      className={`group relative my-3 rounded-xl ${selected ? 'ring-2 ring-primary/60 ring-offset-2 ring-offset-paper' : ''} ${live ? 'select-none' : ''}`}
    >
      {canWidth && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={`Resize ${label} width (${width || 100}%)`}
          aria-valuenow={width || 100}
          aria-valuemin={25}
          aria-valuemax={100}
          tabIndex={0}
          title="Drag to resize · double-click for full width"
          onPointerDown={(e) => startResize(e, 'w')}
          onDoubleClick={() => updateAttributes({ width: null })}
          onKeyDown={(e) => keyResize(e, 'w')}
          className={`${handleBase} -right-3 top-0 h-full w-3 cursor-ew-resize ${live ? 'opacity-100' : ''}`}
        >
          <span className={`${grip} left-1 top-1/2 h-10 w-1 -translate-y-1/2`} />
        </div>
      )}
      {canHeight && (
        <div
          role="separator"
          aria-orientation="horizontal"
          aria-label={`Resize ${label} height`}
          tabIndex={0}
          title="Drag to resize · double-click for automatic height"
          onPointerDown={(e) => startResize(e, 'h')}
          onDoubleClick={() => updateAttributes({ height: null })}
          onKeyDown={(e) => keyResize(e, 'h')}
          className={`${handleBase} -bottom-3 left-0 h-3 w-full cursor-ns-resize ${live ? 'opacity-100' : ''}`}
        >
          <span className={`${grip} left-1/2 top-1 h-1 w-10 -translate-x-1/2`} />
        </div>
      )}
      {canWidth && canHeight && (
        <div
          aria-hidden="true"
          title="Drag to resize"
          onPointerDown={(e) => startResize(e, 'wh')}
          onDoubleClick={() => updateAttributes({ width: null, height: null })}
          className={`${handleBase} -bottom-3 -right-3 z-30 h-4 w-4 cursor-nwse-resize ${live ? 'opacity-100' : ''}`}
        >
          <span className="absolute bottom-1 right-1 h-2 w-2 rounded-sm border-b-2 border-r-2 border-primary/80" />
        </div>
      )}
      {live && (
        <span className="pointer-events-none absolute right-2 top-2 z-30 rounded bg-black/75 px-1.5 py-0.5 font-mono text-[11px] text-white">
          {`${width || 100}%`}{height ? ` · ${height}px` : ''}
        </span>
      )}
      {!readOnly && (
        <div className="absolute -left-9 top-2 z-10 flex flex-col items-center gap-1 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
          <div
            data-drag-handle
            draggable="true"
            contentEditable={false}
            title={`Drag to move this ${label}`}
            aria-label={`Drag to move this ${label}`}
            className="cursor-grab rounded p-1 text-ink-muted hover:bg-surface-sunk hover:text-ink active:cursor-grabbing"
          >
            <GripVertical size={14} aria-hidden="true" />
          </div>
          <button
            type="button"
            onClick={deleteNode}
            title={`Delete ${label} (Cmd/Ctrl+Z to undo)`}
            aria-label={`Delete ${label}`}
            className="rounded p-1 text-ink-muted hover:bg-danger-wash hover:text-danger"
          >
            <Trash2 size={14} aria-hidden="true" />
          </button>
        </div>
      )}
      <Component
        block={block}
        onUpdate={(updates) => onUpdateBlock(blockId, updates)}
        readOnly={readOnly}
        allBlocks={allBlocks}
        blockActions={blockActions}
        height={resizable === 'both' ? height : null}
      />
      {menu.element}
    </NodeViewWrapper>
  );
}
