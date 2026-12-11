// The note graph, modelled on Obsidian's graph view: notes are nodes,
// [[links]] are directed edges; a global graph shows everything, a local
// graph shows the notes within N links of one note. Filters, colour groups,
// display and force settings mirror Obsidian's settings panel.
//
// Pure functions (no React, no DOM) so they can be tested headless.

export const DEFAULT_GRAPH_SETTINGS = {
  filters: { search: '', notebooks: false, existingOnly: true, orphans: true },
  groups: [], // [{ query, color }] — first match wins
  colorBy: 'subject', // subject | notebook | none
  display: { arrows: false, textFade: 0.35, nodeSize: 1, linkThickness: 1, clusterLabels: true },
  forces: { center: 0.5, repel: 10, link: 1, distance: 120, cluster: 0.5 },
  local: { depth: 1, incoming: true, outgoing: true, neighbors: false },
};

export function mergeSettings(saved) {
  const d = DEFAULT_GRAPH_SETTINGS;
  const s = saved && typeof saved === 'object' ? saved : {};
  return {
    filters: { ...d.filters, ...(s.filters || {}) },
    groups: Array.isArray(s.groups) ? s.groups.filter((g) => g && typeof g.query === 'string') : [],
    colorBy: ['subject', 'notebook', 'none'].includes(s.colorBy) ? s.colorBy : s.colorByNotebook === false ? 'none' : d.colorBy,
    display: { ...d.display, ...(s.display || {}) },
    forces: { ...d.forces, ...(s.forces || {}) },
    local: { ...d.local, ...(s.local || {}) },
  };
}

/**
 * Everything that could be shown.
 *  notes:     [{ id, title, notebook_id, created_at }]
 *  docs:      [{ id, doc }]   (each note's Tiptap JSON)
 *  legacy:    [{ note_id, html }] links still in old text blocks (notes without a doc)
 *  notebooks: [{ id, title, subject_id }]
 */
