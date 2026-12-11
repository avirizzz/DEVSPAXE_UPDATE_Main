import { ArrowDown, ArrowUp, CopyPlus, Pilcrow, Trash2, MoveHorizontal, AlignStartVertical, AlignCenterVertical, AlignEndVertical } from 'lucide-react';

/**
 * What any embedded block can do to itself in the note, for its right-click
 * menu. Built by EmbedView from the node view's editor/position.
 *
 * Duplicating just inserts a second node pointing at the same row — the
 * note's embed reconciliation then gives the copy its own cloned row, the
 * same path as copy/paste.
 */
export function makeBlockActions({ editor, getPos, node, deleteNode, updateAttributes, label, resizable = 'both' }) {
  const place = () => {
    const pos = typeof getPos === 'function' ? getPos() : null;
    if (pos == null || !editor) return null;
    const $pos = editor.state.doc.resolve(pos);
    return { pos, index: $pos.index(), parent: $pos.parent };
  };
  const move = (dir) => {
    const at = place();
    if (!at) return;
    const { pos, index, parent } = at;
    const { state, view } = editor;
    const tr = state.tr;
    if (dir < 0) {
      if (index === 0) return;
      const prev = parent.child(index - 1);
      tr.delete(pos, pos + node.nodeSize).insert(pos - prev.nodeSize, node);
    } else {
      if (index >= parent.childCount - 1) return;
      const next = parent.child(index + 1);
      tr.delete(pos, pos + node.nodeSize).insert(pos + next.nodeSize, node);
    }
    view.dispatch(tr.scrollIntoView());
  };

  return {
    label,
    // read when the menu opens, so they reflect where the block is now
    get canMoveUp() { const p = place(); return !!p && p.index > 0; },
    get canMoveDown() { const p = place(); return !!p && p.index < p.parent.childCount - 1; },
    duplicate: () => {
      const at = place();
      if (!at) return;
      editor.chain().insertContentAt(at.pos + node.nodeSize, { type: node.type.name, attrs: { ...node.attrs } }).run();
    },
    moveUp: () => move(-1),
    moveDown: () => move(1),
    // An empty line right after the block, with the cursor in it.
    textBelow: () => {
      const at = place();
      if (!at) return;
      const after = at.pos + node.nodeSize;
      editor.chain().insertContentAt(after, { type: 'paragraph' }).setTextSelection(after + 1).focus().run();
    },
    remove: deleteNode,
    resizable,
    width: node.attrs.width,
    height: node.attrs.height,
    align: node.attrs.align || 'left',
    setSize: (attrs) => updateAttributes?.(attrs),
  };
}

/** The block section of a right-click menu (empty when there are no actions, e.g. read-only). */
export function blockMenuItems(actions) {
  if (!actions) return [];
  const name = actions.label || 'block';
  return [
    '-',
    { label: 'Add text below', icon: Pilcrow, onSelect: actions.textBelow },
    actions.resizable !== 'none' && {
      label: 'Size', icon: MoveHorizontal,
      submenu: [
        { label: 'Full width', checked: !actions.width ? true : undefined, onSelect: () => actions.setSize({ width: null }) },
        { label: 'Three quarters', checked: actions.width === 75 ? true : undefined, onSelect: () => actions.setSize({ width: 75 }) },
        { label: 'Half width', checked: actions.width === 50 ? true : undefined, onSelect: () => actions.setSize({ width: 50 }) },
        '-',
        actions.resizable === 'both' && { label: 'Automatic height', checked: !actions.height ? true : undefined, onSelect: () => actions.setSize({ height: null }) },
        { label: 'Reset size', disabled: !actions.width && !actions.height, onSelect: () => actions.setSize({ width: null, height: null }) },
      ],
    },
    actions.resizable !== 'none' && {
      label: 'Position', icon: AlignCenterVertical, disabled: !actions.width,
      submenu: [
        { label: 'Left', icon: AlignStartVertical, checked: actions.align === 'left' ? true : undefined, onSelect: () => actions.setSize({ align: 'left' }) },
        { label: 'Centre', icon: AlignCenterVertical, checked: actions.align === 'center' ? true : undefined, onSelect: () => actions.setSize({ align: 'center' }) },
        { label: 'Right', icon: AlignEndVertical, checked: actions.align === 'right' ? true : undefined, onSelect: () => actions.setSize({ align: 'right' }) },
      ],
    },
    { label: `Duplicate ${name}`, icon: CopyPlus, onSelect: actions.duplicate },
    { label: 'Move up', icon: ArrowUp, onSelect: actions.moveUp, disabled: !actions.canMoveUp },
    { label: 'Move down', icon: ArrowDown, onSelect: actions.moveDown, disabled: !actions.canMoveDown },
    '-',
    { label: `Delete ${name}`, icon: Trash2, danger: true, onSelect: actions.remove },
  ];
}
