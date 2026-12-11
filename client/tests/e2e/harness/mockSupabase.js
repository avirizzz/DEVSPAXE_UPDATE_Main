// In-memory stand-in for the Supabase client, for headless UI tests only.
// Supports the query-builder calls the app makes. window.__noStudy = true
// simulates a database that hasn't had section 13 run.
const day = (n) => new Date(Date.now() - n * 86400000).toISOString();
const link = (id, title) => ({ type: 'internalLink', attrs: { noteId: id, title } });
const p = (...content) => ({ type: 'paragraph', content });
const t = (text) => ({ type: 'text', text });
const h = (level, text) => ({ type: 'heading', attrs: { level }, content: [t(text)] });

const longDoc = { type: 'doc', content: [
  h(1, 'Graphs'), p(t('A graph is a set of vertices joined by edges. See '), link('n2', 'Dijkstra')),
  ...Array.from({ length: 8 }, (_, i) => p(t(`Paragraph ${i} about adjacency lists and matrices, traversal order and complexity.`))),
  h(2, 'Breadth-first search'), ...Array.from({ length: 8 }, (_, i) => p(t(`BFS detail ${i}: queue, visited set, levels.`))),
  h(2, 'Depth-first search'), ...Array.from({ length: 8 }, (_, i) => p(t(`DFS detail ${i}: stack, recursion, back edges.`))),
  h(3, 'Cycle detection'), ...Array.from({ length: 8 }, (_, i) => p(t(`Cycle detail ${i}.`))),
] };

