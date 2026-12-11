// Theory of computation: finite automata (DFA, NFA), pushdown automata and
// Turing machines, for the state-diagram blocks. Label syntax, checks,
// step-by-step runs, subset construction, minimisation and layout. Pure data —
// no React — so the unit tests and the diagram templates can use it.
//
// A machine (one diagram snapshot):
//   { kind: 'dfa' | 'nfa' | 'pda' | 'tm',
//     states: [{ id, name, x, y, accept?, reject? }],
//     start: stateId | null,
//     transitions: [{ id, from, to, label, bend?, angle? }],
//     caption?, sample? }
// One arrow carries every move between two states, written the textbook way:
//   DFA / NFA  a, b          (NFA also ε)
//   PDA        a, Z → AZ     read, pop → push; moves separated by ;
//   TM         0 → X, R      read → write, move; `0 → R` keeps the symbol
//
// A recorded run adds `run` to each step (what to highlight, the tape, the
// stack, the verdict) and a `caption` saying what happened.

export const EPS = 'ε';
export const BLANK = '␣';
export const TOC_KINDS = ['dfa', 'nfa', 'pda', 'tm'];
export const isTocKind = (k) => TOC_KINDS.includes(k);

export const KIND_INFO = {
  dfa: {
    short: 'DFA', placeholder: 'a, b', sep: ', ', ok: 'Valid DFA',
    hint: 'One symbol per move · several on one arrow: a, b',
  },
  nfa: {
    short: 'NFA', placeholder: 'a, ε', sep: ', ', ok: 'Valid NFA',
    hint: 'Symbols separated by commas · ε is an empty move (type eps)',
  },
  pda: {
    short: 'PDA', placeholder: 'a, Z → AZ', sep: '; ', ok: 'Valid PDA',
    hint: 'read, pop → push  e.g. a, Z → AZ · ε = nothing (type eps) · ; between moves',
  },
  tm: {
    short: 'TM', placeholder: '0 → X, R', sep: '; ', ok: 'Valid Turing machine',
    hint: 'read → write, move (L R S)  e.g. 0 → X, R · 0 → R keeps it · ␣ = blank (type _) · ; between moves',
  },
};

const NO_START = 'Choose a start state first: select a state and press Start.';
const MAX_INPUT = 120;
const MAX_TM_MOVES = 150;
const MAX_PDA_CONFIGS = 20000;
const MAX_STACK = 40;
const MAX_DFA_STATES = 24;

// ─── Symbols and labels ──────────────────────────────────────────────────────

const EPS_WORD = /^(?:ε|λ|eps|epsilon|lambda)$/i;
const BLANK_WORD = /^(?:␣|_|□|blank)$/i;
const MOVES = { L: 'L', R: 'R', S: 'S', N: 'S', '<': 'L', '>': 'R' };
const ARROW = /\s*(?:->|=>|→|\/)\s*/;

export function normSymbol(kind, raw) {
  const s = String(raw ?? '').trim();
  if (EPS_WORD.test(s)) return EPS;
  if (kind === 'tm' && BLANK_WORD.test(s)) return BLANK;
  return s;
}

const symCompare = (a, b) => {
  if (a === b) return 0;
  if (a === BLANK || a === EPS) return 1;
  if (b === BLANK || b === EPS) return -1;
  return a.localeCompare(b, undefined, { numeric: true });
};
const sortSyms = (set) => [...set].sort(symCompare);

/** Light clean-up of what was typed: aliases (eps → ε, _ → ␣, -> → →) and spacing. Never changes the meaning. */
export function tidyLabel(kind, text) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (kind === 'dfa' || kind === 'nfa') {
    const seen = [];
    s.split(/[\s,;]+/).filter(Boolean).forEach((t) => { const v = normSymbol(kind, t); if (!seen.includes(v)) seen.push(v); });
    return seen.join(', ');
  }
  return s
    .replace(new RegExp(ARROW.source, 'g'), ' → ')
    .replace(/\s*,\s*/g, ', ')
    .replace(/\s*;\s*/g, '; ')
    .split(/(\s|,|;|→)/)
    .map((part) => (!part || /^(\s|,|;|→)$/.test(part) ? part : normSymbol(kind, part)))
    .join('')
    .replace(/^[,;\s]+|[,;\s]+$/g, '');
}

// ─── Notation ────────────────────────────────────────────────────────────────
// PDA and TM labels can be written two ways; each diagram picks one and every
// label is shown in it, whatever it was typed as.
//   slash (default)  a, Z/AZ     a/X, R
//   arrow            a, Z → AZ   a → X, R
export const notationOf = (data) => (data?.notation === 'arrow' ? 'arrow' : 'slash');
export const NOTATION_EXAMPLE = {
  pda: { slash: 'a, Z/AZ', arrow: 'a, Z → AZ' },
  tm: { slash: 'a/X, R', arrow: 'a → X, R' },
};

/** A label in the diagram's notation (labels that don't parse are only tidied). */
export function formatLabel(kind, label, notation = 'slash') {
  if (kind === 'dfa' || kind === 'nfa') return tidyLabel(kind, label);
  const { rules, errors } = parseLabel(kind, label);
  if (errors.length || !rules.length) return tidyLabel(kind, label);
  return rules.map((r) => ruleText(kind, r, notation)).join('; ');
}

/** The lines an arrow's label is drawn on: one per move for PDA/TM. */
export function labelLines(kind, label, notation = 'slash') {
  const s = formatLabel(kind, label, notation);
  if (!s) return [];
  if (kind === 'pda' || kind === 'tm') return s.split(/\s*;\s*/).filter(Boolean);
  return [s];
}

// ─── Symbol boxes (the label editor) ─────────────────────────────────────────
// A label as rows of cells, one cell per symbol:
//   dfa/nfa  [[a, b, …]]            pda  [[read, pop, push], …]     tm  [[read, write, move], …]
// null when the label can't be read as boxes (it's then edited as text).
export function labelToRows(kind, label) {
  const raw = String(label ?? '').trim();
  if (kind === 'dfa' || kind === 'nfa') {
    const cells = raw ? raw.split(/[\s,;]+/).filter(Boolean).map((t) => normSymbol(kind, t)) : [];
    return [cells.length ? cells : ['']];
  }
  if (!raw) return [['', '', '']];
  const { rules, errors } = parseLabel(kind, raw);
  if (errors.length || !rules.length) return null;
  return kind === 'pda' ? rules.map((r) => [r.read, r.pop, r.push || EPS]) : rules.map((r) => [r.read, r.write, r.move]);
}

/**
 * Rows of cells back to a label. Empty cells take the obvious default:
 * PDA read/pop/push → ε; TM read → ␣ (blank), write → what was read, move → R.
 */
