/**
 * Get a note out of DEVSPAXE — Markdown, JSON, or a print-to-PDF view.
 *
 * Works from the continuous document (Tiptap/ProseMirror JSON) so prose
 * and embeds come out in the order they appear in the note. Embeds are
 * resolved through `getBlock(id)` to their rows (code text, diagram data…).
 */

import { renderMath } from './mathText';
import { DIAGRAM_TEMPLATES } from '../components/diagrams/templates';
import { describeAutomaton, isTocKind, transitionGrid, formalParts } from './automata';
import { automatonSvg } from '../components/diagrams/automatonGeometry';
import { calloutLabel } from './tutor/noteStore';

// Exports are dark (black page, white text) unless the person picks light.
// Set by each export call; everything below reads it while that call runs.
let exportTheme = 'dark';
const THEMES = {
  dark: { bg: '#000000', fg: '#f5f5f5', muted: '#a3a3a3', border: '#3a3a3a', codeBg: '#111111', inlineCodeBg: '#1c1c1c', link: '#93c5fd', quote: '#555555' },
  light: { bg: '#ffffff', fg: '#111111', muted: '#666666', border: '#dddddd', codeBg: '#f4f4f4', inlineCodeBg: '#f0f0f0', link: '#1e40af', quote: '#cccccc' },
};

function downloadBlob(filename, content, mime) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function sanitizeFilename(name) {
  return (name || 'untitled-note').replace(/[^a-z0-9-_ ]/gi, '').trim().replace(/\s+/g, '-').toLowerCase() || 'untitled-note';
}

