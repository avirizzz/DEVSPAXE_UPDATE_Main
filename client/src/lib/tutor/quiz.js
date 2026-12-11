// Quiz builder: turns a Tiptap/ProseMirror JSON doc into cloze and term
// questions drawn from the student's own note. Pure: no DOM, no React.
//
// Every question carries `source.quote`, an exact substring of one textblock's
// plain text, so the UI can find it again with textContent.indexOf.

// Mirrors EMBED_NODE_TYPES in components/editor/legacyDoc.js (that module pulls
// in Tiptap, which this one must not). Anything named *Embed is skipped too.
const EMBED_TYPES = new Set([
  'codeEmbed', 'pseudocodeEmbed', 'imageEmbed', 'diagramEmbed', 'webprojectEmbed',
  'datasetEmbed', 'pipelineEmbed', 'dockerEmbed', 'kubeEmbed', 'terminalEmbed',
]);
const SKIP_TYPES = new Set(['codeBlock', 'mathBlock']);
const TEXTBLOCKS = new Set(['paragraph', 'heading']);

const BLANK = '_____';
const MIN_BOLD = 2;
const MAX_BOLD = 60;
const MAX_TERM_WORDS = 5;
const MAX_DEF_CHARS = 140;
const NOT_TERMS = new Set(['this', 'that', 'it', 'there', 'here', 'which', 'who', 'what', 'he', 'she', 'they', 'these', 'those', 'which']);

const isSkipped = (type) => SKIP_TYPES.has(type) || EMBED_TYPES.has(type) || /Embed$/.test(type || '');

// A textblock's inline content is split into runs of contiguous text. Inline
// atoms (math, internal links) and hard breaks end a run, because we cannot
// know what they contribute to textContent; a quote never spans one.
function segmentsOf(block) {
  const segs = [];
  let cur = null;
  const flush = () => { if (cur && cur.text) segs.push(cur); cur = null; };
  for (const node of block.content || []) {
    if (node.type !== 'text') { flush(); continue; }
    if (!cur) cur = { text: '', bold: [] };
    const start = cur.text.length;
    cur.text += node.text || '';
    if ((node.marks || []).some((m) => m.type === 'bold' || m.type === 'strong') && node.text) {
      const last = cur.bold[cur.bold.length - 1];
      if (last && last.end === start) last.end = cur.text.length;
      else cur.bold.push({ start, end: cur.text.length });
    }
  }
  flush();
  return segs;
}

// Collects { segs, heading, first } for every eligible textblock, in doc order.
function collectBlocks(node, out) {
  if (!node || typeof node !== 'object' || isSkipped(node.type)) return;
  if (TEXTBLOCKS.has(node.type)) {
    out.push({ segs: segmentsOf(node), heading: node.type === 'heading' });
    return;
  }
  for (const child of node.content || []) collectBlocks(child, out);
}

// Sentence ranges within text: split on . ! ? followed by whitespace.
function sentenceRanges(text) {
  const ranges = [];
  const re = /[.!?]+(?=\s)/g;
  let from = 0;
  let m;
  while ((m = re.exec(text))) {
    ranges.push([from, m.index + m[0].length]);
    from = m.index + m[0].length;
  }
  ranges.push([from, text.length]);
  return ranges
    .map(([s, e]) => {
      const raw = text.slice(s, e);
      const lead = raw.length - raw.trimStart().length;
      const trimmed = raw.trim();
      return { start: s + lead, end: s + lead + trimmed.length, text: trimmed };
    })
    .filter((r) => r.text);
}

const wordCount = (s) => s.trim().split(/\s+/).filter(Boolean).length;

function clozeFrom(seg) {
  const out = [];
  const sentences = sentenceRanges(seg.text);
  for (const run of seg.bold) {
    const rawTerm = seg.text.slice(run.start, run.end);
    const term = rawTerm.trim();
    if (term.length < MIN_BOLD || term.length > MAX_BOLD) continue;
    const s = run.start + (rawTerm.length - rawTerm.trimStart().length);
    const e = s + term.length;
    const sent = sentences.find((x) => s >= x.start && e <= x.end);
    if (!sent || sent.text === term) continue;
    const prompt = sent.text.slice(0, s - sent.start) + BLANK + sent.text.slice(e - sent.start);
    out.push({ type: 'cloze', prompt, answer: term, source: { quote: sent.text } });
  }
  return out;
}

function truncateDef(def) {
  let d = def.trim().replace(/[.!?]+$/, '');
  if (d.length <= MAX_DEF_CHARS) return d;
  d = d.slice(0, MAX_DEF_CHARS);
  const sp = d.lastIndexOf(' ');
  if (sp > MAX_DEF_CHARS * 0.6) d = d.slice(0, sp);
  return `${d.replace(/[\s,;:]+$/, '')}…`;
}