export function rowsToLabel(kind, rows, notation = 'slash') {
  if (kind === 'dfa' || kind === 'nfa') return tidyLabel(kind, rows.flat().map((c) => String(c ?? '').trim()).filter(Boolean).join(', '));
  const out = [];
  rows.forEach((row) => {
    const [a, b, c] = [0, 1, 2].map((i) => String(row?.[i] ?? '').trim());
    if (!a && !b && !c) return;
    if (kind === 'pda') {
      const push = c && !EPS_WORD.test(c) ? c.replace(/[\s,]/g, '').replace(/ε/g, '') : '';
      out.push(ruleText('pda', { read: normSymbol('pda', a || EPS), pop: normSymbol('pda', b || EPS), push }, notation));
      return;
    }
    const read = normSymbol('tm', a || BLANK);
    const write = b ? normSymbol('tm', b) : read;
    const move = MOVES[(c || 'R').toUpperCase()] || c;
    out.push(ruleText('tm', { read, write, move, keep: !b }, notation));
  });
  return out.join('; ');
}

/**
 * Parse an arrow's label into moves.
 *   dfa/nfa → [{ read }]            pda → [{ read, pop, push }]
 *   tm      → [{ read, write, move, keep }]
 * Errors are short sentences shown to the student.
 */
export function parseLabel(kind, text) {
  const raw = String(text ?? '').trim();
  const rules = [];
  const errors = [];
  if (!raw) return { rules, errors: ['no label yet'] };

  if (kind === 'dfa' || kind === 'nfa') {
    raw.split(/[\s,;]+/).filter(Boolean).forEach((tok) => {
      const read = normSymbol(kind, tok);
      if (read === EPS && kind === 'dfa') { if (!errors.length) errors.push('ε-moves need an NFA'); return; }
      if (!rules.some((r) => r.read === read)) rules.push({ read });
    });
    return { rules, errors };
  }

  raw.split(/\s*[;\n]\s*/).filter(Boolean).forEach((part) => {
    const sides = part.split(ARROW);
    if (sides.length !== 2) {
      errors.push(kind === 'pda' ? `“${part}”: write it as read, pop → push` : `“${part}”: write it as read → write, move`);
      return;
    }
    const [lhs, rhs] = sides;
    if (kind === 'pda') {
      const l = lhs.split(',').map((x) => x.trim());
      if (l.length !== 2 || !l[0] || !l[1]) { errors.push(`“${part}”: the left side is read, pop (e.g. a, Z)`); return; }
      const read = normSymbol(kind, l[0]);
      const pop = normSymbol(kind, l[1]);
      if (pop !== EPS && Array.from(pop).length > 1) { errors.push(`“${part}”: pop one stack symbol at a time (or ε)`); return; }
      const pushRaw = rhs.replace(/[\s,]/g, '');
      const push = !pushRaw || EPS_WORD.test(pushRaw) ? '' : pushRaw.replace(/ε/g, '');
      rules.push({ read, pop, push });
      return;
    }
    // Turing machine
    const reads = lhs.split(',').map((x) => normSymbol(kind, x)).filter(Boolean);
    const r = rhs.split(',').map((x) => x.trim()).filter(Boolean);
    if (!reads.length || !r.length || r.length > 2) { errors.push(`“${part}”: write it as read → write, move`); return; }
    const write = r.length === 2 ? normSymbol(kind, r[0]) : null;
    const move = MOVES[r[r.length - 1].toUpperCase()];
    if (!move) { errors.push(`“${part}”: the move must be L, R or S`); return; }
    if (reads.includes(EPS) || write === EPS) { errors.push(`“${part}”: a Turing machine always reads a symbol (␣ is blank)`); return; }
    reads.forEach((read) => rules.push({ read, write: write ?? read, move, keep: write == null }));
  });
  return { rules, errors };
}

export function ruleText(kind, r, notation = 'slash') {
  const arrow = notation === 'arrow';
  if (kind === 'pda') return arrow ? `${r.read}, ${r.pop} → ${r.push || EPS}` : `${r.read}, ${r.pop}/${r.push || EPS}`;
  if (kind === 'tm') {
    if (!arrow) return `${r.read}/${r.write}, ${r.move}`;
    return r.keep ? `${r.read} → ${r.move}` : `${r.read} → ${r.write}, ${r.move}`;
  }
  return r.read;
}

// ─── The machine, compiled ───────────────────────────────────────────────────

export function compile(data) {
  const kind = isTocKind(data?.kind) ? data.kind : 'dfa';
  const states = (data?.states || []).filter((s) => s && s.id);
  const byId = Object.fromEntries(states.map((s) => [s.id, s]));
  const name = (id) => byId[id]?.name || '?';
  const start = byId[data?.start] ? data.start : null;
  const edges = (data?.transitions || [])
    .filter((t) => t && byId[t.from] && byId[t.to])
    .map((t) => ({ ...t, ...parseLabel(kind, t.label) }));
  const out = Object.fromEntries(states.map((s) => [s.id, []]));
  edges.forEach((e) => out[e.from].push(e));
  const order = Object.fromEntries(states.map((s, i) => [s.id, i]));

  const sigma = new Set();
  const gamma = new Set();
  const all = edges.flatMap((e) => e.rules);
  if (kind === 'dfa' || kind === 'nfa' || kind === 'pda') all.forEach((r) => { if (r.read !== EPS) sigma.add(r.read); });
  if (kind === 'pda') {
    all.forEach((r) => {
      if (r.pop !== EPS) gamma.add(r.pop);
      Array.from(r.push).forEach((c) => gamma.add(c));
    });
  }
  if (kind === 'tm') {
    const written = new Set(all.filter((r) => !r.keep).map((r) => r.write));
    all.forEach((r) => { gamma.add(r.read); gamma.add(r.write); });
    gamma.add(BLANK);
    // Σ: what's read but never written is input; failing that, everything but blank.
    all.forEach((r) => { if (r.read !== BLANK && !written.has(r.read)) sigma.add(r.read); });
    if (!sigma.size) gamma.forEach((x) => { if (x !== BLANK) sigma.add(x); });
  }
  return { kind, states, byId, name, start, edges, out, order, sigma: sortSyms(sigma), gamma: sortSyms(gamma) };
}

const omit = (obj, keys) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !keys.includes(k)));

const orderIds = (g, ids) => [...new Set(ids)].sort((a, b) => g.order[a] - g.order[b]);
const setText = (g, ids) => (ids.length ? `{${ids.map(g.name).join(', ')}}` : '∅');
const reads = (e, sym) => e.rules.some((r) => r.read === sym);

function reachable(g) {
  const seen = new Set(g.start ? [g.start] : []);
  const queue = [...seen];
  while (queue.length) {
    const s = queue.shift();
    g.out[s].forEach((e) => { if (!seen.has(e.to)) { seen.add(e.to); queue.push(e.to); } });
  }
  return seen;
}

// ─── Checks ──────────────────────────────────────────────────────────────────

/**
 * Problems and notes about a machine, for the line under the diagram.
 * level: 'error' (it can't run as drawn), 'warn' (runs, but probably not
 * what you meant), 'note' (worth knowing).
 */
