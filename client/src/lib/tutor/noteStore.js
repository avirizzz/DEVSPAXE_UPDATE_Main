/**
 * What the tutor writes into a note, in the note's own (persisted) format.
 *
 *  - A `tutorCallout` block: the tutor's reply, saved as Tiptap JSON so it
 *    round-trips through the normal autosave. Code is only kept when the
 *    reply is the full solution (level 6); below that it's replaced, so a
 *    hint can't leak the answer into the note.
 *  - The ledger: a doc-level attr `tutor` recording, per problem, the highest
 *    hint level reached and whether the full answer was needed.
 *
 * Pure — no DOM, no editor — so it runs in Node tests. Everything read from a
 * doc is treated as untrusted (old notes, other clients, hand-edited JSON).
 */

export const CALLOUT_MODES = ['tutor', 'examiner', 'reviewer'];
export const CALLOUT_SOURCES = ['local', 'ai'];
export const MAX_LEVEL = 6;
export const LEDGER_VERSION = 1;
export const LEDGER_CAP = 50;

const MODE_LABELS = { tutor: 'Tutor', examiner: 'Examiner', reviewer: 'Reviewer' };
// Keys that would touch Object.prototype if assigned on a plain object.
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const EPOCH = new Date(0).toISOString();

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

export function clampLevel(v) {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return 0;
  return Math.min(MAX_LEVEL, Math.max(0, Math.trunc(n)));
}

const normMode = (v) => (CALLOUT_MODES.includes(v) ? v : 'tutor');
const normStr = (v) => (typeof v === 'string' && v !== '' ? v : null);

function toIso(now) {
  const d = now instanceof Date ? now : new Date(now ?? Date.now());
  return Number.isNaN(d.getTime()) ? new Date().toISOString() : d.toISOString();
}

const validIso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null);

/** Coerce anything into a valid tutorCallout attrs object. */
export function normalizeCalloutAttrs(a = {}) {
  const src = isObj(a) ? a : {};
  return {
    mode: normMode(src.mode),
    level: clampLevel(src.level),
    problemId: normStr(src.problemId),
    source: CALLOUT_SOURCES.includes(src.source) ? src.source : 'local',
    fullAnswer: src.fullAnswer === true || src.fullAnswer === 'true',
    model: normStr(src.model),
    createdAt: validIso(src.createdAt) || EPOCH,
  };
}

/** The non-editable label shown above a callout (and used by the exports). */
export function calloutLabel(attrs) {
  const a = normalizeCalloutAttrs(attrs);
  if (a.fullAnswer) return 'Spaxe AI · Solution (needed the full answer)';
  const parts = ['Spaxe AI'];
  if (a.mode !== 'tutor') parts.push(MODE_LABELS[a.mode]);
  parts.push(`Hint L${a.level}`);
  return parts.join(' · ');
}

// --- callout JSON ----------------------------------------------------------

function paragraphJSON(text) {
  const lines = text.split('\n');
  const content = [];
  lines.forEach((line, i) => {
    if (i > 0) content.push({ type: 'hardBreak' });
    if (line !== '') content.push({ type: 'text', text: line });
  });
  // Drop leading/trailing breaks so a paragraph never starts or ends on one.
  while (content[0]?.type === 'hardBreak') content.shift();
  while (content[content.length - 1]?.type === 'hardBreak') content.pop();
  return content.length ? { type: 'paragraph', content } : null;
}

function proseToBlocks(text) {
  return text
    .split(/\n[ \t]*\n/)
    .map((p) => p.replace(/^\n+|\n+$/g, ''))
    .filter((p) => p.trim() !== '')
    .map(paragraphJSON)
    .filter(Boolean);
}