function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const fence = (text) => {
  // A fence longer than any backtick run inside the code, so code containing ``` can't break out.
  const longest = Math.max(2, ...(String(text).match(/`+/g) || []).map((m) => m.length));
  return '`'.repeat(longest + 1);
};

// A compact text form of a diagram's current data — enough to be useful in
// a Markdown or PDF export, where the interactive diagram can't go.
function describeDiagram(content) {
  const type = content?.diagramType || 'diagram';
  const label = DIAGRAM_TEMPLATES[type]?.label || 'Diagram';
  const data = content?.snapshots?.[0] || content?.data || {};
  const list = (arr) => `[${(arr || []).map((v) => (v === '' || v == null ? '·' : v)).join(', ')}]`;
  let body;
  switch (type) {
    case 'array': case 'stack': case 'queue': case 'sorting': case 'binarysearch': case 'twopointers': case 'slidingwindow':
      body = list(data.items); break;
    case 'linkedlist': body = (data.nodes || []).map((n) => n.val || '·').join(' → ') + ' → null'; break;
    case 'hashmap': body = (data.entries || []).map((e) => `${e.key}: ${e.val}`).join(', '); break;
    case 'tree': case 'heap': body = `level order ${list(data.nodes)}`; break;
    case 'segmenttree': body = `${data.op || 'sum'} over ${list(data.array)}`; break;
    case 'graph': body = `nodes ${list(data.nodes)}; edges ${data.edges || '—'}${data.directed ? ' (directed)' : ''}`; break;
    case 'matrix': case 'dptable': body = (data.cells || []).map((row) => list(row)).join(' '); break;
    case 'intervals': body = (data.intervals || []).map((iv) => `${iv.label} [${iv.start}, ${iv.end}]`).join(', '); break;
    case 'dfa': case 'nfa': case 'pda': case 'tm': body = describeAutomaton(data); break;
    default: body = '';
  }
  const steps = content?.snapshots?.length > 1 ? ` (${content.snapshots.length} steps)` : '';
  return { label, body, steps, name: content?.title };
}

// --- State diagrams: the drawing and its transition table, as two blocks ---

const automatonData = (c) => c?.base || c?.snapshots?.[0] || c?.data || {};

function svgDataUri(svg) {
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

function automatonMarkdown(c) {
  const data = automatonData(c);
  const label = DIAGRAM_TEMPLATES[c.diagramType]?.label || 'Automaton';
  const svg = automatonSvg(data, { theme: exportTheme });
  const out = [`**${c.title || label}**${c.title ? ` (${label})` : ''}`];
  out.push(svg ? `![Transition diagram](${svgDataUri(svg)})` : '> [Empty diagram]');
  if (data.caption) out.push(`*${data.caption}*`);
  const grid = transitionGrid(data);
  if (grid.rows.length && grid.columns.length) {
    const cell = (t) => String(t || ' ').replace(/\|/g, '\\|');
    const mark = (r) => `${r.start ? '→' : ''}${r.accept ? '*' : ''}${r.state}`;
    out.push([
      '**Transition table**',
      '',
      `| States | ${grid.columns.map(cell).join(' | ')} |`,
      `|---|${grid.columns.map(() => ':---:').join('|')}|`,
      ...grid.rows.map((r) => `| ${cell(mark(r))} | ${r.cells.map((x) => cell(x.text)).join(' | ')} |`),
      '',
      '→ start · * accepting',
    ].join('\n'));
  }
  return out.join('\n\n');
}

function automatonHtml(c) {
  const data = automatonData(c);
  const label = DIAGRAM_TEMPLATES[c.diagramType]?.label || 'Automaton';
  const svg = automatonSvg(data, { theme: exportTheme });
  const grid = transitionGrid(data);
  const { tuple, parts } = formalParts(data);
  const head = `<div class="block-title">${escapeHtml(c.title ? `${c.title} · ${label}` : label)}</div>`;
  const figure = `<figure class="automaton">${head}<div class="figure-label">Transition diagram</div>${svg || '<div class="placeholder">Empty diagram</div>'}${data.caption ? `<figcaption>${escapeHtml(data.caption)}</figcaption>` : ''}</figure>`;
  if (!grid.rows.length || !grid.columns.length) return figure;
  const table = `<figure class="automaton"><div class="figure-label">Transition table</div><table class="tt"><thead><tr><th>States</th>${grid.columns.map((col) => `<th>${escapeHtml(col)}</th>`).join('')}</tr></thead><tbody>${
    grid.rows.map((r) => `<tr><th><span class="mark">${r.start ? '→' : ''}${r.accept ? '*' : ''}</span>${escapeHtml(r.state)}</th>${r.cells.map((x) => `<td${x.empty ? ' class="empty"' : ''}>${escapeHtml(x.text)}</td>`).join('')}</tr>`).join('')
  }</tbody></table><div class="tuple">${escapeHtml(tuple)}<br>${parts.map(([k, v]) => `${escapeHtml(k)} = ${escapeHtml(v)}`).join(' · ')}</div><div class="legend">→ start · * accepting</div></figure>`;
  return figure + table;
}

// --- Markdown -----------------------------------------------------------

function inlineToMarkdown(nodes = []) {
  return nodes.map((n) => {
    if (n.type === 'hardBreak') return '  \n';
    if (n.type === 'internalLink') return `[[${n.attrs?.title || 'note'}]]`;
    if (n.type === 'mathInline') return `$${n.attrs?.latex || ''}$`;
    if (n.type !== 'text') return '';
    let text = n.text || '';
    for (const mark of n.marks || []) {
      if (mark.type === 'code') text = `\`${text}\``;
      else if (mark.type === 'bold') text = `**${text}**`;
      else if (mark.type === 'italic') text = `*${text}*`;
      else if (mark.type === 'strike') text = `~~${text}~~`;
      else if (mark.type === 'underline') text = `<u>${text}</u>`;
    }
    return text;
  }).join('');
}

function embedToMarkdown(node, getBlock) {
  const row = getBlock(node.attrs?.blockId);
  if (!row) return '> [Missing block]';
  const c = row.content || {};
  switch (node.type) {
    case 'codeEmbed': {
      const lang = row.language === 'c++' ? 'cpp' : row.language || '';
      const text = c.text || '';
      const parts = [];
      if (c.title) parts.push(`**${c.title}**`);
      parts.push(`${fence(text)}${lang}\n${text}\n${fence(text)}`);
      if (c.stdin) parts.push(`*stdin:*\n${fence(c.stdin)}\n${c.stdin}\n${fence(c.stdin)}`);
      if (c.testCases?.length) parts.push(`*${c.testCases.length} test case(s)*`);
      return parts.join('\n\n');
    }
    case 'pseudocodeEmbed': {
      const text = c.text || '';
      return `${c.title ? `**${c.title}**\n\n` : ''}${fence(text)}\n${text}\n${fence(text)}`;
    }
    case 'diagramEmbed': {
      if (isTocKind(c.diagramType)) return automatonMarkdown(c);
      const d = describeDiagram(c);
      return `> **${d.name || d.label}**${d.name ? ` (${d.label})` : ''}${d.steps}${d.body ? `\n> ${d.body}` : ''}`;
    }
    case 'imageEmbed':
      return `> [Image${c.caption ? `: ${c.caption}` : ''} — stored privately in DEVSPAXE, not exported]`;
    case 'webprojectEmbed':
      return `> [Web app (${c.template || 'vanilla'}) — open in DEVSPAXE to run it]`;
    case 'pipelineEmbed':
    case 'kubeEmbed': {
      const y = c.yaml || '';
      return `${fence(y)}yaml\n${y}\n${fence(y)}`;
    }
    case 'terminalEmbed':
      return `> [Terminal${c.command ? ` — runs \`${c.command}\`` : ''} — open in DEVSPAXE to use it]`;
    case 'dockerEmbed': {
      const d = c.dockerfile || '';
      return `**Dockerfile**\n\n${fence(d)}dockerfile\n${d}\n${fence(d)}`;
    }
    case 'datasetEmbed': {
      if (!c.csv) return '> [Empty dataset]';
      const lines = c.csv.trimEnd().split('\n');
      return `**${c.name || 'data.csv'}** — ${lines.length - 1} rows\n\n${fence(c.csv)}csv\n${lines.slice(0, 11).join('\n')}${lines.length > 11 ? '\n…' : ''}\n${fence(c.csv)}`;
    }
    default:
      return '';
  }
}

export function blockToMarkdown(node, getBlock, depth = 0) {
  const indent = '  '.repeat(depth);
  switch (node.type) {
    case 'paragraph': return indent + inlineToMarkdown(node.content);
    case 'mathBlock': return `$$\n${node.attrs?.latex || ''}\n$$`;
    case 'heading': return `${'#'.repeat(node.attrs?.level || 1)} ${inlineToMarkdown(node.content)}`;
    case 'bulletList':
    case 'orderedList': {
      const start = node.attrs?.start ?? 1;
      return (node.content || []).map((item, i) => {
        const marker = node.type === 'orderedList' ? `${start + i}.` : '-';
        const [first, ...rest] = item.content || [];
        const head = `${indent}${marker} ${first ? blockToMarkdown(first, getBlock, 0) : ''}`;
        const tail = rest.map((child) => blockToMarkdown(child, getBlock, depth + 1)).join('\n');
        return tail ? `${head}\n${tail}` : head;
      }).join('\n');
    }
    case 'blockquote':
      return (node.content || []).map((child) => blockToMarkdown(child, getBlock)).join('\n\n').split('\n').map((l) => `> ${l}`).join('\n');
    case 'codeBlock': {
      const text = (node.content || []).map((t) => t.text || '').join('');
      return `${fence(text)}${node.attrs?.language || ''}\n${text}\n${fence(text)}`;
    }
    case 'horizontalRule': return '---';
    case 'tutorCallout': {
      const body = (node.content || []).map((child) => blockToMarkdown(child, getBlock)).filter((s) => s.trim() !== '').join('\n\n');
      const head = `> **${calloutLabel(node.attrs)}**`;
      return body ? `${head}\n>\n${body.split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n')}` : head;
    }
    default:
      return node.type?.endsWith('Embed') ? embedToMarkdown(node, getBlock) : '';
  }
}

export function exportMarkdown(title, doc, getBlock, { theme = 'dark' } = {}) {
  exportTheme = THEMES[theme] ? theme : 'dark';
  const body = (doc?.content || [])
    .map((node) => blockToMarkdown(node, getBlock))
    .filter((s) => s.trim() !== '')
    .join('\n\n');
  downloadBlob(`${sanitizeFilename(title)}.md`, `# ${title || 'Untitled Note'}\n\n${body}\n`, 'text/markdown');
}

// --- JSON (lossless) -------------------------------------------------------

export function exportJSON(title, doc, getBlock) {
  const blocks = {};
  const walk = (node) => {
    if (node?.type?.endsWith('Embed') && node.attrs?.blockId) {
      const row = getBlock(node.attrs.blockId);
      if (row) blocks[row.id] = { type: row.type, language: row.language, content: row.content };
    }
    (node?.content || []).forEach(walk);
  };
  walk(doc);
  const payload = { title: title || 'Untitled Note', exportedAt: new Date().toISOString(), format: 'devspaxe-note/2', doc, blocks };
  downloadBlob(`${sanitizeFilename(title)}.json`, JSON.stringify(payload, null, 2), 'application/json');
}

// --- PDF via print view ------------------------------------------------------

const alignStyle = (node) => (['center', 'right', 'justify'].includes(node.attrs?.textAlign) ? ` style="text-align:${node.attrs.textAlign}"` : '');

function inlineToHtml(nodes = []) {
  return nodes.map((n) => {
    if (n.type === 'hardBreak') return '<br>';
    if (n.type === 'internalLink') return `<span class="link">${escapeHtml(n.attrs?.title || 'note')}</span>`;
    if (n.type === 'mathInline') return renderMath(n.attrs?.latex || '', false, 'mathml');
    if (n.type !== 'text') return '';
    let html = escapeHtml(n.text);
    for (const mark of n.marks || []) {
      const tag = { bold: 'strong', italic: 'em', underline: 'u', strike: 's', code: 'code' }[mark.type];
      if (tag) html = `<${tag}>${html}</${tag}>`;
      const size = mark.type === 'textStyle' && /^\d+(\.\d+)?pt$/.test(mark.attrs?.fontSize || '') ? mark.attrs.fontSize : null;
      if (size) html = `<span style="font-size:${size}">${html}</span>`;
    }
    return html;
  }).join('');
}

function embedToHtml(node, getBlock) {
  const row = getBlock(node.attrs?.blockId);
  if (!row) return '<div class="placeholder">Missing block</div>';
  const c = row.content || {};
  const title = c.title ? `<div class="block-title">${escapeHtml(c.title)}</div>` : '';
  switch (node.type) {
    case 'codeEmbed':
    case 'pseudocodeEmbed':
      return `${title}<pre class="code-block">${escapeHtml(c.text || '')}</pre>`;
    case 'diagramEmbed': {
      if (isTocKind(c.diagramType)) return automatonHtml(c);
      const d = describeDiagram(c);
      return `<div class="placeholder"><strong>${escapeHtml(d.name || d.label)}</strong>${d.steps ? escapeHtml(d.steps) : ''}${d.body ? `<br><code>${escapeHtml(d.body)}</code>` : ''}</div>`;
    }
    case 'imageEmbed':
      return `<div class="placeholder">Image${c.caption ? `: ${escapeHtml(c.caption)}` : ''}</div>`;
    case 'webprojectEmbed':
      return `<div class="placeholder">Web app (${escapeHtml(c.template || 'vanilla')}) — open in DEVSPAXE to run it</div>`;
    case 'pipelineEmbed':
      return `<div class="block-title">Pipeline</div><pre class="code-block">${escapeHtml(c.yaml || '')}</pre>`;
    case 'kubeEmbed':
      return `<div class="block-title">Kubernetes</div><pre class="code-block">${escapeHtml(c.yaml || '')}</pre>`;
    case 'terminalEmbed':
      return `<div class="placeholder">Terminal${c.command ? ` — runs ${escapeHtml(c.command)}` : ''} — open in DEVSPAXE to use it</div>`;
    case 'dockerEmbed':
      return `<div class="block-title">Dockerfile</div><pre class="code-block">${escapeHtml(c.dockerfile || '')}</pre>`;
    case 'datasetEmbed': {
      const lines = (c.csv || '').trimEnd().split('\n');
      return `<div class="block-title">${escapeHtml(c.name || 'Dataset')}</div><pre class="code-block">${escapeHtml(lines.slice(0, 11).join('\n'))}${lines.length > 11 ? '\n…' : ''}</pre>`;
    }
    default:
      return '';
  }
}

export function blockToHtml(node, getBlock) {
  const children = (n) => (n.content || []).map((child) => blockToHtml(child, getBlock)).join('');
  switch (node.type) {
    case 'paragraph': return `<p${alignStyle(node)}>${inlineToHtml(node.content)}</p>`;
    case 'mathBlock': return `<div class="math">${renderMath(node.attrs?.latex || '', true, 'mathml')}</div>`;
    case 'heading': { const l = Math.min(Math.max(node.attrs?.level || 1, 1), 3) + 1; return `<h${l}${alignStyle(node)}>${inlineToHtml(node.content)}</h${l}>`; }
    case 'bulletList': return `<ul>${children(node)}</ul>`;
    case 'orderedList': return `<ol start="${Number(node.attrs?.start) || 1}">${children(node)}</ol>`;
    case 'listItem': return `<li>${children(node)}</li>`;
    case 'blockquote': return `<blockquote>${children(node)}</blockquote>`;
    case 'codeBlock': return `<pre class="code-block">${escapeHtml((node.content || []).map((t) => t.text || '').join(''))}</pre>`;
    case 'horizontalRule': return '<hr>';
    case 'tutorCallout': return `<aside class="tutor-callout"><div class="tutor-callout-label">${escapeHtml(calloutLabel(node.attrs))}</div>${children(node)}</aside>`;
    default: return node.type?.endsWith('Embed') ? embedToHtml(node, getBlock) : '';
  }
}

// Opens a print view and invokes the browser's print dialog — "Save as
// PDF" there is the dependency-free path to a real PDF.
export function exportPDF(title, doc, getBlock, { theme = 'dark' } = {}) {
  exportTheme = THEMES[theme] ? theme : 'dark';
  const T = THEMES[exportTheme];
  const body = (doc?.content || []).map((node) => blockToHtml(node, getBlock)).join('\n');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(title || 'Untitled Note')}</title>
  <style>
    html, body { background: ${T.bg}; color: ${T.fg}; -webkit-print-color-adjust: exact; print-color-adjust: exact; color-scheme: ${exportTheme}; }
    body { font-family: -apple-system, system-ui, sans-serif; max-width: 720px; margin: 0 auto; padding: 2rem 1.5rem; line-height: 1.6; }
    h1 { font-size: 1.8rem; margin: 0 0 1.5rem; }
    h2, h3, h4 { margin-top: 1.5rem; }
    .code-block { background: ${T.codeBg}; border: 1px solid ${T.border}; border-radius: 6px; padding: 0.75rem 1rem; font-family: 'SF Mono', Consolas, monospace; font-size: 0.85rem; white-space: pre-wrap; overflow-wrap: break-word; }
    .block-title { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.05em; color: ${T.muted}; margin-top: 1rem; }
    .placeholder { border: 1px dashed ${T.border}; border-radius: 6px; padding: 0.75rem 1rem; color: ${T.muted}; font-size: 0.85rem; margin: 0.75rem 0; }
    .link { color: ${T.link}; border-bottom: 1px solid ${T.link}; }
    blockquote { border-left: 3px solid ${T.quote}; margin-left: 0; padding-left: 1rem; color: ${T.muted}; }
    aside.tutor-callout { border-left: 3px solid ${T.link}; border-radius: 6px; padding: 0.6rem 1rem; margin: 0.75rem 0; background: ${T.inlineCodeBg}; break-inside: avoid; page-break-inside: avoid; }
    .tutor-callout-label { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.06em; color: ${T.link}; font-weight: 600; }
    code { background: ${T.inlineCodeBg}; padding: 0.1rem 0.3rem; border-radius: 3px; font-size: 0.9em; }
    figure.automaton { margin: 1rem 0; padding: 0.75rem 1rem 1rem; border: 1px solid ${T.border}; border-radius: 8px; break-inside: avoid; page-break-inside: avoid; }
    figure.automaton svg { display: block; max-width: 100%; height: auto; margin: 0 auto; }
    figure.automaton figcaption { text-align: center; font-style: italic; color: ${T.muted}; font-size: 0.85rem; margin-top: 0.4rem; }
    .figure-label { font-size: 0.7rem; text-transform: uppercase; letter-spacing: 0.06em; color: ${T.muted}; margin-bottom: 0.5rem; }
    table.tt { border-collapse: collapse; margin: 0 auto; font-family: 'SF Mono', Consolas, monospace; font-size: 0.85rem; }
    table.tt th, table.tt td { padding: 0.45rem 1rem; text-align: center; border-left: 1px solid ${T.border}; border-bottom: 1px solid ${T.border}; white-space: nowrap; }
    table.tt thead th { border-bottom: 2px solid ${T.fg}; font-family: -apple-system, system-ui, sans-serif; }
    table.tt th:first-child { border-left: none; border-right: 2px solid ${T.fg}; text-align: left; }
    table.tt td.empty { color: ${T.muted}; }
    table.tt .mark { display: inline-block; min-width: 1.4em; color: ${T.muted}; }
    .tuple { margin-top: 0.75rem; font-family: 'SF Mono', Consolas, monospace; font-size: 0.75rem; color: ${T.muted}; text-align: center; }
    .legend { margin-top: 0.25rem; font-size: 0.7rem; color: ${T.muted}; text-align: center; }
    @page { margin: 0; }
  </style>
  </head><body>
  <h1>${escapeHtml(title || 'Untitled Note')}</h1>
  ${body}
  <script>window.onload = () => setTimeout(() => window.print(), 150);</script>
  </body></html>`;

  const win = window.open('', '_blank');
  if (!win) return false;
  win.document.open();
  win.document.write(html);
  win.document.close();
  return true;
}