export function analyze(data) {
  const g = compile(data);
  const issues = [];
  const add = (level, text, extra = {}) => issues.push({ level, text, ...extra });
  const { kind } = g;

  if (!g.states.length) return { g, issues };
  if (!g.start) add('error', 'No start state yet: select a state and press Start.');

  g.edges.forEach((e) => {
    if (e.errors.length) add('error', `${g.name(e.from)} → ${g.name(e.to)}: ${e.errors[0]}`, { edge: e.id });
  });

  const names = new Map();
  g.states.forEach((s) => names.set(s.name, (names.get(s.name) || 0) + 1));
  [...names].filter(([, n]) => n > 1).forEach(([n]) => add('warn', `Two states are called ${n}`));

  if (kind === 'dfa') {
    g.states.forEach((s) => {
      const counts = new Map();
      g.out[s.id].forEach((e) => e.rules.forEach((r) => counts.set(r.read, (counts.get(r.read) || 0) + 1)));
      [...counts].filter(([, n]) => n > 1).forEach(([sym, n]) => add('error', `${s.name} has ${n} moves on ${sym}: a DFA allows one (an NFA allows several)`, { state: s.id }));
    });
    const missing = g.states
      .map((s) => ({ s, syms: g.sigma.filter((a) => !g.out[s.id].some((e) => reads(e, a))) }))
      .filter((m) => m.syms.length);
    if (missing.length && g.sigma.length) {
      const list = missing.slice(0, 3).map((m) => `${m.s.name} on ${m.syms.join(', ')}`).join('; ');
      add('warn', `Not complete: no move for ${list}${missing.length > 3 ? '; …' : ''}. Input needing one is rejected; add a trap state to complete it.`, { state: missing[0].s.id });
    }
  }

  if (kind === 'nfa' && g.start && !g.edges.some((e) => e.errors.length)) {
    const det = g.states.every((s) => {
      const syms = g.out[s.id].flatMap((e) => e.rules.map((r) => r.read));
      return !syms.includes(EPS) && new Set(syms).size === syms.length;
    });
    if (det && g.edges.length) add('note', 'No ε-moves and no choices: this is also a valid DFA.');
  }

  if (kind === 'tm') {
    g.states.forEach((s) => {
      const counts = new Map();
      g.out[s.id].forEach((e) => e.rules.forEach((r) => counts.set(r.read, (counts.get(r.read) || 0) + 1)));
      [...counts].filter(([, n]) => n > 1).forEach(([sym]) => add('error', `${s.name} has more than one move on ${sym}: this runs deterministic machines`, { state: s.id }));
      if ((s.accept || s.reject) && g.out[s.id].length) add('note', `${s.name} halts the machine, so its outgoing moves never run`, { state: s.id });
    });
    if (g.states.some((s) => s.accept && s.reject)) add('warn', 'A state is marked both accept and reject');
  }

  if (g.start) {
    const seen = reachable(g);
    const lost = g.states.filter((s) => !seen.has(s.id));
    if (lost.length) add('note', `Can't be reached from the start: ${lost.map((s) => s.name).join(', ')}`, { state: lost[0].id });
  }
  if (!g.states.some((s) => s.accept)) {
    add('note', kind === 'tm' ? 'No accept state: this machine can never accept.' : 'No accepting state, so it accepts nothing. Select a state and press Accepting.');
  }
  return { g, issues };
}

// ─── Formal definition and transition table ──────────────────────────────────

export function formalParts(data) {
  const g = compile(data);
  const set = (xs) => `{${xs.join(', ')}}`;
  const Q = set(g.states.map((s) => s.name));
  const q0 = g.start ? g.name(g.start) : '?';
  const F = set(g.states.filter((s) => s.accept).map((s) => s.name));
  if (g.kind === 'pda') {
    const z0 = data?.bottom ?? 'Z';
    return { tuple: 'M = (Q, Σ, Γ, δ, q₀, Z₀, F)', parts: [['Q', Q], ['Σ', set(g.sigma)], ['Γ', set(sortSyms(new Set([...g.gamma, ...(z0 ? [z0] : [])])))], ['q₀', q0], ['Z₀', z0 || EPS], ['F', F]] };
  }
  if (g.kind === 'tm') {
    const rej = g.states.filter((s) => s.reject).map((s) => s.name);
    return {
      tuple: 'M = (Q, Σ, Γ, δ, q₀, ␣, F)',
      parts: [['Q', Q], ['Σ', set(g.sigma)], ['Γ', set(g.gamma)], ['q₀', q0], ['F', F], ...(rej.length ? [['reject', set(rej)]] : [])],
    };
  }
  return { tuple: 'M = (Q, Σ, δ, q₀, F)', parts: [['Q', Q], ['Σ', set(g.sigma)], ['q₀', q0], ['F', F]] };
}

/**
 * The δ table.
 *  dfa/nfa: { columns: [symbols], rows: [{ state, start, accept, cells: [{ text, bad }] }] }
 *  pda/tm:  { columns: [...], rows: [{ state, start, accept, cells: [text…] }] } one row per move
 */
export function transitionTable(data) {
  const g = compile(data);
  if (g.kind === 'dfa' || g.kind === 'nfa') {
    const hasEps = g.edges.some((e) => reads(e, EPS));
    const columns = [...g.sigma, ...(g.kind === 'nfa' && hasEps ? [EPS] : [])];
    const rows = g.states.map((s) => ({
      state: s.name, start: s.id === g.start, accept: !!s.accept,
      cells: columns.map((a) => {
        const to = orderIds(g, g.out[s.id].filter((e) => reads(e, a)).map((e) => e.to));
        if (g.kind === 'dfa') return to.length === 1 ? { text: g.name(to[0]) } : to.length ? { text: setText(g, to), bad: true } : { text: '—', empty: true };
        return to.length ? { text: setText(g, to) } : { text: '∅', empty: true };
      }),
    }));
    return { columns, rows };
  }
  const columns = g.kind === 'pda' ? ['Read', 'Pop', 'Push', 'Next'] : ['Read', 'Write', 'Move', 'Next'];
  const rows = [];
  g.states.forEach((s) => {
    g.out[s.id].forEach((e) => e.rules.forEach((r) => rows.push({
      state: s.name, start: s.id === g.start, accept: !!s.accept,
      cells: g.kind === 'pda' ? [r.read, r.pop, r.push || EPS, g.name(e.to)] : [r.read, r.write, r.move, g.name(e.to)],
    })));
  });
  return { columns, rows };
}

/**
 * The transition table as a grid, the way it's drawn on paper: one row per
 * state, one column per symbol, the move in each cell.
 *   DFA  q1        NFA  {q1, q2} / ∅      PDA  columns "a, Z" → (q1, AZ)     TM  (q1, X, R)
 * Cells: { text, empty?, bad? }. Rows: { state, start, accept, reject, cells }.
 */