export const db = {
  subjects: [{ id: 's1', title: 'Computer Science', user_id: 'u1', created_at: day(40) }],
  notebooks: [
    { id: 'b1', title: 'Algorithms', subject_id: 's1', user_id: 'u1', created_at: day(40), deleted_at: null },
    { id: 'b2', title: 'Maths', subject_id: null, user_id: 'u1', created_at: day(30), deleted_at: null },
  ],
  notes: [
    { id: 'n1', title: 'Graphs', notebook_id: 'b1', user_id: 'u1', created_at: day(20), updated_at: day(0), doc: longDoc, is_public: false, deleted_at: null, pinned: true, review_at: day(1), review_step: 1 },
    { id: 'n2', title: 'Dijkstra', notebook_id: 'b1', user_id: 'u1', created_at: day(18), updated_at: day(1), doc: { type: 'doc', content: [p(t('Shortest paths with a priority queue. Uses '), link('n3', 'Heaps'))] }, is_public: false, deleted_at: null, pinned: false, review_at: day(-3), review_step: 0 },
    { id: 'n3', title: 'Heaps', notebook_id: 'b1', user_id: 'u1', created_at: day(15), updated_at: day(3), doc: { type: 'doc', content: [p(t('A complete binary tree. Back to '), link('n1', 'Graphs'))] }, is_public: false, deleted_at: null, pinned: false, review_at: null, review_step: 0 },
    { id: 'n4', title: 'Linear algebra', notebook_id: 'b2', user_id: 'u1', created_at: day(10), updated_at: day(5), doc: { type: 'doc', content: [p(t('Vectors and matrices.'))] }, is_public: false, deleted_at: null, pinned: false, review_at: null, review_step: 0 },
    { id: 'n5', title: 'Probability', notebook_id: 'b2', user_id: 'u1', created_at: day(8), updated_at: day(8), doc: { type: 'doc', content: [p(t('Bayes rule. See '), link('n4', 'Linear algebra'), t(' and '), link('gone', 'Old note'))] }, is_public: false, deleted_at: null, pinned: false, review_at: null, review_step: 0 },
  ],
  blocks: [],
  study_activity: [0, 1, 2, 4, 5, 9, 12].map((d) => ({ user_id: 'u1', day: new Date(Date.now() - d * 86400000).toISOString().slice(0, 10), edits: 3 + d })),
  note_collaborators: [],
  profiles: [],
};
// ?big=N: a large library — N notes in 8 subjects, mostly linked within their subject
const big = Number(new URLSearchParams(location.search).get('big') || 0);
if (big) {
  const names = ['Algorithms', 'Operating Systems', 'Databases', 'Networks', 'Maths', 'Physics', 'Machine Learning', 'Compilers'];
  db.subjects = names.map((title, i) => ({ id: `s${i}`, title, user_id: 'u1', created_at: day(100 - i) }));
  db.notebooks = Array.from({ length: 30 }, (_, i) => ({ id: `b${i}`, title: `Notebook ${i}`, subject_id: i < 28 ? `s${i % 8}` : null, user_id: 'u1', created_at: day(90), deleted_at: null }));
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const notes = Array.from({ length: big }, (_, i) => ({ id: `g${i}`, title: `Topic ${i}`, notebook_id: `b${Math.floor(rnd() * 30)}`, user_id: 'u1', created_at: day(90 - (i * 90) / big), updated_at: day(90 - (i * 90) / big), is_public: false, deleted_at: null, pinned: false, review_at: null, review_step: 0 }));
  const subj = new Map(db.notebooks.map((b) => [b.id, b.subject_id]));
  const pools = {}; notes.forEach((n) => { (pools[subj.get(n.notebook_id) || 'x'] ||= []).push(n); });
  notes.forEach((n) => {
    const pool = rnd() < 0.85 ? pools[subj.get(n.notebook_id) || 'x'] : notes;
    const k = rnd() < 0.15 ? 0 : 1 + Math.floor(rnd() * 3);
    n.doc = { type: 'doc', content: Array.from({ length: k }, () => { const t = pool[Math.floor(rnd() * pool.length)]; return p(link(t.id, t.title)); }) };
  });
  db.notes = notes;
  db.study_activity = [];
}
db.receipts = [];
if (new URLSearchParams(location.search).has('slips')) {
  const mk = (daysAgo, n, items, note) => { const d = new Date(Date.now() - daysAgo * 86400000); return { id: `r${n}`, user_id: 'u1', day: d.toISOString().slice(0, 10), number: n, items, note, stats: { notesTouched: items.length + 1, streak: 1 + (n % 4) }, printed_at: d.toISOString() }; };
  db.receipts = [
    mk(40, 1, [{ label: 'Big-O notation', minutes: 40 }, { label: 'Arrays', minutes: 25 }], 'Amortised cost finally clicked'),
    mk(37, 2, [{ label: 'Linked lists', minutes: 55 }], ''),
    mk(33, 3, [{ label: 'Stacks & queues', minutes: 30 }, { label: 'Leetcode 20', minutes: 20 }, { label: 'Review', minutes: 15 }], 'Monotonic stack is neat'),
    mk(9, 4, [{ label: 'Heaps', minutes: 45 }, { label: 'Priority queues', minutes: 30 }], ''),
    mk(6, 5, [{ label: 'Dijkstra', minutes: 60 }], 'Relaxation = keep the best so far'),
    mk(3, 6, [{ label: 'Graphs: BFS', minutes: 35 }, { label: 'Graphs: DFS', minutes: 35 }], ''),
  ];
}
if (new URLSearchParams(location.search).has('noreceipts')) delete db.receipts;
window.__db = db;

const STUDY_COLS = ['deleted_at', 'pinned', 'review_at', 'review_step'];
let idSeq = 100;

