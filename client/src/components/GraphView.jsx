import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Network, Loader2, ZoomIn, ZoomOut, ChevronLeft, Settings2, Maximize, Play, Square, RotateCcw, Plus, X,
  ExternalLink, Crosshair, Pin, PinOff, Unlink, Globe2, FilePlus,
} from 'lucide-react';
import * as api from '../lib/api';
import { addNoteLinkToDoc, removeNoteLinksFromDoc } from './editor/docUtils';
import { buildDocFromBlocks, isRealDoc } from './editor/legacyDoc';
import { useContextMenu } from './contextMenuUtils';
import { useDialog } from './dialogContext';
import {
  DEFAULT_GRAPH_SETTINGS, mergeSettings, buildGraphData, visibleGraph, groupIndex, seedPositions, tick, ALPHA_MIN, clusterOf, clusterAnchors,
} from '../lib/graphModel';

/* ---------------------------------------------------------------------------
   The graph, the way Obsidian's graph view works:
   - every note is a dot, every [[link]] a line; a dot grows the more it's linked
   - hover a note to light up its connections, click to open it
   - scroll to zoom, drag the background to pan, drag a dot to move it
   - a settings panel with Filters, Groups, Display and Forces
   - a local graph: just the notes within N links of one note
   - a time-lapse that grows the graph in the order notes were written
   Plus DEVSPAXE's own: notes gather by subject into their own coloured,
   named regions; a new note appears in its subject's region straight away
   (or where you right-click → New note here); Shift-drag from one note to
   another links them; right-click a line to remove the link.

   Built for big graphs: Barnes–Hut physics that stops once settled, and
   drawing batched by colour and limited to what's on screen.
   --------------------------------------------------------------------------- */

const SETTINGS_KEY = 'devspaxe_graph_settings';
const PANEL_KEY = 'devspaxe_graph_panel';
const NOTEBOOK_COLORS = ['#7c9cf0', '#e0a24f', '#5fb58a', '#d9739a', '#9a86e0', '#4fb3c4', '#c98d5c', '#8fa65a'];
// One colour per subject, distinct on both the light and the dark theme.
const SUBJECT_COLORS = ['#e0a24f', '#5b8def', '#d65db1', '#4caf7d', '#e5534b', '#8e6fe0', '#2bb3b3', '#c9a227', '#f08a5d', '#7aa33b', '#b97a3c', '#5c7cfa'];
const subjectColorFrom = (index, k, fallback) => (index.has(k) ? SUBJECT_COLORS[index.get(k) % SUBJECT_COLORS.length] : fallback);
const GROUP_PRESETS = ['#ef4444', '#f59e0b', '#22c55e', '#3b82f6', '#a855f7', '#ec4899', '#14b8a6', '#eab308'];
const FONT = 'Recursive, ui-sans-serif, system-ui, sans-serif';

const loadSettings = () => { try { return mergeSettings(JSON.parse(localStorage.getItem(SETTINGS_KEY))); } catch { return mergeSettings(null); } };
const loadDocForEdit = async (noteId) => {
  const meta = await api.getNoteMeta(noteId);
  if (isRealDoc(meta?.doc)) return meta.doc;
  return buildDocFromBlocks(await api.getBlocks(noteId));
};
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const distToSegment = (p, a, b) => {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
};
const nodeRadius = (n, nodeSize) => (n.kind === 'notebook' ? 5 : 4) * nodeSize + Math.sqrt(n.degree || 0) * 2.2 * nodeSize;