export function transitionGrid(data) {
  const g = compile(data);
  const nm = (id) => g.name(id);
  let columns;
  let cellFor;
  if (g.kind === 'dfa' || g.kind === 'nfa') {
    columns = [...g.sigma, ...(g.kind === 'nfa' && g.edges.some((e) => reads(e, EPS)) ? [EPS] : [])];
    cellFor = (s, a) => {
      const to = orderIds(g, g.out[s.id].filter((e) => reads(e, a)).map((e) => e.to));
      if (g.kind === 'dfa') return to.length === 1 ? { text: nm(to[0]) } : to.length ? { text: setText(g, to), bad: true } : { text: '', empty: true };
      return to.length ? { text: setText(g, to) } : { text: '∅', empty: true };
    };
  } else if (g.kind === 'pda') {
    const pairs = [];
    g.edges.forEach((e) => e.rules.forEach((r) => { const k = `${r.read}, ${r.pop}`; if (!pairs.some((p) => p.k === k)) pairs.push({ k, read: r.read, pop: r.pop }); }));
    pairs.sort((x, y) => symCompare(x.read, y.read) || symCompare(x.pop, y.pop));
    columns = pairs.map((p) => p.k);
    cellFor = (s, col) => {
      const p = pairs.find((x) => x.k === col);
      const moves = g.out[s.id].flatMap((e) => e.rules.filter((r) => r.read === p.read && r.pop === p.pop).map((r) => `(${nm(e.to)}, ${r.push || EPS})`));
      return moves.length ? { text: moves.join(', ') } : { text: '', empty: true };
    };
  } else {
    columns = [...g.sigma, ...g.gamma.filter((x) => !g.sigma.includes(x) && x !== BLANK), BLANK];
    cellFor = (s, a) => {
      const moves = g.out[s.id].flatMap((e) => e.rules.filter((r) => r.read === a).map((r) => `(${nm(e.to)}, ${r.write}, ${r.move})`));
      return moves.length ? { text: moves.join(', '), bad: moves.length > 1 } : { text: '', empty: true };
    };
  }
  return {
    columns,
    rows: g.states.map((s) => ({ state: s.name, start: s.id === g.start, accept: !!s.accept, reject: !!s.reject, cells: columns.map((c) => cellFor(s, c)) })),
  };
}

// ─── Running a machine ───────────────────────────────────────────────────────

/** Split an input string into symbols: by spaces/commas if it has any, else longest match against the alphabet. */
export function tokenize(input, symbols = []) {
  const s = String(input ?? '').trim();
  if (!s || EPS_WORD.test(s)) return [];
  if (/[\s,]/.test(s)) return s.split(/[\s,]+/).filter(Boolean);
  const multi = symbols.filter((x) => Array.from(x).length > 1).sort((a, b) => b.length - a.length);
  const out = [];
  let i = 0;
  while (i < s.length) {
    const m = multi.find((x) => s.startsWith(x, i));
    const tok = m || Array.from(s.slice(i))[0];
    out.push(tok);
    i += tok.length;
  }
  return out;
}

const showInput = (tokens) => (tokens.length ? (tokens.every((t) => Array.from(t).length === 1) ? tokens.join('') : tokens.join(' ')) : EPS);

// The drawing a recorded step shows: the machine without any earlier run.
const graphOf = (data) => omit(data, ['run', 'caption', 'phase', 'view']);

function closureOf(g, ids) {
  const seen = new Set(ids);
  const stack = [...ids];
  const used = new Set();
  while (stack.length) {
    const s = stack.pop();
    g.out[s].forEach((e) => {
      if (!reads(e, EPS)) return;
      used.add(e.id);
      if (!seen.has(e.to)) { seen.add(e.to); stack.push(e.to); }
    });
  }
  return { set: orderIds(g, seen), used: [...used] };
}

function runFinite(g, base, tokens) {
  const steps = [];
  const at = (run, caption) => steps.push({ ...base, run: { input: tokens, ...run }, caption });

  if (g.kind === 'dfa') {
    let cur = g.start;
    at({ pos: 0, active: [cur], taken: [] }, `Start in ${g.name(cur)} with input ${showInput(tokens)}.`);
    for (let i = 0; i < tokens.length; i++) {
      const a = tokens[i];
      const moves = g.out[cur].filter((e) => reads(e, a));
      if (!moves.length) {
        at({ pos: i, active: [cur], taken: [], verdict: 'reject' }, `${g.name(cur)} has no move on ${a}: the machine is stuck, so the input is rejected ✗`);
        return steps;
      }
      const e = moves[0];
      const note = moves.length > 1 ? ` (${moves.length} moves on ${a}: a DFA should have one, so this takes the first)` : '';
      at({ pos: i + 1, active: [e.to], taken: [e.id] }, `Read ${a}: ${g.name(cur)} → ${g.name(e.to)}${note}.`);
      cur = e.to;
    }
    const ok = !!g.byId[cur].accept;
    at({ pos: tokens.length, active: [cur], taken: [], verdict: ok ? 'accept' : 'reject' },
      ok ? `Input used up in ${g.name(cur)}, an accepting state: accepted ✓` : `Input used up in ${g.name(cur)}, which isn't accepting: rejected ✗`);
    return steps;
  }

  // NFA: follow every path at once, as a set of states.
  let { set: cur, used } = closureOf(g, [g.start]);
  const extra = cur.filter((id) => id !== g.start);
  at({ pos: 0, active: cur, taken: used },
    `Start in ${g.name(g.start)}${extra.length ? `; ε-moves also reach ${extra.map(g.name).join(', ')}` : ''}. Input ${showInput(tokens)}.`);
  for (let i = 0; i < tokens.length; i++) {
    const a = tokens[i];
    const moved = [];
    const taken = [];
    cur.forEach((s) => g.out[s].forEach((e) => { if (reads(e, a)) { moved.push(e.to); taken.push(e.id); } }));
    if (!moved.length) {
      at({ pos: i, active: cur, taken: [], verdict: 'reject' }, `No state in ${setText(g, cur)} has a move on ${a}: every path is stuck, so the input is rejected ✗`);
      return steps;
    }
    const target = orderIds(g, moved);
    const cl = closureOf(g, target);
    const grew = cl.set.length > target.length;
    at({ pos: i + 1, active: cl.set, taken: [...taken, ...(grew ? cl.used : [])] },
      `Read ${a}: ${setText(g, cur)} → ${setText(g, target)}${grew ? `, and ε-moves → ${setText(g, cl.set)}` : ''}.`);
    cur = cl.set;
  }
  const acc = cur.filter((id) => g.byId[id].accept);
  at({ pos: tokens.length, active: cur, taken: [], verdict: acc.length ? 'accept' : 'reject' },
    acc.length
      ? `Input used up. ${acc.map(g.name).join(' and ')} ${acc.length > 1 ? 'are' : 'is'} accepting, so at least one path accepts: accepted ✓`
      : `Input used up in ${setText(g, cur)}, and none of them is accepting: rejected ✗`);
  return steps;
}