export function buildGraphData({ notes = [], docs = [], legacy = [], notebooks = [] }) {
  const subjectOf = new Map(notebooks.map((nb) => [nb.id, nb.subject_id || null]));
  const noteIds = new Set(notes.map((n) => n.id));
  const links = [];
  const seen = new Set();
  const unresolved = new Map(); // id -> title, for links to notes that no longer exist
  const add = (from, to, title) => {
    if (!from || !to || from === to || !noteIds.has(from)) return;
    const key = `${from}>${to}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!noteIds.has(to)) unresolved.set(to, title || 'Missing note');
    links.push({ source: from, target: to });
  };
  const withDoc = new Set();
  const walk = (from, node) => {
    if (!node) return;
    if (node.type === 'internalLink' && node.attrs?.noteId) add(from, node.attrs.noteId, node.attrs.title);
    (node.content || []).forEach((c) => walk(from, c));
  };
  docs.forEach(({ id, doc }) => {
    if (doc?.type === 'doc' && Array.isArray(doc.content) && doc.content.length) {
      withDoc.add(id);
      walk(id, doc);
    }
  });
  legacy.forEach(({ note_id, html }) => {
    if (withDoc.has(note_id) || !html) return;
    const re = /data-note-id="([^"]+)"/g;
    let m;
    while ((m = re.exec(html)) !== null) add(note_id, m[1]);
  });
  return {
    notes: notes.map((n) => ({ id: n.id, title: n.title || 'Untitled note', notebook_id: n.notebook_id, subject_id: subjectOf.get(n.notebook_id) ?? null, created_at: n.created_at })),
    links,
    unresolved: [...unresolved].map(([id, title]) => ({ id, title })),
    notebooks: notebooks.map((nb) => ({ id: nb.id, title: nb.title || 'Untitled', subject_id: nb.subject_id })),
  };
}

const nbNodeId = (id) => `notebook:${id}`;

/**
 * The nodes and edges to show for these settings — the whole graph, or the
 * local graph around `focusId`. Each node: { id, kind: note|notebook|unresolved,
 * title, notebook_id, created_at, depth? }. Each edge: { source, target, kind }.
 */
export function visibleGraph(data, settings, focusId = null) {
  const { filters, local } = settings;
  let nodes = data.notes.map((n) => ({ ...n, kind: 'note' }));
  let edges = data.links.map((l) => ({ ...l, kind: 'link' }));
  if (!filters.existingOnly) nodes.push(...data.unresolved.map((u) => ({ id: u.id, title: u.title, kind: 'unresolved' })));
  if (filters.notebooks) {
    const used = new Set(data.notes.map((n) => n.notebook_id));
    data.notebooks.filter((nb) => used.has(nb.id)).forEach((nb) => nodes.push({ id: nbNodeId(nb.id), title: nb.title, kind: 'notebook', notebook_id: nb.id, subject_id: nb.subject_id || null }));
    data.notes.forEach((n) => { if (used.has(n.notebook_id)) edges.push({ source: n.id, target: nbNodeId(n.notebook_id), kind: 'notebook' }); });
  }
  let ids = new Set(nodes.map((n) => n.id));
  edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target));

  // Local graph: walk out from the focused note, `depth` links deep, following
  // outgoing links, incoming links, or both.
  let depthOf = null;
  if (focusId && ids.has(focusId)) {
    depthOf = new Map([[focusId, 0]]);
    // who you can step to from each node, honouring the link directions asked for
    const steps = new Map();
    const addStep = (from, to) => { if (!steps.has(from)) steps.set(from, []); steps.get(from).push(to); };
    edges.forEach((e) => {
      const bothWays = e.kind === 'notebook';
      if (local.outgoing || bothWays) addStep(e.source, e.target);
      if (local.incoming || bothWays) addStep(e.target, e.source);
    });
    let frontier = [focusId];
    for (let d = 1; d <= local.depth && frontier.length; d++) {
      const next = [];
      frontier.forEach((id) => (steps.get(id) || []).forEach((other) => {
        if (!depthOf.has(other)) { depthOf.set(other, d); next.push(other); }
      }));
      frontier = next;
    }
    nodes = nodes.filter((n) => depthOf.has(n.id)).map((n) => ({ ...n, depth: depthOf.get(n.id) }));
    ids = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => {
      if (!ids.has(e.source) || !ids.has(e.target)) return false;
      if (local.neighbors) return true;
      // without "neighbor links", only links that lead outward ring by ring
      return Math.abs(depthOf.get(e.source) - depthOf.get(e.target)) === 1;
    });
  }

  const q = filters.search.trim().toLowerCase();
  if (q) {
    nodes = nodes.filter((n) => n.id === focusId || n.title.toLowerCase().includes(q));
    ids = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
  }

  if (!filters.orphans) {
    const linked = new Set(edges.flatMap((e) => [e.source, e.target]));
    nodes = nodes.filter((n) => n.id === focusId || linked.has(n.id));
  }

  // link counts → node size (a note grows the more notes link to it, as in Obsidian)
  const degree = new Map();
  edges.forEach((e) => {
    degree.set(e.source, (degree.get(e.source) || 0) + 1);
    degree.set(e.target, (degree.get(e.target) || 0) + 1);
  });
  nodes = nodes.map((n) => ({ ...n, degree: degree.get(n.id) || 0 }));
  return { nodes, edges };
}

/** Which colour group a node falls in: its index in `groups`, or -1. */
export function groupIndex(node, groups, { notebooks = [], subjects = [] } = {}) {
  for (let i = 0; i < groups.length; i++) {
    const raw = (groups[i].query || '').trim().toLowerCase();
    if (!raw) continue;
    const m = raw.match(/^(notebook|subject):\s*(.*)$/);
    if (m) {
      const nb = notebooks.find((b) => b.id === node.notebook_id);
      const value = m[1] === 'notebook' ? nb?.title : subjects.find((s) => s.id === nb?.subject_id)?.title;
      if (value && value.toLowerCase().includes(m[2])) return i;
    } else if (node.title.toLowerCase().includes(raw)) return i;
  }
  return -1;
}

/* ── physics: a small d3-force-style simulation ─────────────────────────── */

/** The cluster a node belongs to: its subject (notebooks without one share a cluster). */
export const clusterOf = (n) => (n.kind === 'unresolved' ? '~missing' : n.subject_id || '~none');

/**
 * Give nodes that don't have a position yet a sensible one: next to a linked
 * note that's already placed, else inside their subject's cluster, else on a
 * ring of cluster starting points — so a note created while the graph is open
 * appears right where it belongs, and the rest of the map barely moves.
 * `keep`: id → previous node (positions carried over); `hint`: id → {x, y}.
 */
export function seedPositions(nodes, keep = new Map(), edges = [], hint = new Map()) {
  const placed = [];
  const fresh = [];
  nodes.forEach((n) => {
    const old = keep.get(n.id);
    if (old && Number.isFinite(old.x)) { n.x = old.x; n.y = old.y; n.vx = old.vx || 0; n.vy = old.vy || 0; if (old.fx != null) { n.fx = old.fx; n.fy = old.fy; } placed.push(n); }
    else fresh.push(n);
  });
  if (!fresh.length) return;
  // cluster centres from what's already placed
  const sums = new Map();
  placed.forEach((n) => { const k = clusterOf(n); const s = sums.get(k) || { x: 0, y: 0, c: 0 }; s.x += n.x; s.y += n.y; s.c += 1; sums.set(k, s); });
  const keys = [...new Set(nodes.map(clusterOf))].sort();
  const ringR = 160 + Math.sqrt(nodes.length) * 28;
  const homes = clusterAnchors(nodes);
  const centre = (k) => {
    const s = sums.get(k);
    if (s) return { x: s.x / s.c, y: s.y / s.c };
    if (homes.has(k)) return homes.get(k);
    const i = keys.indexOf(k), a = (2 * Math.PI * i) / Math.max(1, keys.length) - Math.PI / 2;
    return keys.length > 1 ? { x: ringR * Math.cos(a), y: ringR * Math.sin(a) } : { x: 0, y: 0 };
  };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const neighbourOf = new Map();
  edges.forEach((e) => {
    const a = typeof e.source === 'object' ? e.source.id : e.source, b = typeof e.target === 'object' ? e.target.id : e.target;
    if (!neighbourOf.has(a)) neighbourOf.set(a, b);
    if (!neighbourOf.has(b)) neighbourOf.set(b, a);
  });
  const perCluster = new Map();
  fresh.forEach((n) => {
    const h = hint.get(n.id);
    // placed by hand on the map: it stays there until it's dragged somewhere else
    if (h) { n.x = h.x; n.y = h.y; n.fx = h.x; n.fy = h.y; n.vx = 0; n.vy = 0; return; }
    const nb = byId.get(neighbourOf.get(n.id));
    const k = clusterOf(n);
    const i = perCluster.get(k) || 0;
    perCluster.set(k, i + 1);
    // a sunflower spiral around the anchor, so a whole new cluster starts evenly spread
    const anchor = nb && Number.isFinite(nb.x) && keep.has(nb.id) ? { x: nb.x, y: nb.y } : centre(k);
    const r = (nb && keep.has(nb.id) ? 30 : 12) * Math.sqrt(0.5 + i);
    const a = i * Math.PI * (3 - Math.sqrt(5)) + Math.random() * 0.3;
    n.x = anchor.x + r * Math.cos(a);
    n.y = anchor.y + r * Math.sin(a);
    n.vx = 0;
    n.vy = 0;
  });
}

/**
 * A home for each subject: a circle sized to its number of notes, the
 * circles set around a ring (largest first) with gaps between them, so each
 * subject settles into its own region. Returns key → { x, y, r }.
 */
export function clusterAnchors(nodes) {
  const counts = new Map();
  nodes.forEach((n) => { const k = clusterOf(n); counts.set(k, (counts.get(k) || 0) + 1); });
  const list = [...counts].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
  const anchors = new Map();
  // a note needs roughly a 30-unit square of its own once the layout settles
  const radiusFor = (c) => 30 * Math.sqrt(c) + 40;
  if (list.length === 1) { anchors.set(list[0][0], { x: 0, y: 0, r: radiusFor(list[0][1]) }); return anchors; }
  const radii = list.map(([, c]) => radiusFor(c));
  const gap = 140;
  const circumference = radii.reduce((a, r) => a + 2 * r + gap, 0);
  const R = Math.max(circumference / (2 * Math.PI), (radii[0] + radii[1] + gap) / 2);
  let angle = -Math.PI / 2;
  list.forEach(([k], i) => {
    const share = ((2 * radii[i] + gap) / circumference) * 2 * Math.PI;
    angle += share / 2;
    anchors.set(k, { x: R * Math.cos(angle), y: R * Math.sin(angle), r: radii[i] });
    angle += share / 2;
  });
  return anchors;
}

/* Barnes–Hut quadtree: far-away groups of nodes push as one, so repulsion
   costs n·log n instead of n² — the difference between 300 and 10 000 notes. */
function buildQuadtree(nodes) {
  let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
  nodes.forEach((n) => { if (n.x < x1) x1 = n.x; if (n.y < y1) y1 = n.y; if (n.x > x2) x2 = n.x; if (n.y > y2) y2 = n.y; });
  const size = Math.max(x2 - x1, y2 - y1, 1) + 1;
  const root = { x: x1, y: y1, size, mass: 0, cx: 0, cy: 0, kids: null, body: null };
  const insert = (q, n, depth) => {
    q.cx = (q.cx * q.mass + n.x) / (q.mass + 1);
    q.cy = (q.cy * q.mass + n.y) / (q.mass + 1);
    q.mass += 1;
    if (!q.kids && !q.body) { q.body = n; return; }
    if (depth > 40) return; // coincident points: just count them
    if (!q.kids) {
      const h = q.size / 2;
      q.kids = [0, 1, 2, 3].map((i) => ({ x: q.x + (i & 1) * h, y: q.y + (i >> 1) * h, size: h, mass: 0, cx: 0, cy: 0, kids: null, body: null }));
      const b = q.body;
      q.body = null;
      place(q, b, depth);
    }
    place(q, n, depth);
  };
  const place = (q, n, depth) => {
    const h = q.size / 2;
    const i = (n.x >= q.x + h ? 1 : 0) + (n.y >= q.y + h ? 2 : 0);
    insert(q.kids[i], n, depth + 1);
  };
  nodes.forEach((n) => insert(root, n, 0));
  return root;
}

function repelFrom(q, n, strength, theta2) {
  if (!q || !q.mass) return;
  const dx = q.cx - n.x, dy = q.cy - n.y;
  let d2 = dx * dx + dy * dy;
  if (q.body === n && !q.kids) return;
  if (!q.kids || (q.size * q.size) / Math.max(d2, 1e-6) < theta2) {
    if (d2 > 1440000) return; // beyond 1200 units, nothing
    if (d2 < 1) d2 = 1;
    const f = (strength * q.mass) / d2;
    n.vx -= dx * f;
    n.vy -= dy * f;
    return;
  }
  for (const k of q.kids) repelFrom(k, n, strength, theta2);
}

/**
 * One step. `nodes` carry x, y, vx, vy (and fx/fy while dragged);
 * `edges` reference node objects. Returns the new alpha.
 */
export function tick(nodes, edges, forces, alpha, anchors = null) {
  if (!nodes.length) return 0;
  const center = forces.center * 0.06;
  const repel = forces.repel * 60;
  const linkK = forces.link;
  const dist = forces.distance;
  const cluster = (forces.cluster ?? 0) * 0.08;

  // links pull/push towards their resting length, weaker on busy nodes —
  // and, with subject grouping on, links between subjects stretch rather than
  // dragging the subjects into each other
  const crossK = Math.max(0.04, 1 - (forces.cluster ?? 0) * 1.7);
  const count = new Map();
  edges.forEach((e) => { count.set(e.source, (count.get(e.source) || 0) + 1); count.set(e.target, (count.get(e.target) || 0) + 1); });
  edges.forEach((e) => {
    const s = e.source, t = e.target;
    let dx = t.x + t.vx - s.x - s.vx, dy = t.y + t.vy - s.y - s.vy;
    let l = Math.hypot(dx, dy) || 1e-6;
    let strength = linkK / Math.min(count.get(s), count.get(t));
    if (crossK < 1 && clusterOf(s) !== clusterOf(t)) strength *= crossK;
    l = ((l - dist) / l) * alpha * strength;
    dx *= l; dy *= l;
    const bias = count.get(s) / (count.get(s) + count.get(t));
    t.vx -= dx * bias; t.vy -= dy * bias;
    s.vx += dx * (1 - bias); s.vy += dy * (1 - bias);
  });

  // everything pushes everything else away
  const tree = buildQuadtree(nodes);
  const strength = repel * alpha;
  nodes.forEach((n) => repelFrom(tree, n, strength, 0.81));

  // each subject's notes are drawn to their subject's home, so subjects form their own regions
  if (cluster > 0 && anchors && anchors.size > 1) {
    const k = cluster * 1.4;
    nodes.forEach((n) => {
      const a = anchors.get(clusterOf(n));
      if (!a) return;
      n.vx += (a.x - n.x) * k * alpha * 0.4;
      n.vy += (a.y - n.y) * k * alpha * 0.4;
    });
  } else if (cluster > 0) {
    const sums = new Map();
    nodes.forEach((n) => { const k = clusterOf(n); const s = sums.get(k) || { x: 0, y: 0, c: 0 }; s.x += n.x; s.y += n.y; s.c += 1; sums.set(k, s); });
    nodes.forEach((n) => {
      const s = sums.get(clusterOf(n));
      if (s.c < 2) return;
      n.vx += (s.x / s.c - n.x) * cluster * alpha;
      n.vy += (s.y / s.c - n.y) * cluster * alpha;
    });
  }

  // with subject homes, the centre force only keeps the whole map together
  const c = anchors && anchors.size > 1 && cluster > 0 ? center * 0.15 : center;
  nodes.forEach((n) => {
    n.vx -= n.x * c * alpha;
    n.vy -= n.y * c * alpha;
    if (n.fx != null) { n.x = n.fx; n.y = n.fy; n.vx = 0; n.vy = 0; return; }
    n.vx *= 0.6; n.vy *= 0.6; // velocity decay
    n.x += n.vx; n.y += n.vy;
  });
  return alpha + (0 - alpha) * 0.0228; // cools to rest in ~300 steps
}

export const ALPHA_MIN = 0.002;