/* ── settings panel pieces ── */
function Slider({ label, value, min, max, step, onChange, format = (v) => v, hint }) {
  return (
    <label className="flex flex-col gap-1" title={hint}>
      <span className="flex items-center justify-between text-[12px] text-ink-soft">{label}<span className="mono text-[11px] text-ink-muted">{format(value)}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="w-full accent-[var(--accent)]" />
    </label>
  );
}
function Toggle({ label, checked, onChange, hint }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-[12px] text-ink-soft" title={hint}>{label}</span>
      <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
        className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${checked ? 'bg-accent' : 'bg-divider-strong'}`}>
        <span className={`inline-block h-3 w-3 rounded-full bg-paper transition-transform ${checked ? 'translate-x-3.5' : 'translate-x-0.5'}`} />
      </button>
    </div>
  );
}
function Section({ title, children, defaultOpen = true }) {
  return (
    <details open={defaultOpen} className="group border-b border-divider">
      <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-[12px] font-semibold text-ink [&::-webkit-details-marker]:hidden">
        {title}<ChevronLeft size={13} aria-hidden="true" className="-rotate-90 text-ink-muted transition-transform group-open:rotate-90" />
      </summary>
      <div className="flex flex-col gap-3 px-4 pb-4">{children}</div>
    </details>
  );
}

export default function GraphView({
  allNotes = [], notebooks = [], subjects = [], focusNoteId = null, onFocusNote, onSelectNote, onTogglePin, onCreateNote, features = {}, onClose,
}) {
  const wrapRef = useRef(null);
  const canvasRef = useRef(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);
  const [settings, setSettings] = useState(loadSettings);
  const [panelOpen, setPanelOpen] = useState(() => { try { return localStorage.getItem(PANEL_KEY) === 'true'; } catch { return false; } });
  const [legendOpen, setLegendOpen] = useState(true);
  const [animating, setAnimating] = useState(false);
  const [hoverInfo, setHoverInfo] = useState(null); // { title, subject }
  const menu = useContextMenu();
  const { promptAsync } = useDialog();

  const sim = useRef({ nodes: [], edges: [], byId: new Map(), alpha: 0, fitPending: true, view: null });
  const cam = useRef({ x: 0, y: 0, zoom: 1, w: 0, h: 0 });
  const ptr = useRef({ x: 0, y: 0, wx: 0, wy: 0, hover: null, mode: null }); // mode: pan | press | drag | link
  const anim = useRef(null); // { start, duration, order } while the time-lapse plays
  const dirty = useRef(true);
  const live = useRef({});
  const subjectNames = useRef(new Map());
  const subjectIndex = useRef(new Map());
  const hints = useRef(new Map()); // id → {x, y}: where a note created on the map should appear
  const labelHits = useRef([]); // where the subject names were drawn (screen px), for clicks

  useEffect(() => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch { /* private mode */ } }, [settings]);
  useEffect(() => {
    subjectNames.current = new Map(subjects.map((sub) => [sub.id, sub.title || 'Untitled subject']));
    subjectIndex.current = new Map(subjects.map((sub, i) => [sub.id, i]));
    dirty.current = true;
  }, [subjects]);
  const update = (section, patch) => setSettings((s) => ({ ...s, [section]: { ...s[section], ...patch } }));
  const reheat = (a = 0.5) => { sim.current.alpha = Math.max(sim.current.alpha, a); };
  const togglePanel = () => setPanelOpen((o) => { try { localStorage.setItem(PANEL_KEY, String(!o)); } catch { /* */ } return !o; });

  /* ── data ── */
  useEffect(() => {
    let cancelled = false;
    Promise.all([api.getAllNoteDocs(), api.getAllBlocksForUser()])
      .then(([docs, blocks]) => {
        if (cancelled) return;
        const legacy = blocks.filter((b) => b.type === 'text' && b.content?.html).map((b) => ({ note_id: b.note_id, html: b.content.html }));
        setData(buildGraphData({ notes: allNotes, docs, legacy, notebooks }));
        setError('');
      })
      .catch((err) => { if (!cancelled) { console.error('Graph load failed:', err); setError('Couldn’t load the graph.'); } });
    return () => { cancelled = true; };
  }, [allNotes, notebooks, reloadTick]);

  const focusNote = allNotes.find((n) => n.id === focusNoteId) || null;
  const focusKey = focusNote ? focusNoteId : 'global';
  const graph = useMemo(() => (data ? visibleGraph(data, settings, focusNote ? focusNoteId : null) : { nodes: [], edges: [] }), [data, settings, focusNote, focusNoteId]);

  // Colour for each node: the focused note, a matching group, then its subject or notebook, or plain.
  const colorOf = useMemo(() => {
    const nbIndex = new Map(notebooks.map((nb, i) => [nb.id, i]));
    const sIndex = new Map(subjects.map((sub, i) => [sub.id, i]));
    const ctx = { notebooks, subjects };
    return (n, theme) => {
      if (n.id === focusNoteId) return theme.accent;
      if (n.kind === 'unresolved') return theme.muted;
      const g = n.kind === 'note' ? groupIndex(n, settings.groups, ctx) : -1;
      if (g >= 0) return settings.groups[g].color;
      if (settings.colorBy === 'subject') return subjectColorFrom(sIndex, n.subject_id, theme.node);
      if (settings.colorBy === 'notebook' && nbIndex.has(n.notebook_id)) return NOTEBOOK_COLORS[nbIndex.get(n.notebook_id) % NOTEBOOK_COLORS.length];
      return theme.node;
    };
  }, [notebooks, subjects, settings.groups, settings.colorBy, focusNoteId]);

  // Rebuild the simulation when what's shown changes, keeping positions of notes already on screen.
  useEffect(() => {
    const s = sim.current;
    const keep = new Map(s.nodes.map((n) => [n.id, n]));
    const nodes = graph.nodes.map((n) => ({ ...n }));
    seedPositions(nodes, keep, graph.edges, hints.current);
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const edges = graph.edges.map((e) => ({ ...e, source: byId.get(e.source), target: byId.get(e.target) })).filter((e) => e.source && e.target);
    const fresh = nodes.filter((n) => !keep.has(n.id)).length;
    s.nodes = nodes; s.edges = edges; s.byId = byId;
    s.anchors = clusterAnchors(nodes);
    // a few new notes nudge the map gently; a whole new view starts fresh
    s.alpha = Math.max(s.alpha, fresh > nodes.length / 2 ? 1 : fresh ? 0.25 : 0.15);
    if (fresh > nodes.length / 2 || s.view !== focusKey) { s.fitPending = true; s.alpha = Math.max(s.alpha, 0.6); }
    s.view = focusKey;
    dirty.current = true;
  }, [graph, focusKey]);

  // Live values the animation loop reads without restarting.
  useEffect(() => { live.current = { settings, colorOf, focusNoteId }; dirty.current = true; }, [settings, colorOf, focusNoteId]);

  /* ── camera ── */
  const toWorld = (sx, sy) => ({ x: (sx - cam.current.x) / cam.current.zoom, y: (sy - cam.current.y) / cam.current.zoom });
  const zoomAt = (factor, sx = cam.current.w / 2, sy = cam.current.h / 2) => {
    const c = cam.current;
    const z = Math.min(6, Math.max(0.02, c.zoom * factor));
    c.x = sx - ((sx - c.x) * z) / c.zoom;
    c.y = sy - ((sy - c.y) * z) / c.zoom;
    c.zoom = z;
    dirty.current = true;
  };
  const fitTo = useCallback((list) => {
    const c = cam.current;
    if (!list.length || !c.w) return;
    let x1 = Infinity, y1 = Infinity, x2 = -Infinity, y2 = -Infinity;
    list.forEach((n) => { x1 = Math.min(x1, n.x); y1 = Math.min(y1, n.y); x2 = Math.max(x2, n.x); y2 = Math.max(y2, n.y); });
    const z = Math.min(2.2, Math.max(0.02, Math.min(c.w / (x2 - x1 + 160), c.h / (y2 - y1 + 160))));
    c.zoom = z;
    c.x = c.w / 2 - ((x1 + x2) / 2) * z;
    c.y = c.h / 2 - ((y1 + y2) / 2) * z;
    dirty.current = true;
  }, []);
  const fit = useCallback(() => fitTo(sim.current.nodes.filter((n) => !anim.current || n.revealed)), [fitTo]);

  /* ── canvas size ── */
  useEffect(() => {
    const wrap = wrapRef.current, canvas = canvasRef.current;
    if (!wrap || !canvas) return undefined;
    const ro = new ResizeObserver(() => {
      const dpr = window.devicePixelRatio || 1;
      const w = wrap.clientWidth, h = wrap.clientHeight;
      const c = cam.current;
      if (!c.w) { c.x = w / 2; c.y = h / 2; } else { c.x += (w - c.w) / 2; c.y += (h - c.h) / 2; }
      c.w = w; c.h = h;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      canvas.style.width = `${w}px`; canvas.style.height = `${h}px`;
      dirty.current = true;
    });
    ro.observe(wrap);
    return () => ro.disconnect();
  }, []);

  /* ── the loop: physics while it's moving, drawing only when something changed ── */
  useEffect(() => {
    let raf;

    const draw = (color, st, focusId) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      const dpr = window.devicePixelRatio || 1;
      const c = cam.current, s = sim.current, p = ptr.current;
      const theme = { node: css('--ink-soft'), muted: css('--ink-muted'), line: css('--divider-strong'), accent: css('--accent'), ink: css('--ink'), paper: css('--paper') };
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(dpr * c.zoom, 0, 0, dpr * c.zoom, dpr * c.x, dpr * c.y);

      const iz = 1 / c.zoom;
      // only what's on screen is drawn — big graphs stay smooth
      const pad = 60 * iz;
      const vx1 = -c.x * iz - pad, vy1 = -c.y * iz - pad, vx2 = (c.w - c.x) * iz + pad, vy2 = (c.h - c.y) * iz + pad;
      const visible = (n) => n.x > vx1 && n.x < vx2 && n.y > vy1 && n.y < vy2;
      const shown = (n) => !anim.current || n.revealed;
      const hover = p.mode === 'drag' ? p.dragNode : p.hover;
      const lit = new Set();
      if (hover) { lit.add(hover.id); s.edges.forEach((e) => { if (e.source === hover) lit.add(e.target.id); if (e.target === hover) lit.add(e.source.id); }); }
      const { nodeSize, linkThickness, arrows, textFade, clusterLabels } = st.display;
      const radius = (n) => nodeRadius(n, nodeSize);

      // links, batched into a few paths instead of one stroke each
      const edgeOut = (e) => (e.source.x < vx1 && e.target.x < vx1) || (e.source.x > vx2 && e.target.x > vx2) || (e.source.y < vy1 && e.target.y < vy1) || (e.source.y > vy2 && e.target.y > vy2);
      const batches = { link: [], notebook: [], on: [] };
      s.edges.forEach((e) => {
        if (!shown(e.source) || !shown(e.target) || edgeOut(e)) return;
        if (hover && (e.source === hover || e.target === hover)) batches.on.push(e);
        else batches[e.kind === 'notebook' ? 'notebook' : 'link'].push(e);
      });
      const stroke = (list, style, alpha, width, dash) => {
        if (!list.length) return;
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = style;
        ctx.lineWidth = width;
        ctx.setLineDash(dash || []);
        ctx.beginPath();
        list.forEach((e) => { ctx.moveTo(e.source.x, e.source.y); ctx.lineTo(e.target.x, e.target.y); });
        ctx.stroke();
        ctx.setLineDash([]);
      };
      const thin = Math.max(linkThickness, 0.6 * iz);
      stroke(batches.link, theme.line, hover ? 0.12 : 0.8, thin);
      stroke(batches.notebook, theme.line, hover ? 0.08 : 0.45, thin, [4 * iz, 3 * iz]);
      stroke(batches.on, theme.accent, 1, Math.max(linkThickness * 1.6, iz));
      // the line under the pointer (right-click it to remove the link)
      if (!hover && p.hoverEdge && s.edges.includes(p.hoverEdge)) stroke([p.hoverEdge], theme.accent, 1, Math.max(linkThickness * 2.4, 2.5 * iz));
      if (arrows && c.zoom > 0.25) {
        const size = 5 + linkThickness * 1.5;
        [...batches.link, ...batches.on].forEach((e) => {
          if (e.kind !== 'link') return;
          const on = hover && (e.source === hover || e.target === hover);
          const a = Math.atan2(e.target.y - e.source.y, e.target.x - e.source.x);
          const r = radius(e.target) + 1.5;
          const tx = e.target.x - Math.cos(a) * r, ty = e.target.y - Math.sin(a) * r;
          ctx.globalAlpha = hover && !on ? 0.12 : 0.9;
          ctx.fillStyle = on ? theme.accent : theme.line;
          ctx.beginPath();
          ctx.moveTo(tx, ty);
          ctx.lineTo(tx - size * Math.cos(a - 0.45), ty - size * Math.sin(a - 0.45));
          ctx.lineTo(tx - size * Math.cos(a + 0.45), ty - size * Math.sin(a + 0.45));
          ctx.closePath();
          ctx.fill();
        });
      }
      ctx.globalAlpha = 1;

      // the link being drawn with Shift-drag
      if (p.mode === 'link' && p.linkFrom) {
        ctx.strokeStyle = theme.accent;
        ctx.lineWidth = 1.5 * iz;
        ctx.setLineDash([6 * iz, 4 * iz]);
        ctx.beginPath(); ctx.moveTo(p.linkFrom.x, p.linkFrom.y); ctx.lineTo(p.wx, p.wy); ctx.stroke();
        ctx.setLineDash([]);
      }

      // nodes, one path per colour; never smaller than a visible speck
      const buckets = new Map();
      const onScreen = [];
      s.nodes.forEach((n) => {
        if (!shown(n) || !visible(n)) return;
        onScreen.push(n);
        const faded = hover && !lit.has(n.id);
        const fill = n === hover ? theme.accent : color(n, theme);
        const key = `${fill}|${faded ? 1 : 0}|${n.kind === 'unresolved' ? 'o' : n.kind === 'notebook' ? 's' : 'c'}`;
        if (!buckets.has(key)) buckets.set(key, []);
        buckets.get(key).push(n);
      });
      buckets.forEach((list, key) => {
        const [fill, faded, shape] = key.split('|');
        ctx.globalAlpha = faded === '1' ? 0.18 : 1;
        ctx.beginPath();
        list.forEach((n) => {
          const r = Math.max(radius(n) + (n === hover ? 1.5 : 0), 1.3 * iz);
          if (shape === 's') { const h = r * 0.9; ctx.rect(n.x - h, n.y - h, h * 2, h * 2); }
          else { ctx.moveTo(n.x + r, n.y); ctx.arc(n.x, n.y, r, 0, Math.PI * 2); }
        });
        if (shape === 'o') { ctx.strokeStyle = fill; ctx.lineWidth = 1.2 * iz; ctx.stroke(); }
        else { ctx.fillStyle = fill; ctx.fill(); }
      });
      ctx.globalAlpha = 1;
      const ring = (n, style, width, gap) => { ctx.strokeStyle = style; ctx.lineWidth = width * iz; ctx.beginPath(); ctx.arc(n.x, n.y, radius(n) + gap * iz, 0, Math.PI * 2); ctx.stroke(); };
      const focusNode = focusId && s.byId.get(focusId);
      if (focusNode && shown(focusNode)) ring(focusNode, theme.accent, 2, 3);
      if (p.mode === 'link' && p.hover && p.hover !== p.linkFrom) ring(p.hover, '#22c55e', 2.5, 4);

      // note labels fade in as you zoom in (Obsidian's "text fade threshold")
      const threshold = 0.25 + textFade * 1.5;
      const zoomAlpha = Math.max(0, Math.min(1, (c.zoom - threshold * 0.6) / (threshold * 0.4)));
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      let labels = onScreen;
      if (!hover && zoomAlpha > 0.02 && labels.length > 500) labels = [...labels].sort((a, b) => b.degree - a.degree).slice(0, 500); // the busiest first
      labels.forEach((n) => {
        const important = n === hover || (hover && lit.has(n.id)) || n.id === focusId;
        const a = important ? 1 : hover ? zoomAlpha * 0.25 : zoomAlpha;
        if (a <= 0.02) return;
        // grows with zoom like the dots, but never past ~20px on screen
        const fontPx = important ? Math.max(12, 12 * iz * 0.9) : Math.min(12, 20 * iz);
        ctx.font = `${n === hover ? '600 ' : ''}${fontPx}px ${FONT}`;
        ctx.globalAlpha = a;
        ctx.fillStyle = n.kind === 'unresolved' ? theme.muted : theme.ink;
        const label = n.title.length > 40 ? `${n.title.slice(0, 38)}…` : n.title;
        // a soft halo so labels stay readable over lines
        ctx.lineWidth = 3 * (fontPx / 12);
        ctx.strokeStyle = theme.paper;
        ctx.strokeText(label, n.x, n.y + radius(n) + 4);
        ctx.fillText(label, n.x, n.y + radius(n) + 4);
      });
      ctx.globalAlpha = 1;

      // Subject names: every subject, always, the same size at every zoom, on top of
      // everything. Each sits just above its region; a region bigger than the screen
      // keeps its name at the edge of the view; a region off screen gets its name on
      // the edge pointing towards it. Clicking a name flies there.
      labelHits.current = [];
      if (clusterLabels) {
        const all = new Map(), near = new Map();
        const grow = (map, k, n) => {
          const b = map.get(k) || { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity, sx: 0, sy: 0, c: 0 };
          b.x1 = Math.min(b.x1, n.x); b.x2 = Math.max(b.x2, n.x); b.y1 = Math.min(b.y1, n.y); b.y2 = Math.max(b.y2, n.y);
          b.sx += n.x; b.sy += n.y; b.c += 1;
          map.set(k, b);
        };
        s.nodes.forEach((n) => {
          if (!shown(n) || n.kind === 'unresolved') return;
          const k = clusterOf(n);
          grow(all, k, n);
          // notes tugged far from home by cross-subject links don't move the name…
          const home = s.anchors?.get(k);
          if (!home || s.anchors.size < 2 || Math.hypot(n.x - home.x, n.y - home.y) <= home.r * 1.3) grow(near, k, n);
        });
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0); // screen space: constant size
        ctx.font = `650 13px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const placed = [];
        const edge = 10, h = 22;
        const arrows = ['→', '↘', '↓', '↙', '←', '↖', '↑', '↗'];
        [...all].sort((p1, p2) => p2[1].c - p1[1].c).forEach(([k, whole]) => {
          const b = near.get(k) || whole; // …unless none are near home: then use them all
          const name = k === '~none' ? 'Uncategorised' : subjectNames.current.get(k);
          if (!name) return;
          const left = b.x1 * c.zoom + c.x, right = b.x2 * c.zoom + c.x, top = b.y1 * c.zoom + c.y, bottom = b.y2 * c.zoom + c.y;
          const cx = (b.sx / b.c) * c.zoom + c.x, cy = (b.sy / b.c) * c.zoom + c.y;
          const offscreen = right < 0 || left > c.w || bottom < 0 || top > c.h;
          let text = name, x = cx, y = top - 22 - h / 2;
          if (offscreen) {
            const ang = Math.atan2(cy - c.h / 2, cx - c.w / 2);
            text = `${arrows[((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8]} ${name}`;
            // where the line from the centre towards the region leaves the screen
            const sx = Math.cos(ang), sy = Math.sin(ang);
            const t = Math.min(Math.abs((c.w / 2 - edge - 60) / (sx || 1e-6)), Math.abs((c.h / 2 - edge - h) / (sy || 1e-6)));
            x = c.w / 2 + sx * t; y = c.h / 2 + sy * t;
          }
          const w = ctx.measureText(text).width + 18;
          x = Math.min(Math.max(x, edge + w / 2), c.w - edge - w / 2);
          y = Math.min(Math.max(y, edge + h / 2), c.h - edge - h / 2);
          // don't stack on another subject's name
          for (let tries = 0; tries < 12 && placed.some((q) => Math.abs(q.x - x) < (q.w + w) / 2 && Math.abs(q.y - y) < h); tries++) {
            y = y + h + 4 > c.h - edge - h / 2 ? y - (h + 4) * (tries + 1) : y + h + 4;
          }
          placed.push({ x, y, w });
          labelHits.current.push({ key: k, x1: x - w / 2, x2: x + w / 2, y1: y - h / 2, y2: y + h / 2 });
          const tint = st.colorBy === 'subject' ? subjectColorFrom(subjectIndex.current, k, theme.ink) : theme.ink;
          ctx.globalAlpha = hover ? 0.55 : offscreen ? 0.85 : 1;
          ctx.fillStyle = theme.paper;
          ctx.strokeStyle = tint;
          ctx.lineWidth = 1;
          ctx.setLineDash(offscreen ? [3, 2] : []);
          ctx.beginPath();
          if (ctx.roundRect) ctx.roundRect(x - w / 2, y - h / 2, w, h, h / 2); else ctx.rect(x - w / 2, y - h / 2, w, h);
          ctx.fill();
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = tint;
          ctx.fillText(text, x, y + 0.5);
        });
        ctx.globalAlpha = 1;
      }
    };

    const frame = () => {
      raf = requestAnimationFrame(frame);
      const s = sim.current;
      const { settings: st, colorOf: color, focusNoteId: focusId } = live.current;
      if (!st) return;
      // time-lapse: reveal notes in the order they were written
      if (anim.current) {
        const t = Math.min(1, (performance.now() - anim.current.start) / anim.current.duration);
        const count = Math.ceil(t * anim.current.order.length);
        anim.current.order.forEach((n, i) => {
          if (i < count && !n.revealed) { n.revealed = true; s.alpha = Math.max(s.alpha, 0.35); }
        });
        dirty.current = true;
        if (t >= 1) { anim.current = null; s.nodes.forEach((n) => { delete n.revealed; }); setAnimating(false); }
      }
      if (s.alpha > ALPHA_MIN) {
        const nodes = anim.current ? s.nodes.filter((n) => n.revealed) : s.nodes;
        const edges = anim.current ? s.edges.filter((e) => e.source.revealed && e.target.revealed) : s.edges;
        s.alpha = tick(nodes, edges, st.forces, s.alpha, s.anchors);
        dirty.current = true;
        if (s.fitPending && s.alpha < 0.25) { s.fitPending = false; fit(); }
      }
      if (!dirty.current) return;
      dirty.current = false;
      draw(color, st, focusId);
    };

    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [fit]);

  // Redraw on theme switches (colours come from CSS variables).
  useEffect(() => {
    const mo = new MutationObserver(() => { dirty.current = true; });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    return () => mo.disconnect();
  }, []);

  /* ── hit testing ── */
  const nodeAt = (wx, wy) => {
    const s = sim.current;
    const { nodeSize } = settings.display;
    const slack = 5 / cam.current.zoom;
    for (let i = s.nodes.length - 1; i >= 0; i--) {
      const n = s.nodes[i];
      if (anim.current && !n.revealed) continue;
      const r = Math.max(nodeRadius(n, nodeSize), 1.3 / cam.current.zoom) + slack;
      const dx = n.x - wx, dy = n.y - wy;
      if (dx * dx + dy * dy <= r * r) return n;
    }
    return null;
  };
  const edgeAt = (wx, wy) => sim.current.edges.find((e) => e.kind === 'link' && distToSegment({ x: wx, y: wy }, e.source, e.target) < 9 / cam.current.zoom) || null;

  /* ── link editing (Shift-drag to link, right-click a line to unlink) ── */
  const createLink = async (from, to) => {
    if (from.kind !== 'note' || to.kind !== 'note' || from === to) return;
    if (sim.current.edges.some((e) => e.kind === 'link' && e.source === from && e.target === to)) return;
    setSyncing(true);
    try {
      const doc = await loadDocForEdit(from.id);
      await api.updateNoteDoc(from.id, addNoteLinkToDoc(doc, { id: to.id, title: to.title, notebook_id: to.notebook_id }));
      setReloadTick((t) => t + 1);
    } catch (err) { console.error('Create link failed:', err); }
    setSyncing(false);
  };
  const removeLink = async (edge) => {
    setSyncing(true);
    try {
      const doc = await loadDocForEdit(edge.source.id);
      const { doc: next, removed } = removeNoteLinksFromDoc(doc, edge.target.id);
      if (removed) await api.updateNoteDoc(edge.source.id, next);
      setReloadTick((t) => t + 1);
    } catch (err) { console.error('Remove link failed:', err); }
    setSyncing(false);
  };

  // Right-click → New note here: the dot appears exactly where you clicked.
  const newNoteAt = async (notebookId, at) => {
    const title = await promptAsync('New note', 'It appears on the map where you right-clicked.', '', 'Note title…');
    if (title == null) return;
    try {
      setSyncing(true);
      const note = await onCreateNote?.(notebookId, title.trim() || 'Untitled note');
      if (note) { hints.current.set(note.id, at); reheat(0.2); }
    } catch (err) {
      console.error('New note failed:', err);
    } finally {
      setSyncing(false);
    }
  };

  /* ── pointer ── */
  const local = (e) => { const r = canvasRef.current.getBoundingClientRect(); return { sx: e.clientX - r.left, sy: e.clientY - r.top }; };
  const onPointerDown = (e) => {
    if (e.button !== 0) return;
    const { sx, sy } = local(e);
    const w = toWorld(sx, sy);
    const p = ptr.current;
    const label = labelHits.current.find((q) => sx >= q.x1 && sx <= q.x2 && sy >= q.y1 && sy <= q.y2);
    if (label) { fitCluster(label.key); return; }
    const n = nodeAt(w.x, w.y);
    canvasRef.current.setPointerCapture?.(e.pointerId);
    if (n && e.shiftKey && n.kind === 'note') { p.mode = 'link'; p.linkFrom = n; }
    else if (n) { p.mode = 'press'; p.dragNode = n; p.sx = sx; p.sy = sy; }
    else { p.mode = 'pan'; p.sx = sx; p.sy = sy; p.cx = cam.current.x; p.cy = cam.current.y; }
    dirty.current = true;
  };
  const onPointerMove = (e) => {
    const { sx, sy } = local(e);
    const p = ptr.current;
    const w = toWorld(sx, sy);
    p.wx = w.x; p.wy = w.y;
    if (p.mode === 'pan') {
      cam.current.x = p.cx + sx - p.sx; cam.current.y = p.cy + sy - p.sy;
      dirty.current = true;
      return;
    }
    if (p.mode === 'press' && Math.hypot(sx - p.sx, sy - p.sy) > 4) p.mode = 'drag';
    if (p.mode === 'drag') {
      p.dragNode.fx = w.x; p.dragNode.fy = w.y;
      reheat(0.3);
      dirty.current = true;
      return;
    }
    const n = nodeAt(w.x, w.y);
    const edge = !n && !p.mode ? edgeAt(w.x, w.y) : null;
    if (n !== p.hover || edge !== p.hoverEdge) {
      p.hover = n;
      p.hoverEdge = edge;
      setHoverInfo(n
        ? { title: n.title, subject: n.kind === 'unresolved' ? 'deleted note' : n.subject_id ? subjectNames.current.get(n.subject_id) : 'Uncategorised' }
        : edge ? { title: `${edge.source.title} → ${edge.target.title}`, subject: 'right-click to remove this link' } : null);
      dirty.current = true;
    }
    if (p.mode === 'link') dirty.current = true;
    const overLabel = labelHits.current.some((q) => sx >= q.x1 && sx <= q.x2 && sy >= q.y1 && sy <= q.y2);
    canvasRef.current.style.cursor = p.mode === 'link' ? 'crosshair' : n || overLabel || edge ? 'pointer' : 'grab';
  };
  const onPointerUp = () => {
    const p = ptr.current;
    if (p.mode === 'press' && p.dragNode?.kind === 'note') onSelectNote?.(p.dragNode.id, p.dragNode.notebook_id);
    if (p.mode === 'drag' && p.dragNode) { p.dragNode.fx = null; p.dragNode.fy = null; }
    if (p.mode === 'link' && p.linkFrom && p.hover) createLink(p.linkFrom, p.hover);
    p.mode = null; p.dragNode = null; p.linkFrom = null;
    dirty.current = true;
  };
  const onPointerLeave = () => {
    const p = ptr.current;
    if (!p.mode && (p.hover || p.hoverEdge)) { p.hover = null; p.hoverEdge = null; setHoverInfo(null); dirty.current = true; }
  };

  // Scroll zooms, around the pointer (pinch on a trackpad too).
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;
    const onWheel = (e) => {
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0018)), e.clientX - r.left, e.clientY - r.top);
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  const onKeyDown = (e) => {
    const step = e.shiftKey ? 160 : 50;
    const c = cam.current;
    if (e.key === '+' || e.key === '=') zoomAt(1.25);
    else if (e.key === '-' || e.key === '_') zoomAt(1 / 1.25);
    else if (e.key === '0') fit();
    else if (e.key === 'ArrowLeft') { c.x += step; dirty.current = true; }
    else if (e.key === 'ArrowRight') { c.x -= step; dirty.current = true; }
    else if (e.key === 'ArrowUp') { c.y += step; dirty.current = true; }
    else if (e.key === 'ArrowDown') { c.y -= step; dirty.current = true; }
    else return;
    e.preventDefault();
  };

  const startAnimation = () => {
    const s = sim.current;
    if (anim.current) { anim.current = null; s.nodes.forEach((n) => { delete n.revealed; }); setAnimating(false); dirty.current = true; return; }
    const order = [...s.nodes].sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    s.nodes.forEach((n) => { n.revealed = false; });
    seedPositions(s.nodes);
    s.alpha = 1;
    s.fitPending = true;
    anim.current = { start: performance.now(), duration: Math.min(14000, 1200 + order.length * 60), order };
    setAnimating(true);
  };

  // Subjects present in what's shown, biggest first, for the legend.
  const legend = useMemo(() => {
    const counts = new Map();
    graph.nodes.forEach((n) => { if (n.kind === 'note') { const k = clusterOf(n); counts.set(k, (counts.get(k) || 0) + 1); } });
    const sIndex = new Map(subjects.map((sub, i) => [sub.id, i]));
    return [...counts].sort((a, b) => b[1] - a[1]).map(([k, count]) => ({
      key: k,
      count,
      name: k === '~none' ? 'Uncategorised' : subjects.find((sub) => sub.id === k)?.title || 'Untitled subject',
      color: k === '~none' ? 'var(--ink-soft)' : subjectColorFrom(sIndex, k, 'var(--ink-soft)'),
    }));
  }, [graph, subjects]);
  const fitCluster = (k) => fitTo(sim.current.nodes.filter((n) => n.kind === 'note' && clusterOf(n) === k));

  const onContextMenu = (e) => {
    const { sx, sy } = local(e);
    const w = toWorld(sx, sy);
    const n = nodeAt(w.x, w.y);
    const edge = !n && edgeAt(w.x, w.y);
    const note = n?.kind === 'note' ? allNotes.find((x) => x.id === n.id) : null;
    const at = { x: w.x, y: w.y };
    // notebooks, grouped under their subjects, for "New note here"
    const notebookItems = subjects.flatMap((sub) => {
      const nbs = notebooks.filter((nb) => nb.subject_id === sub.id);
      return nbs.length ? [{ heading: sub.title || 'Untitled subject' }, ...nbs.map((nb) => ({ label: nb.title || 'Untitled', onSelect: () => newNoteAt(nb.id, at) }))] : [];
    });
    const loose = notebooks.filter((nb) => !nb.subject_id || !subjects.some((sub) => sub.id === nb.subject_id));
    if (loose.length) notebookItems.push({ heading: 'Uncategorised' }, ...loose.map((nb) => ({ label: nb.title || 'Untitled', onSelect: () => newNoteAt(nb.id, at) })));
    menu.open(e, n ? [
      { label: 'Open note', icon: ExternalLink, disabled: n.kind !== 'note', onSelect: () => onSelectNote?.(n.id, n.notebook_id) },
      { label: 'Open local graph', icon: Crosshair, disabled: n.kind !== 'note', onSelect: () => onFocusNote?.(n.id) },
      { label: note?.pinned ? 'Unpin' : 'Pin to top', icon: note?.pinned ? PinOff : Pin, disabled: !note || !features.study, onSelect: () => onTogglePin?.(n.id, !note.pinned) },
      '-',
      (() => {
        // every link this note has: → it links to, ← links to it
        const mine = sim.current.edges.filter((x) => x.kind === 'link' && (x.source === n || x.target === n));
        return {
          label: mine.length ? `Remove a link (${mine.length})` : 'Remove a link (none)',
          icon: Unlink,
          disabled: !mine.length || n.kind !== 'note',
          submenu: mine.map((x) => ({
            label: x.source === n ? `→ ${x.target.title}` : `← ${x.source.title}`,
            danger: true,
            onSelect: () => removeLink(x),
          })),
        };
      })(),
    ] : edge ? [
      { label: `Remove link: ${edge.source.title} → ${edge.target.title}`, icon: Unlink, danger: true, onSelect: () => removeLink(edge) },
    ] : [
      { label: 'New note here', icon: FilePlus, disabled: !onCreateNote || !notebooks.length, submenu: notebookItems },
      '-',
      { label: 'Fit to screen', icon: Maximize, shortcut: '0', onSelect: fit },
      focusNote && { label: 'Show the whole graph', icon: Globe2, onSelect: () => onFocusNote?.(null) },
      { label: animating ? 'Stop time-lapse' : 'Play time-lapse', icon: animating ? Square : Play, onSelect: startAnimation },
      { label: panelOpen ? 'Hide settings' : 'Graph settings', icon: Settings2, onSelect: togglePanel },
    ]);
  };

  const loading = !data && !error;
  const empty = data && graph.nodes.length === 0;
  const lonely = data && focusNote && graph.nodes.length <= 1 && !settings.filters.search;
  const btn = 'flex items-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] text-ink-soft transition-colors hover:bg-surface hover:text-ink';

  return (
    <div className="relative flex min-w-0 flex-1 flex-col bg-paper">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b border-divider px-4 py-2">
        {onClose && (
          <button type="button" onClick={onClose} className={btn}><ChevronLeft size={14} aria-hidden="true" /> Back</button>
        )}
        <Network size={15} aria-hidden="true" className="ml-1 text-accent" />
        <h1 className="text-[14px] font-semibold text-ink">{focusNote ? 'Local graph' : 'Graph'}</h1>
        {focusNote && <span className="max-w-[16rem] truncate text-[13px] text-ink-soft">· {focusNote.title || 'Untitled note'}</span>}
        <span className="mono text-[11px] text-ink-muted">{graph.nodes.length} notes · {graph.edges.filter((e) => e.kind === 'link').length} links</span>

        <div className="ml-auto flex flex-wrap items-center gap-1">
          <div className="flex items-center rounded-md border border-divider" role="group" aria-label="Graph mode">
            <button type="button" onClick={() => onFocusNote?.(null)} aria-pressed={!focusNote}
              className={`rounded-l-md px-2.5 py-1 text-[12px] ${!focusNote ? 'bg-accent-wash text-accent' : 'text-ink-soft hover:text-ink'}`}>Global</button>
            <select
              aria-label="Local graph of note"
              value={focusNote ? focusNoteId : ''}
              onChange={(e) => onFocusNote?.(e.target.value || null)}
              className={`max-w-[11rem] rounded-r-md border-l border-divider bg-transparent px-2 py-1 text-[12px] outline-none ${focusNote ? 'bg-accent-wash text-accent' : 'text-ink-soft'}`}
            >
              <option value="">Local: pick a note…</option>
              {allNotes.map((n) => <option key={n.id} value={n.id}>{n.title || 'Untitled note'}</option>)}
            </select>
          </div>
          <button type="button" onClick={() => zoomAt(1 / 1.25)} aria-label="Zoom out" title="Zoom out (−)" className={btn}><ZoomOut size={14} /></button>
          <button type="button" onClick={() => zoomAt(1.25)} aria-label="Zoom in" title="Zoom in (+)" className={btn}><ZoomIn size={14} /></button>
          <button type="button" onClick={fit} aria-label="Fit to screen" title="Fit to screen (0)" className={btn}><Maximize size={14} /></button>
          <button type="button" onClick={startAnimation} aria-pressed={animating} title="Time-lapse: watch the graph grow in the order notes were written" className={btn}>
            {animating ? <Square size={13} aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}<span className="hidden md:inline">{animating ? 'Stop' : 'Time-lapse'}</span>
          </button>
          <button type="button" onClick={togglePanel} aria-pressed={panelOpen} aria-controls="graph-settings" className={`${btn} ${panelOpen ? 'bg-surface text-ink' : ''}`}>
            <Settings2 size={14} aria-hidden="true" /><span className="hidden md:inline">Settings</span>
          </button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <div ref={wrapRef} className="relative min-w-0 flex-1 overflow-hidden">
          <canvas
            ref={canvasRef}
            tabIndex={0}
            role="img"
            aria-label={`${focusNote ? `Local graph of ${focusNote.title}` : 'Graph of your notes'}: ${graph.nodes.length} notes and ${graph.edges.length} links, grouped by subject. Scroll or press plus and minus to zoom, arrow keys to pan, 0 to fit. The notes are also listed below.`}
            aria-describedby="graph-help"
            className="absolute inset-0 block outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
            style={{ touchAction: 'none', cursor: 'grab' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onPointerLeave={onPointerLeave}
            onContextMenu={onContextMenu}
            onKeyDown={onKeyDown}
          />
          {(loading || syncing) && (
            <p className="pointer-events-none absolute left-1/2 top-3 flex -translate-x-1/2 items-center gap-2 rounded-full border border-divider bg-paper px-3 py-1 text-[12px] text-ink-soft shadow-sm">
              <Loader2 size={12} className="animate-spin" aria-hidden="true" /> {syncing ? 'Saving…' : 'Mapping your notes…'}
            </p>
          )}
          {error && <p role="alert" className="absolute left-1/2 top-3 -translate-x-1/2 text-[13px] text-danger">{error}</p>}
          {hoverInfo && !loading && (
            <p aria-hidden="true" className="pointer-events-none absolute right-3 top-3 max-w-[50%] truncate rounded-md border border-divider bg-paper/95 px-2.5 py-1 text-[12px] text-ink shadow-sm">
              {hoverInfo.title}{hoverInfo.subject && <span className="text-ink-muted"> · {hoverInfo.subject}</span>}
            </p>
          )}
          {(empty || lonely) && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
              <p className="text-[15px] font-medium text-ink">{lonely ? 'This note isn’t linked to anything yet' : settings.filters.search ? 'No note matches the search' : 'No notes to show'}</p>
              <p className="mt-1 max-w-sm text-[13px] text-ink-muted">
                {lonely ? 'Type [[ in a note to link it to another, or Shift-drag between two dots in the whole graph.' : 'Write a few notes and link them with [[ — they’ll appear here as a web.'}
              </p>
            </div>
          )}

          {/* Legend: the subjects on the map — click one to fly to it. */}
          {settings.colorBy === 'subject' && legend.length > 1 && (
            <div className="absolute bottom-3 left-3 max-h-[45%] w-56 overflow-hidden rounded-lg border border-divider bg-paper/95 shadow-sm">
              <button type="button" onClick={() => setLegendOpen((o) => !o)} aria-expanded={legendOpen}
                className="flex w-full items-center justify-between px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-ink-muted hover:text-ink">
                Subjects <span className="mono normal-case">{legend.length}</span>
              </button>
              {legendOpen && (
                <ul className="max-h-60 overflow-y-auto pb-1.5">
                  {legend.map((g) => (
                    <li key={g.key}>
                      <button type="button" onClick={() => fitCluster(g.key)} title={`Show ${g.name}`}
                        className="flex w-full items-center gap-2 px-3 py-1 text-left text-[12px] text-ink-soft hover:bg-surface hover:text-ink">
                        <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: g.color }} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{g.name}</span>
                        <span className="mono text-[10px] text-ink-muted">{g.count}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <p id="graph-help" className="pointer-events-none absolute bottom-3 right-3 hidden rounded-md bg-paper/80 px-2 py-1 text-[11px] text-ink-muted lg:block">
            Click to open · drag to move · Shift-drag to link · right-click a line to unlink
          </p>
          {/* The same notes as a plain list, for screen readers and keyboard users. */}
          <nav aria-label="Notes in the graph" className="sr-only">
            <ul>
              {graph.nodes.filter((n) => n.kind === 'note').slice(0, 300).map((n) => (
                <li key={n.id}>
                  <button type="button" onClick={() => onSelectNote?.(n.id, n.notebook_id)}>{n.title}, {n.degree} {n.degree === 1 ? 'link' : 'links'}</button>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        {panelOpen && (
          <aside id="graph-settings" aria-label="Graph settings" className="flex w-72 shrink-0 flex-col overflow-y-auto border-l border-divider bg-paper">
            <div className="flex items-center justify-between px-4 py-2.5">
              <h2 className="text-[13px] font-semibold text-ink">Graph settings</h2>
              <button type="button" onClick={togglePanel} aria-label="Close settings" className="p-1 text-ink-muted hover:text-ink"><X size={14} /></button>
            </div>

            {focusNote && (
              <Section title="Local graph">
                <Slider label="Depth" value={settings.local.depth} min={1} max={5} step={1} onChange={(v) => update('local', { depth: v })} format={(v) => `${v} link${v === 1 ? '' : 's'} away`} />
                <Toggle label="Incoming links" checked={settings.local.incoming} onChange={(v) => update('local', { incoming: v })} hint="Notes that link to this one" />
                <Toggle label="Outgoing links" checked={settings.local.outgoing} onChange={(v) => update('local', { outgoing: v })} hint="Notes this one links to" />
                <Toggle label="Neighbor links" checked={settings.local.neighbors} onChange={(v) => update('local', { neighbors: v })} hint="Links between the other notes, not just to this one" />
              </Section>
            )}

            <Section title="Filters">
              <input
                type="search"
                value={settings.filters.search}
                onChange={(e) => update('filters', { search: e.target.value })}
                placeholder="Search notes…"
                aria-label="Search notes in the graph"
                className="w-full border border-divider bg-surface px-2.5 py-1.5 text-[12px] text-ink outline-none placeholder:text-ink-muted focus:border-accent"
              />
              <Toggle label="Notebooks" checked={settings.filters.notebooks} onChange={(v) => update('filters', { notebooks: v })} hint="Show each notebook as a square, joined to its notes" />
              <Toggle label="Existing notes only" checked={settings.filters.existingOnly} onChange={(v) => update('filters', { existingOnly: v })} hint="Off: also show links to notes that were deleted" />
              <Toggle label="Orphans" checked={settings.filters.orphans} onChange={(v) => update('filters', { orphans: v })} hint="Notes with no links at all" />
            </Section>

            <Section title="Groups">
              <label className="flex items-center justify-between gap-3 text-[12px] text-ink-soft">
                Colour by
                <select value={settings.colorBy} onChange={(e) => setSettings((s) => ({ ...s, colorBy: e.target.value }))}
                  className="border border-divider bg-surface px-2 py-1 text-[12px] text-ink outline-none focus:border-accent">
                  <option value="subject">Subject</option>
                  <option value="notebook">Notebook</option>
                  <option value="none">Nothing</option>
                </select>
              </label>
              {settings.groups.map((g, i) => (
                <div key={i} className="flex items-center gap-2">
                  <input type="color" value={g.color} aria-label={`Colour of group ${i + 1}`}
                    onChange={(e) => setSettings((s) => ({ ...s, groups: s.groups.map((x, j) => (j === i ? { ...x, color: e.target.value } : x)) }))}
                    className="h-6 w-6 shrink-0 cursor-pointer rounded border border-divider bg-transparent p-0" />
                  <input value={g.query} placeholder="title text, notebook:…, subject:…" aria-label={`Group ${i + 1} search`}
                    onChange={(e) => setSettings((s) => ({ ...s, groups: s.groups.map((x, j) => (j === i ? { ...x, query: e.target.value } : x)) }))}
                    className="min-w-0 flex-1 border border-divider bg-surface px-2 py-1 text-[12px] text-ink outline-none focus:border-accent" />
                  <button type="button" aria-label={`Remove group ${i + 1}`} onClick={() => setSettings((s) => ({ ...s, groups: s.groups.filter((_, j) => j !== i) }))}
                    className="p-1 text-ink-muted hover:text-danger"><X size={13} /></button>
                </div>
              ))}
              <button type="button" onClick={() => setSettings((s) => ({ ...s, groups: [...s.groups, { query: '', color: GROUP_PRESETS[s.groups.length % GROUP_PRESETS.length] }] }))}
                className="flex items-center justify-center gap-1.5 border border-dashed border-divider-strong py-1.5 text-[12px] text-ink-soft hover:border-accent hover:text-accent">
                <Plus size={12} aria-hidden="true" /> New group
              </button>
              <p className="text-[11px] leading-snug text-ink-muted">Colour notes whose title contains some text, or use <span className="mono">notebook:name</span> / <span className="mono">subject:name</span>. Groups win over the colour-by setting; the first matching group wins.</p>
            </Section>

            <Section title="Display">
              <Toggle label="Arrows" checked={settings.display.arrows} onChange={(v) => update('display', { arrows: v })} hint="Show which way each link points" />
              <Toggle label="Subject names" checked={settings.display.clusterLabels} onChange={(v) => update('display', { clusterLabels: v })} hint="Name each subject's region when zoomed out" />
              <Slider label="Text fade threshold" value={settings.display.textFade} min={0} max={1} step={0.05} onChange={(v) => update('display', { textFade: v })} format={(v) => (v < 0.2 ? 'always' : v > 0.8 ? 'close up' : Math.round(v * 100) + '%')} />
              <Slider label="Node size" value={settings.display.nodeSize} min={0.4} max={3} step={0.1} onChange={(v) => update('display', { nodeSize: v })} format={(v) => `${v.toFixed(1)}×`} />
              <Slider label="Link thickness" value={settings.display.linkThickness} min={0.3} max={4} step={0.1} onChange={(v) => update('display', { linkThickness: v })} format={(v) => `${v.toFixed(1)}×`} />
              <button type="button" onClick={startAnimation} className="flex items-center justify-center gap-1.5 border border-divider py-1.5 text-[12px] text-ink-soft hover:border-accent hover:text-accent">
                {animating ? <Square size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />} {animating ? 'Stop' : 'Animate'}
              </button>
            </Section>

            <Section title="Forces">
              <Slider label="Subject grouping" value={settings.forces.cluster} min={0} max={1} step={0.05} onChange={(v) => { update('forces', { cluster: v }); reheat(); }} format={(v) => (v === 0 ? 'off' : v.toFixed(2))} hint="How strongly each subject's notes gather into their own region" />
              <Slider label="Center force" value={settings.forces.center} min={0} max={1} step={0.05} onChange={(v) => { update('forces', { center: v }); reheat(); }} format={(v) => v.toFixed(2)} />
              <Slider label="Repel force" value={settings.forces.repel} min={0} max={20} step={0.5} onChange={(v) => { update('forces', { repel: v }); reheat(); }} format={(v) => v.toFixed(1)} />
              <Slider label="Link force" value={settings.forces.link} min={0} max={1} step={0.05} onChange={(v) => { update('forces', { link: v }); reheat(); }} format={(v) => v.toFixed(2)} />
              <Slider label="Link distance" value={settings.forces.distance} min={30} max={500} step={10} onChange={(v) => { update('forces', { distance: v }); reheat(); }} />
            </Section>

            <div className="p-4">
              <button type="button" onClick={() => { setSettings(mergeSettings(DEFAULT_GRAPH_SETTINGS)); reheat(0.8); }}
                className="flex w-full items-center justify-center gap-1.5 border border-divider py-1.5 text-[12px] text-ink-soft hover:border-ink hover:text-ink">
                <RotateCcw size={12} aria-hidden="true" /> Restore default settings
              </button>
            </div>
          </aside>
        )}
      </div>
      {menu.element}
    </div>
  );
}