function runPda(g, base, tokens, { acceptBy = 'final', bottom = 'Z' } = {}) {
  const n = tokens.length;
  const z0 = normSymbol('pda', bottom);
  const startStack = z0 && z0 !== EPS ? [z0] : [];
  const keyOf = (c) => `${c.state}\u0001${c.pos}\u0001${c.stack.join('\u0002')}`;
  const accepts = (c) => c.pos === n && (acceptBy === 'empty' ? c.stack.length === 0 : !!g.byId[c.state].accept);

  const root = { state: g.start, pos: 0, stack: startStack, parent: null, via: null };
  const queue = [root];
  const seen = new Set([keyOf(root)]);
  let best = root;
  let found = null;
  let capped = false;
  for (let qi = 0; qi < queue.length; qi++) {
    const c = queue[qi];
    if (accepts(c)) { found = c; break; }
    if (c.pos > best.pos) best = c;
    if (seen.size > MAX_PDA_CONFIGS) { capped = true; break; }
    for (const e of g.out[c.state]) {
      for (const r of e.rules) {
        if (r.read !== EPS && tokens[c.pos] !== r.read) continue;
        if (r.pop !== EPS && c.stack[0] !== r.pop) continue;
        const rest = r.pop === EPS ? c.stack : c.stack.slice(1);
        const stack = [...Array.from(r.push), ...rest];
        if (stack.length > MAX_STACK) { capped = true; continue; }
        const next = { state: e.to, pos: c.pos + (r.read === EPS ? 0 : 1), stack, parent: c, via: { e, r } };
        const k = keyOf(next);
        if (seen.has(k)) continue;
        seen.add(k);
        queue.push(next);
      }
    }
  }

  const path = [];
  for (let c = found || best; c; c = c.parent) path.unshift(c);
  const stackText = (s) => (s.length ? s.join('') : 'empty');
  const steps = path.map((c, i) => {
    const run = { input: tokens, pos: c.pos, stack: c.stack, active: [c.state], taken: c.via ? [c.via.e.id] : [] };
    if (!c.via) {
      return { ...base, run, caption: `Start in ${g.name(c.state)} with ${startStack.length ? `${startStack[0]} on the stack` : 'an empty stack'}. Input ${showInput(tokens)}.` };
    }
    const { r } = c.via;
    const from = path[i - 1].state;
    const what = [r.read === EPS ? 'read nothing (ε)' : `read ${r.read}`, r.pop === EPS ? 'pop nothing' : `pop ${r.pop}`, r.push ? `push ${r.push}` : 'push nothing'].join(', ');
    return { ...base, run, caption: `${g.name(from)} → ${g.name(c.state)}: ${what}. Stack: ${stackText(c.stack)}.` };
  });
  const last = path[path.length - 1];
  let caption;
  if (found) {
    caption = acceptBy === 'empty'
      ? `Input used up and the stack is empty: accepted ✓`
      : `Input used up in ${g.name(last.state)}, an accepting state: accepted ✓`;
  } else if (capped) {
    caption = `Gave up after trying ${seen.size.toLocaleString()} configurations without finding an accepting path: rejected ✗`;
  } else {
    caption = `No sequence of moves accepts ${showInput(tokens)}. The furthest any path gets is ${last.pos} of ${n} symbol${n === 1 ? '' : 's'}, in ${g.name(last.state)} with stack ${stackText(last.stack)}: rejected ✗`;
  }
  steps.push({ ...base, run: { input: tokens, pos: last.pos, stack: last.stack, active: [last.state], taken: [], verdict: found ? 'accept' : 'reject' }, caption });
  return steps;
}

function runTm(g, base, tokens) {
  let tape = tokens.length ? [...tokens] : [BLANK];
  let head = 0;
  let state = g.start;
  const steps = [];
  const at = (run, caption) => steps.push({ ...base, run: { tape: [...tape], head, active: [state], taken: [], ...run }, caption });
  const dir = { L: 'moves left', R: 'moves right', S: 'stays put' };

  at({}, `Start in ${g.name(state)} with ${showInput(tokens)} on the tape, the head on the first cell.`);
  for (let moves = 0; ; moves++) {
    const s = g.byId[state];
    if (s.accept) { at({ verdict: 'accept' }, `${s.name} is an accept state: the machine halts and accepts ✓`); return steps; }
    if (s.reject) { at({ verdict: 'reject' }, `${s.name} is a reject state: the machine halts and rejects ✗`); return steps; }
    if (moves >= MAX_TM_MOVES) { at({}, `Stopped after ${MAX_TM_MOVES} moves without halting: this machine may run forever on this input.`); return steps; }
    const sym = tape[head] ?? BLANK;
    let hit = null;
    for (const e of g.out[state]) { const r = e.rules.find((x) => x.read === sym); if (r) { hit = { e, r }; break; } }
    if (!hit) { at({ verdict: 'reject' }, `${s.name} has no move on ${sym}: the machine halts and rejects ✗`); return steps; }
    const { e, r } = hit;
    tape[head] = r.write;
    if (r.move === 'R') { head += 1; if (head >= tape.length) tape.push(BLANK); }
    if (r.move === 'L') { head -= 1; if (head < 0) { tape = [BLANK, ...tape]; head = 0; } }
    const from = state;
    state = e.to;
    at({ taken: [e.id] }, `${g.name(from)} reads ${sym}: ${r.write === sym ? 'keeps it' : `writes ${r.write}`}, ${dir[r.move]} → ${g.name(state)}.`);
  }
}

/** Steps for reading `input` (the Simulate panel's "Run an input"). */
export function runMachine(data, input, opts = {}) {
  const g = compile(data);
  if (!g.states.length) throw new Error('Add some states first: double-click the canvas.');
  if (!g.start) throw new Error(NO_START);
  const bad = g.edges.find((e) => e.errors.length);
  if (bad) throw new Error(`Fix the label on ${g.name(bad.from)} → ${g.name(bad.to)} first: ${bad.errors[0]}.`);
  const alphabet = g.kind === 'tm' ? g.gamma : g.sigma;
  const tokens = tokenize(input, alphabet);
  if (tokens.length > MAX_INPUT) throw new Error(`Keep the input under ${MAX_INPUT} symbols.`);
  const base = graphOf(data);
  if (g.kind === 'pda') return runPda(g, base, tokens, opts);
  if (g.kind === 'tm') return runTm(g, base, tokens.map((t) => normSymbol('tm', t)));
  return runFinite(g, base, tokens);
}

/** Accept / reject only, for quick checks (and tests). */
export function accepts(data, input, opts) {
  const steps = runMachine(data, input, opts);
  return steps[steps.length - 1].run.verdict === 'accept';
}

// ─── Layout ──────────────────────────────────────────────────────────────────

/** State radius: grows with the name so {q0,q1,q2} still fits. */
export function stateRadius(name) {
  const n = Array.from(String(name ?? '')).length;
  return Math.max(22, Math.min(48, n * 3.7 + 9));
}