/** Split text into prose and ``` fenced code segments. An unclosed fence runs to the end. */
function segments(text) {
  const out = [];
  let prose = [];
  let code = null; // { lang, lines, fence }
  for (const line of text.split('\n')) {
    if (code) {
      const close = /^\s*(`{3,})\s*$/.exec(line);
      if (close && close[1].length >= code.fence.length) {
        out.push({ kind: 'code', lang: code.lang, text: code.lines.join('\n') });
        code = null;
      } else {
        code.lines.push(line);
      }
      continue;
    }
    const open = /^\s*(`{3,})\s*([^\s`]*)[^`]*$/.exec(line);
    if (open) {
      if (prose.length) out.push({ kind: 'prose', text: prose.join('\n') });
      prose = [];
      code = { fence: open[1], lang: open[2] || null, lines: [] };
    } else {
      prose.push(line);
    }
  }
  if (code) out.push({ kind: 'code', lang: code.lang, text: code.lines.join('\n') });
  if (prose.length) out.push({ kind: 'prose', text: prose.join('\n') });
  return out;
}

/**
 * Tiptap JSON for one tutorCallout. Blank lines split paragraphs, single
 * newlines become hard breaks, ``` fences become code blocks only at level 6.
 */
export function buildCalloutJSON({ text, mode, level, problemId, source, fullAnswer, model, now } = {}) {
  const attrs = normalizeCalloutAttrs({ mode, level, problemId, source, fullAnswer, model, createdAt: toIso(now) });
  const raw = String(text ?? '').replace(/\r\n?/g, '\n');
  const content = [];
  for (const seg of segments(raw)) {
    if (seg.kind === 'prose') {
      content.push(...proseToBlocks(seg.text));
    } else if (attrs.level === MAX_LEVEL) {
      const block = { type: 'codeBlock', attrs: { language: seg.lang } };
      if (seg.text !== '') block.content = [{ type: 'text', text: seg.text }];
      content.push(block);
    } else {
      content.push({ type: 'paragraph', content: [{ type: 'text', text: '[code removed]' }] });
    }
  }
  if (!content.length) content.push({ type: 'paragraph' });
  return { type: 'tutorCallout', attrs, content };
}

// --- ledger ----------------------------------------------------------------

export const emptyLedger = () => ({ v: LEDGER_VERSION, problems: {} });

function normEntry(e) {
  if (!isObj(e)) return null;
  return {
    maxLevel: clampLevel(e.maxLevel),
    mode: normMode(e.mode),
    fullAnswer: e.fullAnswer === true,
    updatedAt: validIso(e.updatedAt) || EPOCH,
  };
}

// Keep the newest `LEDGER_CAP` entries; `keep` is never dropped.
function capProblems(problems, keep) {
  const ids = Object.keys(problems);
  if (ids.length <= LEDGER_CAP) return problems;
  const order = ids
    .filter((id) => id !== keep)
    .sort((a, b) => Date.parse(problems[a].updatedAt) - Date.parse(problems[b].updatedAt));
  const drop = new Set(order.slice(0, ids.length - LEDGER_CAP));
  const out = {};
  for (const id of ids) if (!drop.has(id)) out[id] = problems[id];
  return out;
}

/** Coerce any value into a valid ledger (unknown versions read as empty). */
export function normalizeLedger(value) {
  if (!isObj(value) || (value.v !== undefined && value.v !== LEDGER_VERSION) || !isObj(value.problems)) return emptyLedger();
  const problems = {};
  for (const id of Object.keys(value.problems)) {
    if (id === '' || UNSAFE_KEYS.has(id)) continue;
    const e = normEntry(value.problems[id]);
    if (e) problems[id] = e;
  }
  return { v: LEDGER_VERSION, problems: capProblems(problems, null) };
}

/** The ledger stored on a note's doc JSON (or an empty one). */
export function readLedger(docJSON) {
  return normalizeLedger(isObj(docJSON) && isObj(docJSON.attrs) ? docJSON.attrs.tutor : null);
}

/**
 * A new ledger with `problemId` updated: maxLevel only rises, fullAnswer
 * sticks once true, mode follows the latest call. Doesn't mutate `ledger`.
 * `patch` = { level | maxLevel, mode, fullAnswer }.
 */
export function mergeLedger(ledger, problemId, patch = {}, now = new Date()) {
  const base = normalizeLedger(ledger);
  if (typeof problemId !== 'string' || problemId === '' || UNSAFE_KEYS.has(problemId)) return base;
  const p = isObj(patch) ? patch : {};
  const prev = base.problems[problemId];
  const level = clampLevel(p.level ?? p.maxLevel);
  const entry = {
    maxLevel: Math.max(prev?.maxLevel ?? 0, level),
    mode: CALLOUT_MODES.includes(p.mode) ? p.mode : prev?.mode ?? 'tutor',
    fullAnswer: prev?.fullAnswer === true || p.fullAnswer === true,
    updatedAt: toIso(now),
  };
  return { v: LEDGER_VERSION, problems: capProblems({ ...base.problems, [problemId]: entry }, problemId) };
}
