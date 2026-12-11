/**
 * Tidy-ish tree layout. Leaves take consecutive horizontal slots in order;
 * every parent sits centred over its first and last child. Nothing can
 * overlap, and children always sit under their own parent — which is what
 * the old renderers got wrong by laying each level out as an independent
 * flex row (children drifted away from their parents from level 3 down).
 *
 * Input:  { key, children: [...], ghost? }  (any extra fields pass through)
 * Output: { nodes: [{ node, x, y, depth }], edges: [{ from, to }], width, height }
 * where x/y are the node's centre in pixels.
 */
export function layoutTree(root, { nodeWidth = 44, nodeHeight = 44, gapX = 14, gapY = 46, padding = 12 } = {}) {
  if (!root) return { nodes: [], edges: [], width: 0, height: 0 };
  let slot = 0;
  let maxDepth = 0;
  const placed = [];
  const edges = [];

  const walk = (node, depth) => {
    maxDepth = Math.max(maxDepth, depth);
    const kids = node.children || [];
    const entry = { node, depth, slot: 0 };
    placed.push(entry);
    if (!kids.length) {
      entry.slot = slot++;
    } else {
      const childEntries = kids.map((k) => walk(k, depth + 1));
      entry.slot = (childEntries[0].slot + childEntries[childEntries.length - 1].slot) / 2;
      childEntries.forEach((c) => edges.push({ from: entry, to: c }));
    }
    return entry;
  };
  walk(root, 0);

  const colW = nodeWidth + gapX;
  const rowH = nodeHeight + gapY;
  const toPx = (e) => ({
    node: e.node,
    depth: e.depth,
    x: padding + e.slot * colW + nodeWidth / 2,
    y: padding + e.depth * rowH + nodeHeight / 2,
  });
  const map = new Map(placed.map((e) => [e, toPx(e)]));
  return {
    nodes: placed.map((e) => map.get(e)),
    edges: edges.map(({ from, to }) => ({ from: map.get(from), to: map.get(to) })),
    width: padding * 2 + slot * colW - gapX,
    height: padding * 2 + (maxDepth + 1) * rowH - gapY,
  };
}

/**
 * A level-order binary tree ('' / null = no node) as a nested tree.
 * A node with exactly one child gets a ghost sibling so left vs right is
 * visible; `withAddSlots` additionally adds ghost slots under every node
 * (to depth `maxDepth`) so the editor can offer "+" to add a child there.
 */
export function binaryTreeFromArray(values, { withAddSlots = false, maxDepth = 5 } = {}) {
  const has = (i) => i < values.length && values[i] !== '' && values[i] != null;
  const build = (i, depth) => {
    const left = 2 * i + 1;
    const right = 2 * i + 2;
    const kids = [];
    const canGrow = withAddSlots && depth < maxDepth;
    const leftNode = has(left) ? build(left, depth + 1) : null;
    const rightNode = has(right) ? build(right, depth + 1) : null;
    if (leftNode || rightNode || canGrow) {
      kids.push(leftNode || { key: `ghost-${left}`, index: left, ghost: true, children: [] });
      kids.push(rightNode || { key: `ghost-${right}`, index: right, ghost: true, children: [] });
    }
    return { key: `n-${i}`, index: i, value: values[i], children: kids };
  };
  return has(0) ? build(0, 0) : null;
}