/** Left-to-right layers by distance from the start state. Returns { id: { x, y } }. */
export function layoutPositions(states, transitions, startId) {
  const ids = states.map((s) => s.id);
  const adj = Object.fromEntries(ids.map((id) => [id, []]));
  transitions.forEach((t) => { if (adj[t.from] && t.from !== t.to) adj[t.from].push(t.to); });
  const layer = {};
  const queue = [];
  if (startId && adj[startId]) { layer[startId] = 0; queue.push(startId); }
  while (queue.length) {
    const s = queue.shift();
    adj[s].forEach((t) => { if (layer[t] === undefined) { layer[t] = layer[s] + 1; queue.push(t); } });
  }
  const deepest = Math.max(-1, ...Object.values(layer));
  ids.forEach((id) => { if (layer[id] === undefined) layer[id] = deepest + 1; });
  const columns = [];
  ids.forEach((id) => { (columns[layer[id]] ||= []).push(id); });
  const tallest = Math.max(1, ...columns.filter(Boolean).map((c) => c.length));
  const pos = {};
  columns.forEach((col, li) => {
    (col || []).forEach((id, k) => {
      pos[id] = { x: 100 + li * 160, y: 150 + (k + (tallest - col.length) / 2) * 130 };
    });
  });
  return pos;
}

export function arrange(data) {
  const pos = layoutPositions(data.states || [], data.transitions || [], data.start);
  return {
    states: (data.states || []).map((s) => ({ ...s, ...pos[s.id] })),
    transitions: (data.transitions || []).map((t) => (t.from === t.to ? { ...omit(t, ['bend']), angle: -90 } : omit(t, ['bend']))),
  };
}

export function nextStateName(states) {
  const used = new Set((states || []).map((s) => s.name));
  for (let i = 0; ; i++) if (!used.has(`q${i}`)) return `q${i}`;
}

export function newId(prefix, list) {
  const used = new Set((list || []).map((x) => x.id));
  for (let i = (list || []).length; ; i++) if (!used.has(`${prefix}${i}`)) return `${prefix}${i}`;
}

// Merge moves between the same two states onto one arrow, the textbook way.
function mergeEdges(moves, kind) {
  const byPair = new Map();
  moves.forEach((m) => {
    const k = `${m.from}>${m.to}`;
    if (!byPair.has(k)) byPair.set(k, { from: m.from, to: m.to, parts: [] });
    if (!byPair.get(k).parts.includes(m.label)) byPair.get(k).parts.push(m.label);
  });
  return [...byPair.values()].map((p, i) => ({
    id: `t${i}`, from: p.from, to: p.to, label: p.parts.join(KIND_INFO[kind].sep), ...(p.from === p.to ? { angle: -90 } : {}),
  }));
}

// ─── NFA → DFA (subset construction) ─────────────────────────────────────────

export function subsetSteps(data) {
  const g = compile(data);
  if (g.kind !== 'nfa' && g.kind !== 'dfa') throw new Error('Subset construction turns an NFA into a DFA.');
  if (!g.start) throw new Error(NO_START);
  const bad = g.edges.find((e) => e.errors.length);
  if (bad) throw new Error(`Fix the label on ${g.name(bad.from)} → ${g.name(bad.to)} first: ${bad.errors[0]}.`);
  if (!g.sigma.length) throw new Error('Label some moves with input symbols first.');

  const key = (ids) => ids.join('|');
  const nameOf = (ids) => (ids.length ? `{${ids.map(g.name).join(',')}}` : '∅');
  const hasEps = g.edges.some((e) => reads(e, EPS));
  const first = closureOf(g, [g.start]).set;
  const D = [{ ids: first, id: 'd0' }];
  const index = new Map([[key(first), 0]]);
  const moves = [];
  for (let i = 0; i < D.length; i++) {
    for (const a of g.sigma) {
      const moved = orderIds(g, D[i].ids.flatMap((s) => g.out[s].filter((e) => reads(e, a)).map((e) => e.to)));
      const cl = closureOf(g, moved).set;
      let j = index.get(key(cl));
      const isNew = j === undefined;
      if (isNew) {
        if (D.length >= MAX_DFA_STATES) throw new Error(`The DFA would have more than ${MAX_DFA_STATES} states: too big to draw clearly.`);
        j = D.length;
        D.push({ ids: cl, id: `d${j}` });
        index.set(key(cl), j);
      }
      moves.push({ from: i, sym: a, to: j, isNew, moved, cl });
    }
  }

  const states = D.map((d) => ({ id: d.id, name: nameOf(d.ids), accept: d.ids.some((id) => g.byId[id].accept) }));
  const finalEdges = mergeEdges(moves.map((m) => ({ from: D[m.from].id, to: D[m.to].id, label: m.sym })), 'dfa');
  const pos = layoutPositions(states, finalEdges, 'd0');
  const placed = states.map((s) => ({ ...s, ...pos[s.id] }));
  const edgeId = (from, to) => finalEdges.find((e) => e.from === from && e.to === to).id;

  const steps = [];
  const shown = [placed[0]];
  const labels = new Map();
  const snap = (run, caption) => steps.push({
    kind: 'dfa', phase: 'subset', start: 'd0', caption, run,
    states: [...shown],
    transitions: finalEdges.filter((e) => labels.has(e.id)).map((e) => ({ ...e, label: labels.get(e.id).join(', ') })),
  });
  const accNote = (d) => (states[d].accept ? ` It contains ${D[d].ids.filter((id) => g.byId[id].accept).map(g.name).join(', ')}, so it accepts.` : '');

  snap({ active: ['d0'], fresh: ['d0'] }, (hasEps
    ? `Each DFA state is a set of NFA states. Start with ε-closure(${g.name(g.start)}) = ${nameOf(first)}.`
    : `Each DFA state is a set of NFA states. Start with ${nameOf(first)}.`) + accNote(0));
  moves.forEach((m) => {
    if (m.isNew) shown.push(placed[m.to]);
    const id = edgeId(D[m.from].id, D[m.to].id);
    labels.set(id, [...(labels.get(id) || []), m.sym]);
    const reach = m.moved.length ? `the NFA can reach ${nameOf(m.moved)}` : 'no NFA state has a move, so it goes to ∅ (a trap)';
    const eps = m.moved.length && m.cl.length > m.moved.length ? `, with ε-moves ${nameOf(m.cl)}` : '';
    snap(
      { active: [D[m.from].id], taken: [id], fresh: m.isNew ? [D[m.to].id] : [] },
      `From ${nameOf(D[m.from].ids)} on ${m.sym}: ${reach}${eps}${m.isNew ? '. That is a new DFA state.' : '.'}${m.isNew ? accNote(m.to) : ''}`,
    );
  });
  const acc = states.filter((s) => s.accept).map((s) => s.name);
  snap({}, `Done: ${D.length} DFA state${D.length === 1 ? '' : 's'}. The accepting ones are the sets holding an NFA accepting state${acc.length ? `: ${acc.join(', ')}` : ' (there are none)'}.`);
  return steps;
}

// ─── DFA minimisation (partition refinement) ─────────────────────────────────

