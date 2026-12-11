import { generateJSON } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { InternalLinkSchema } from './InternalLinkSchema.js';

// Shared by the live editor (auto-converts any note that still has no
// `doc`) and scripts/migrate-notes-to-doc.mjs, so both always produce the
// exact same structure. No React/JSX here — the migration script imports
// this in plain Node.

export const EMBED_NODE_NAME = {
  code: 'codeEmbed',
  pseudocode: 'pseudocodeEmbed',
  image: 'imageEmbed',
  diagram: 'diagramEmbed',
  webproject: 'webprojectEmbed',
  dataset: 'datasetEmbed',
  pipeline: 'pipelineEmbed',
  docker: 'dockerEmbed',
  kubernetes: 'kubeEmbed',
  terminal: 'terminalEmbed',
};

export const EMBED_NODE_TYPES = new Set(Object.values(EMBED_NODE_NAME));

const PARSE_EXTENSIONS = [StarterKit, InternalLinkSchema];

// The old TextBlock stored block-level structure (heading/bullet) in
// content.format, separately from content.html, which only ever held
// inline formatting. generateJSON wraps that inline HTML in an implicit
// paragraph; this unwraps it so the real wrapper can be rebuilt from format.
function parseInlineContent(html) {
  const doc = generateJSON(html || '', PARSE_EXTENSIONS);
  return doc.content?.[0]?.content || [];
}

function textBlockToNode(block) {
  const format = block.content?.format || 'paragraph';
  const inline = parseInlineContent(block.content?.html ?? block.content?.text ?? '');
  const content = inline.length ? inline : undefined;
  if (format === 'heading1') return { type: 'heading', attrs: { level: 1 }, content };
  if (format === 'heading2') return { type: 'heading', attrs: { level: 2 }, content };
  if (format === 'heading3') return { type: 'heading', attrs: { level: 3 }, content };
  if (format === 'bullet') {
    return { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content }] }] };
  }
  return { type: 'paragraph', content };
}

function blockToNode(block) {
  if (block.type === 'text') return textBlockToNode(block);
  const nodeName = EMBED_NODE_NAME[block.type];
  return nodeName ? { type: nodeName, attrs: { blockId: block.id } } : null;
}

export function buildDocFromBlocks(blocks) {
  const sorted = [...blocks].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
  const content = sorted.map(blockToNode).filter(Boolean);
  if (content.length === 0) return { type: 'doc', content: [{ type: 'paragraph' }] };
  // An embed can't hold a text cursor; a doc ending in one leaves nowhere to type.
  if (EMBED_NODE_TYPES.has(content[content.length - 1].type)) content.push({ type: 'paragraph' });
  return { type: 'doc', content };
}

export function isRealDoc(doc) {
  return !!doc && doc.type === 'doc' && Array.isArray(doc.content) && doc.content.length > 0;
}