class Query {
  constructor(table) { this.table = table; this.filters = []; this.op = 'select'; this.cols = '*'; this.single_ = false; this.order_ = null; this.limit_ = null; }
  select(cols = '*') { if (this.op === 'select') this.cols = cols; else this.returning = cols; return this; }
  insert(row) { this.op = 'insert'; this.payload = row; return this; }
  update(patch) { this.op = 'update'; this.payload = patch; return this; }
  delete() { this.op = 'delete'; return this; }
  upsert(row) { this.op = 'insert'; this.payload = row; return this; }
  eq(c, v) { this.filters.push((r) => r[c] === v); return this; }
  neq(c, v) { this.filters.push((r) => r[c] !== v); return this; }
  is(c, v) { this.filters.push((r) => (r[c] ?? null) === v); return this; }
  not(c, op, v) { this.filters.push((r) => !((r[c] ?? null) === v)); return this; }
  lt(c, v) { this.filters.push((r) => r[c] != null && r[c] < v); return this; }
  lte(c, v) { this.filters.push((r) => r[c] != null && r[c] <= v); return this; }
  gt(c, v) { this.filters.push((r) => r[c] != null && r[c] > v); return this; }
  gte(c, v) { this.filters.push((r) => r[c] != null && r[c] >= v); return this; }
  in(c, vs) { this.filters.push((r) => vs.includes(r[c])); return this; }
  ilike(c, pat) { const re = new RegExp(pat.replace(/%/g, '.*'), 'i'); this.filters.push((r) => re.test(String(r[c] ?? ''))); return this; }
  order(c, { ascending = true } = {}) { this.order_ = [c, ascending]; return this; }
  limit(n) { this.limit_ = n; return this; }
  single() { this.single_ = true; return this; }
  maybeSingle() { this.single_ = true; return this; }
  then(res, rej) { return Promise.resolve().then(() => this.run()).then(res, rej); }
  run() {
    const noStudy = window.__noStudy;
    if (noStudy && this.table === 'study_activity') return { data: null, error: { code: '42P01', message: 'missing table' } };
    const rows = db[this.table];
    if (!rows) return { data: null, error: { code: '42P01', message: `no table ${this.table}` } };
    if (noStudy && (STUDY_COLS.some((c) => String(this.cols).includes(c)) || (this.payload && STUDY_COLS.some((c) => c in this.payload)))) return { data: null, error: { code: '42703', message: 'column does not exist' } };
    const match = (r) => this.filters.every((f) => f(r));
    let out;
    if (this.op === 'insert') {
      const row = { id: `x${idSeq++}`, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), deleted_at: null, pinned: false, review_at: null, review_step: 0, doc: {}, ...this.payload };
      rows.push(row); out = [row];
    } else if (this.op === 'update') {
      out = rows.filter(match); out.forEach((r) => Object.assign(r, this.payload));
    } else if (this.op === 'delete') {
      out = rows.filter(match);
      db[this.table] = rows.filter((r) => !match(r));
      if (this.table === 'notebooks') db.notes = db.notes.filter((n) => !out.some((b) => b.id === n.notebook_id));
    } else {
      out = rows.filter(match);
    }
    out = out.map((r) => this.shape(r));
    if (this.order_) { const [c, asc] = this.order_; out.sort((a, b) => (a[c] > b[c] ? 1 : a[c] < b[c] ? -1 : 0) * (asc ? 1 : -1)); }
    if (this.limit_ != null) out = out.slice(0, this.limit_);
    if (this.single_) return out.length ? { data: out[0], error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } };
    return { data: out, error: null };
  }
  shape(r) {
    const row = { ...r };
    const cols = String(this.op === 'select' ? this.cols : this.returning || '*');
    if (cols.includes('notebooks(')) row.notebooks = db.notebooks.find((b) => b.id === r.notebook_id) || null;
    if (cols.includes('notes(')) { const n = db.notes.find((x) => x.id === r.note_id); row.notes = n ? { ...n, notebooks: db.notebooks.find((b) => b.id === n.notebook_id) } : null; }
    for (const m of cols.matchAll(/(\w+):content->>(\w+)/g)) row[m[1]] = r.content?.[m[2]] ?? null;
    return row;
  }
}

const channel = { on() { return channel; }, subscribe() { return channel; } };
export const supabase = {
  from: (t) => new Query(t),
  rpc: async (name, args) => {
    if (name === 'bump_study_activity') {
      if (window.__noStudy) return { error: { code: '42883' } };
      const r = db.study_activity.find((x) => x.day === args.p_day);
      if (r) r.edits += 1; else db.study_activity.push({ user_id: 'u1', day: args.p_day, edits: 1 });
      window.__bumps = (window.__bumps || 0) + 1;
    }
    return { data: null, error: null };
  },
  auth: {
    getUser: async () => ({ data: { user: { id: 'u1', email: 'student@example.com' } } }),
    getSession: async () => ({ data: { session: { access_token: 'test-token', user: { id: 'u1', email: 'student@example.com' } } } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    signOut: async () => ({}),
  },
  channel: () => channel,
  removeChannel: () => {},
  storage: { from: () => ({ remove: async () => ({}), createSignedUrl: async () => ({ data: { signedUrl: '' } }), upload: async () => ({}) }) },
};