export function minimizeSteps(data) {
  const g = compile(data);
  if (g.kind !== 'dfa') throw new Error('Minimising works on a DFA.');
  if (!g.start) throw new Error(NO_START);
  const bad = g.edges.find((e) => e.errors.length);
  if (bad) throw new Error(`Fix the label on ${g.name(bad.from)} → ${g.name(bad.to)} first: ${bad.errors[0]}.`);
  for (const s of g.states) {
    const syms = g.out[s.id].flatMap((e) => e.rules.map((r) => r.read));
    const dup = syms.find((x, i) => syms.indexOf(x) !== i);
    if (dup) throw new Error(`Make it deterministic first: ${s.name} has more than one move on ${dup}.`);
  }
  if (!g.sigma.length) throw new Error('Label some moves with input symbols first.');

  const steps = [];
  const base = graphOf(data);
  let states = g.states.map((s) => ({ ...s }));
  let transitions = (data.transitions || []).filter((t) => g.byId[t.from] && g.byId[t.to]).map((t) => ({ ...t }));
  const push = (run, caption, phase = 'minimize') => steps.push({ ...base, states: states.map((s) => ({ ...s })), transitions: transitions.map((t) => ({ ...t })), run, caption, phase });

  const seen = reachable(g);
  const lost = states.filter((s) => !seen.has(s.id));
  push({}, `Minimising: merge states that behave the same on every input. ${lost.length ? '' : 'Every state can be reached from the start.'}`.trim());
  if (lost.length) {
    push({ active: lost.map((s) => s.id), verdict: 'reject' }, `${lost.map((s) => s.name).join(', ')} can't be reached from the start, so ${lost.length > 1 ? 'they are' : 'it is'} dropped.`);
    states = states.filter((s) => seen.has(s.id));
    transitions = transitions.filter((t) => seen.has(t.from) && seen.has(t.to));
  }

  // delta over what's left, completed with a trap state if any move is missing
  const delta = {};
  states.forEach((s) => { delta[s.id] = {}; });
  transitions.forEach((t) => parseLabel('dfa', t.label).rules.forEach((r) => { if (delta[t.from]) delta[t.from][r.read] = t.to; }));
  const missing = states.some((s) => g.sigma.some((a) => !delta[s.id][a]));
  if (missing) {
    const trapId = newId('s', states);
    const ys = states.map((s) => s.y);
    states.push({ id: trapId, name: 'trap', x: Math.round(states.reduce((n, s) => n + s.x, 0) / states.length), y: Math.max(...ys) + 120, accept: false });
    delta[trapId] = {};
    const extra = [];
    states.forEach((s) => g.sigma.forEach((a) => { if (!delta[s.id][a]) { delta[s.id][a] = trapId; extra.push({ from: s.id, to: trapId, label: a }); } }));
    const all = [
      ...transitions.flatMap((t) => parseLabel('dfa', t.label).rules.map((r) => ({ from: t.from, to: t.to, label: r.read }))),
      ...extra,
    ];
    transitions = mergeEdges(all, 'dfa').map((t) => {
      const old = (data.transitions || []).find((o) => o.from === t.from && o.to === t.to);
      return old ? { ...t, id: old.id, bend: old.bend, angle: old.angle ?? t.angle } : t;
    });
    push({ fresh: [trapId] }, 'Some moves are missing, so add a trap state: every missing move goes there and it never leaves.');
  }

  const groupOf = (groups) => Object.fromEntries(groups.flatMap((grp, i) => grp.map((id) => [id, i])));
  const names = (ids) => `{${ids.map((id) => states.find((s) => s.id === id).name).join(', ')}}`;
  let groups = [states.filter((s) => s.accept).map((s) => s.id), states.filter((s) => !s.accept).map((s) => s.id)].filter((x) => x.length);
  push({ groups: groupOf(groups) }, groups.length > 1
    ? `First split: accepting ${names(groups[0])} and non-accepting ${names(groups[1])}. States in different groups can never be merged.`
    : `Every state is ${groups[0].length && states.find((s) => s.id === groups[0][0]).accept ? 'accepting' : 'non-accepting'}, so they all start in one group.`);

  for (let changed = true; changed;) {
    changed = false;
    const prev = groupOf(groups);
    const next = [];
    for (const grp of groups) {
      const buckets = new Map();
      grp.forEach((id) => {
        const sig = g.sigma.map((a) => prev[delta[id][a]]).join(',');
        if (!buckets.has(sig)) buckets.set(sig, []);
        buckets.get(sig).push(id);
      });
      if (buckets.size === 1) { next.push(grp); continue; }
      changed = true;
      const parts = [...buckets.values()];
      const [x, y] = [parts[0][0], parts[1][0]];
      const a = g.sigma.find((sym) => prev[delta[x][sym]] !== prev[delta[y][sym]]);
      next.push(...parts);
      const shownGroups = [...next, ...groups.slice(groups.indexOf(grp) + 1)];
      const nm = (id) => states.find((s) => s.id === id).name;
      push({ groups: groupOf(shownGroups), active: [x, y] },
        `Split ${names(grp)}: on ${a}, ${nm(x)} goes to ${nm(delta[x][a])} but ${nm(y)} goes to ${nm(delta[y][a])}, which are in different groups.`);
    }
    groups = next;
  }
  const merged = groups.length < states.length;
  push({ groups: groupOf(groups) }, merged
    ? 'No group splits any further: the states in each group behave the same on every input, so each group becomes one state.'
    : 'No group splits any further, and every group has one state.');

  // the minimal DFA
  const gid = groupOf(groups);
  const rep = groups.map((grp) => grp[0]);
  const minStates = groups.map((grp, i) => {
    const members = grp.map((id) => states.find((s) => s.id === id));
    return {
      id: `m${i}`,
      name: members.length > 1 ? `{${members.map((s) => s.name).join(',')}}` : members[0].name,
      x: Math.round(members.reduce((n, s) => n + s.x, 0) / members.length),
      y: Math.round(members.reduce((n, s) => n + s.y, 0) / members.length),
      accept: !!members[0].accept,
    };
  });
  const minMoves = rep.flatMap((id, i) => g.sigma.map((a) => ({ from: `m${i}`, to: `m${gid[delta[id][a]]}`, label: a })));
  states = minStates;
  transitions = mergeEdges(minMoves, 'dfa');
  base.start = `m${gid[g.start]}`;
  push({}, merged
    ? `Minimal DFA: ${minStates.length} state${minStates.length === 1 ? '' : 's'} instead of ${g.states.length}.`
    : `Already minimal: no two states are equivalent (${minStates.length} state${minStates.length === 1 ? '' : 's'}).`);
  return steps;
}

// ─── The Simulate panel ──────────────────────────────────────────────────────

export function automatonTasks(kind) {
  if (kind === 'nfa') return [['run', 'Run an input'], ['subset', 'Convert to a DFA (subset construction)']];
  if (kind === 'dfa') return [['run', 'Run an input'], ['minimize', 'Minimise (merge equivalent states)']];
  return [['run', 'Run an input']];
}

export function defaultInput(data) {
  if (typeof data?.sample === 'string') return data.sample;
  const g = compile(data);
  const syms = g.sigma.slice(0, 2);
  return syms.length ? [...syms, ...syms.slice().reverse()].join('') : '';
}

export function runAutomatonTask(data, params = {}) {
  if (params.task === 'subset') return subsetSteps(data);
  if (params.task === 'minimize') return minimizeSteps(data);
  return runMachine(data, params.input ?? '', { acceptBy: params.acceptBy, bottom: params.bottom ?? data?.bottom ?? 'Z' });
}

