import { layoutTree } from './treeLayout';

/**
 * Renders any tree laid out by layoutTree: SVG edges underneath, HTML nodes
 * (so they can hold inputs) absolutely positioned on top. Used by the
 * binary tree, heap, segment tree, recursion tree and trie diagrams.
 *
 * Ghost nodes (missing-child placeholders) are only drawn when renderGhost
 * returns something — i.e. in edit mode, as "add a child here" slots.
 */
export default function TreeView({ root, renderNode, renderGhost, edgeStyle, nodeWidth = 44, nodeHeight = 44, gapX = 14, gapY = 46, label, inline = false }) {
  const layout = layoutTree(root, { nodeWidth, nodeHeight, gapX, gapY });
  if (!layout.nodes.length) return null;

  const visible = (n) => !n.node.ghost || !!renderGhost;

  return (
    <div className={inline ? undefined : 'w-full overflow-x-auto'}>
      <div role="group" aria-label={label} className="relative mx-auto" style={{ width: layout.width, height: layout.height }}>
        <svg className="absolute inset-0 overflow-visible" width={layout.width} height={layout.height} aria-hidden="true">
          {layout.edges.filter((e) => visible(e.to)).map((e) => {
            const style = e.to.node.ghost ? { dashed: true, className: 'text-divider' } : (edgeStyle?.(e.from.node, e.to.node) || {});
            const x1 = e.from.x, y1 = e.from.y + nodeHeight / 2;
            const x2 = e.to.x, y2 = e.to.y - nodeHeight / 2;
            return (
              <g key={`${e.from.node.key}->${e.to.node.key}`} className={style.className || 'text-divider-strong'}>
                {style.onClick && (
                  <line
                    x1={x1} y1={y1} x2={x2} y2={y2}
                    stroke="transparent" strokeWidth="14"
                    className="cursor-pointer"
                    style={{ pointerEvents: 'stroke' }}
                    onClick={style.onClick}
                  >
                    {style.title && <title>{style.title}</title>}
                  </line>
                )}
                <line
                  x1={x1} y1={y1} x2={x2} y2={y2}
                  stroke="currentColor"
                  strokeWidth={style.width || 1.6}
                  strokeDasharray={style.dashed ? '5 4' : undefined}
                  style={{ pointerEvents: 'none' }}
                />
                {style.label && (
                  <text x={(x1 + x2) / 2 + 6} y={(y1 + y2) / 2} className="fill-ink-muted" fontSize="10" fontFamily="ui-monospace, monospace">{style.label}</text>
                )}
              </g>
            );
          })}
        </svg>
        {layout.nodes.filter(visible).map(({ node, x, y }) => (
          <div
            key={node.key}
            className="absolute flex items-center justify-center transition-[left,top] duration-300"
            style={{ left: x - nodeWidth / 2, top: y - nodeHeight / 2, width: nodeWidth, height: nodeHeight }}
          >
            {node.ghost ? renderGhost(node) : renderNode(node)}
          </div>
        ))}
      </div>
    </div>
  );
}