function termFrom(seg) {
  const first = sentenceRanges(seg.text)[0];
  if (!first) return null;
  const sentence = first.text;
  let term;
  let def;
  // "Term: def", "Term — def", "Term – def", "Term -> def", "Term → def", "Term = def",
  // and a spaced hyphen "Term - def" (unspaced hyphens are part of words).
  const sep = sentence.match(/^(.+?)\s*(?::|—|–|->|→|=)\s+(.+)$/) || sentence.match(/^(.+?)\s+-\s+(.+)$/);
  if (sep) {
    [, term, def] = sep;
  } else {
    const is = sentence.match(/^(.+?)\s+is\s+((?:a|an|the)\s+.+)$/i);
    if (is) [, term, def] = is;
  }
  if (!term || !def) return null;
  term = term.trim();
  const words = wordCount(term);
  if (words < 1 || words > MAX_TERM_WORDS || NOT_TERMS.has(term.toLowerCase())) return null;
  if (wordCount(def) < 2 || def.trim().length < 12) return null;
  return {
    type: 'term',
    prompt: `Which term: ${truncateDef(def)}?`,
    answer: term.replace(/[.,;:]+$/, ''),
    source: { quote: sentence },
  };
}

const MIN_BEFORE_HEADINGS = 4;
const MAX_TITLE_WORDS = 6;

const blockText = (b) => b.segs.map((s) => s.text).join(' ').trim();

// The whole textblock is one bold run: "**Stack**" or "**Stack:**".
function loneBoldTerm(b) {
  if (b.segs.length !== 1) return null;
  const seg = b.segs[0];
  const text = seg.text.trim();
  if (!text || seg.bold.length !== 1) return null;
  const run = seg.text.slice(seg.bold[0].start, seg.bold[0].end).trim().replace(/[:\s]+$/, '');
  if (!run || text.replace(/[:\s]+$/, '') !== run) return null;
  if (wordCount(run) > MAX_TERM_WORDS || run.length < MIN_BOLD) return null;
  return run;
}

// A title (heading or lone bold term) explained by the first sentence of the
// next textblock. If that sentence names the title, blank it out (cloze);
// otherwise ask which term or topic the sentence describes.
function titledFrom(title, next, kind) {
  const t = title.trim().replace(/[:.\s]+$/, '');
  if (!t || wordCount(t) > (kind === 'heading' ? MAX_TITLE_WORDS : MAX_TERM_WORDS) || NOT_TERMS.has(t.toLowerCase())) return null;
  const seg = next.segs[0];
  const first = seg ? sentenceRanges(seg.text)[0] : null;
  if (!first || wordCount(first.text) < 4) return null;
  const sentence = first.text;
  const at = sentence.toLowerCase().indexOf(t.toLowerCase());
  if (at >= 0) {
    const prompt = sentence.slice(0, at) + BLANK + sentence.slice(at + t.length);
    if (prompt.replace(BLANK, '').trim().length < 12) return null;
    return { type: 'cloze', prompt, answer: sentence.slice(at, at + t.length), source: { quote: sentence } };
  }
  return {
    type: 'term',
    prompt: `${kind === 'heading' ? 'Which topic' : 'Which term'}: ${truncateDef(sentence)}?`,
    answer: t,
    source: { quote: sentence },
  };
}

export function normalizeAnswer(s) {
  let t = String(s ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  t = t.replace(/^(?:a|an|the)\s+/, '');
  return t;
}

const slug = (s) => normalizeAnswer(s).replace(/\s+/g, '-').slice(0, 24);

export function buildQuiz(docJson, { max = 8, rng = Math.random } = {}) {
  if (!docJson || !Array.isArray(docJson.content)) return [];
  const blocks = [];
  collectBlocks(docJson, blocks);

  const candidates = [];
  const fallback = []; // heading-based questions, used only when the note has few others
  blocks.forEach((b, i) => {
    const next = blocks[i + 1];
    if (b.heading) {
      const hq = next && !next.heading ? titledFrom(blockText(b), next, 'heading') : null;
      if (hq) fallback.push(hq);
      return;
    }
    // A line that is only a bold term (optionally ending in ":"), explained by the next line.
    const lone = loneBoldTerm(b);
    if (lone) {
      const lq = next && !next.heading ? titledFrom(lone, next, 'bold') : null;
      if (lq) candidates.push(lq);
      return;
    }
    // Definitions only count at the very start of the textblock.
    const tq = b.segs[0] ? termFrom(b.segs[0]) : null;
    if (tq) candidates.push(tq);
    for (const seg of b.segs) candidates.push(...clozeFrom(seg));
  });
  if (candidates.length < MIN_BEFORE_HEADINGS) candidates.push(...fallback);

  const seen = new Set();
  const unique = [];
  candidates.forEach((c, i) => {
    const key = normalizeAnswer(c.answer);
    if (!key || seen.has(key)) return;
    seen.add(key);
    unique.push({ id: `q${i}-${slug(c.answer)}`, ...c });
  });

  for (let i = unique.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [unique[i], unique[j]] = [unique[j], unique[i]];
  }
  return unique.slice(0, Math.max(0, max));
}

function levenshtein(a, b) {
  if (a === b) return 0;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

export const typoTolerance = (len) => (len <= 5 ? 1 : len <= 12 ? 2 : 3);

export function checkAnswer(q, given) {
  const expected = q.answer;
  const g = normalizeAnswer(given);
  if (!g) return { correct: false, close: false, expected };
  const targets = [q.answer, ...(q.accept || [])].map(normalizeAnswer).filter(Boolean);
  if (targets.includes(g)) return { correct: true, close: false, expected };
  const close = targets.some((t) => levenshtein(g, t) <= typoTolerance(t.length));
  return { correct: false, close, expected };
}