// ─── Switching between machine types ─────────────────────────────────────────

/**
 * Keep the drawing when the diagram type changes between DFA, NFA, PDA and TM:
 * states and arrows stay, labels are rewritten for the new machine.
 * `lossy` when the stack or tape part of a label has to go.
 */
export function convertKind(data, to) {
  const from = data?.kind;
  if (!isTocKind(from) || !isTocKind(to)) return null;
  const base = graphOf(data);
  if (from === to) return { data: base, lossy: false };
  const finite = (k) => k === 'dfa' || k === 'nfa';
  const lossy = !finite(from) && from !== to;
  const transitions = (data.transitions || []).map((t) => {
    if (finite(from) && finite(to)) return t;
    const { rules, errors } = parseLabel(from, t.label);
    if (errors.length && !rules.length) return t;
    const syms = [...new Set(rules.map((r) => r.read))];
    let label;
    if (finite(to)) label = syms.filter((s) => s !== BLANK && (to === 'nfa' || s !== EPS)).join(', ');
    else if (to === 'pda') label = syms.filter((s) => s !== BLANK).map((s) => `${s}, ${EPS} → ${EPS}`).join('; ');
    else label = syms.filter((s) => s !== EPS).map((s) => `${s} → R`).join('; ');
    return { ...t, label: label || t.label };
  });
  const states = (data.states || []).map((s) => (to === 'tm' ? s : omit(s, ['reject'])));
  // The language stays the same between finite automata (and into a PDA that
  // ignores its stack), so the description and sample input still apply.
  const sameLanguage = finite(from) && (finite(to) || to === 'pda');
  const { sample, caption } = base;
  const rest = omit(base, ['sample', 'caption', 'bottom']);
  return {
    data: { ...rest, kind: to, states, transitions, ...(sameLanguage ? { caption, sample } : {}), ...(to === 'pda' ? { bottom: 'Z' } : {}) },
    lossy,
  };
}

/** The diagram type a set of steps should be filed under: their machine kind, if they all agree. */
export function typeForSnapshots(snapshots) {
  const k = snapshots?.[0]?.kind;
  return isTocKind(k) && snapshots.every((s) => s?.kind === k) ? k : null;
}

/** One line for Markdown / PDF export. */
export function describeAutomaton(data) {
  const g = compile(data);
  const acc = g.states.filter((s) => s.accept).map((s) => s.name);
  const moves = g.edges.map((e) => `${g.name(e.from)} –${formatLabel(g.kind, e.label, notationOf(data)) || '?'}→ ${g.name(e.to)}`).join(', ');
  return `states ${g.states.map((s) => s.name).join(', ') || '—'}; start ${g.start ? g.name(g.start) : '—'}; accepting ${acc.join(', ') || '—'}; moves ${moves || '—'}`;
}

// A new diagram starts empty; the samples are a click away ("Open the example").
export const EMPTY = Object.fromEntries(TOC_KINDS.map((k) => [k, { kind: k, states: [], transitions: [], start: null }]));

/** The keys of a sample to drop onto a diagram (everything but the machine type). */
export const exampleFor = (kind) => omit(SAMPLES[kind], ['kind']);

// ─── Sample machines ─────────────────────────────────────────────────────────

export const SAMPLES = {
  dfa: {
    kind: 'dfa',
    caption: 'Accepts strings over {a, b} that end in ab',
    sample: 'abab',
    start: 's0',
    states: [
      { id: 's0', name: 'q0', x: 110, y: 160 },
      { id: 's1', name: 'q1', x: 290, y: 160 },
      { id: 's2', name: 'q2', x: 470, y: 160, accept: true },
    ],
    transitions: [
      { id: 't0', from: 's0', to: 's0', label: 'b', angle: -90 },
      { id: 't1', from: 's0', to: 's1', label: 'a' },
      { id: 't2', from: 's1', to: 's1', label: 'a', angle: -90 },
      { id: 't3', from: 's1', to: 's2', label: 'b' },
      { id: 't4', from: 's2', to: 's1', label: 'a' },
      { id: 't5', from: 's2', to: 's0', label: 'b', bend: 95 },
    ],
  },
  nfa: {
    kind: 'nfa',
    caption: 'Accepts binary strings that end in 01 (q0 guesses where the ending starts)',
    sample: '1101',
    start: 's0',
    states: [
      { id: 's0', name: 'q0', x: 120, y: 150 },
      { id: 's1', name: 'q1', x: 300, y: 150 },
      { id: 's2', name: 'q2', x: 480, y: 150, accept: true },
    ],
    transitions: [
      { id: 't0', from: 's0', to: 's0', label: '0, 1', angle: -90 },
      { id: 't1', from: 's0', to: 's1', label: '0' },
      { id: 't2', from: 's1', to: 's2', label: '1' },
    ],
  },
  pda: {
    kind: 'pda',
    caption: 'Accepts 0ⁿ1ⁿ (n ≥ 1): push a 0 for each 0, pop one for each 1',
    sample: '000111',
    bottom: 'Z',
    start: 's0',
    states: [
      { id: 's0', name: 'q0', x: 110, y: 170 },
      { id: 's1', name: 'q1', x: 320, y: 170 },
      { id: 's2', name: 'q2', x: 520, y: 170, accept: true },
    ],
    transitions: [
      { id: 't0', from: 's0', to: 's0', label: '0, Z → 0Z; 0, 0 → 00', angle: -90 },
      { id: 't1', from: 's0', to: 's1', label: '1, 0 → ε' },
      { id: 't2', from: 's1', to: 's1', label: '1, 0 → ε', angle: -90 },
      { id: 't3', from: 's1', to: 's2', label: 'ε, Z → Z' },
    ],
  },
  tm: {
    kind: 'tm',
    caption: 'Accepts 0ⁿ1ⁿ: mark a 0 as X, the matching 1 as Y, go back and repeat',
    sample: '0011',
    start: 's0',
    states: [
      { id: 's0', name: 'q0', x: 110, y: 120 },
      { id: 's1', name: 'q1', x: 340, y: 120 },
      { id: 's2', name: 'q2', x: 225, y: 250 },
      { id: 's3', name: 'q3', x: 110, y: 390 },
      { id: 's4', name: 'q4', x: 340, y: 390, accept: true },
    ],
    transitions: [
      { id: 't0', from: 's0', to: 's1', label: '0 → X, R' },
      { id: 't1', from: 's1', to: 's1', label: '0 → R; Y → R', angle: -90 },
      { id: 't2', from: 's1', to: 's2', label: '1 → Y, L' },
      { id: 't3', from: 's2', to: 's2', label: '0 → L; Y → L', angle: 90 },
      { id: 't4', from: 's2', to: 's0', label: 'X → R' },
      { id: 't5', from: 's0', to: 's3', label: 'Y → R' },
      { id: 't6', from: 's3', to: 's3', label: 'Y → R', angle: 90 },
      { id: 't7', from: 's3', to: 's4', label: '␣ → R' },
    ],
  },
};
