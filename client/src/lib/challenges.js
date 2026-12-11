/**
 * Daily Challenges: one DSA problem and one system-design MCQ a day, kept in a
 * "Daily Challenges" subject. Pure picking/doc-building logic plus a little
 * orchestration against an injected api, so it can be tested without Supabase.
 *
 * A log row: { day, kind: 'dsa'|'sys', challenge_id, status: 'served'|'started'|'done',
 *   note_id, answer, correct }
 */

import { dsaStarter, dsaStarters, dsaHarness, dsaHarnesses, dsaSignature, dsaParams, inferType, pyIdent, legacyPythonStarter, STARTER_LANGUAGES, STARTER_VERSION } from './challengeStarters';

export const SUBJECT_TITLE = 'Daily Challenges';
export const SYS_NOTEBOOK = 'System Design';

let dsaPromise = null;
let sysPromise = null;
/** The challenge banks, loaded on demand so they stay out of the main bundle. */
export function loadDsa() {
  if (!dsaPromise) dsaPromise = import('../data/challenges/dsa.json').then((m) => m.default, (e) => { dsaPromise = null; throw e; });
  return dsaPromise;
}
export function loadSysDesign() {
  if (!sysPromise) sysPromise = import('../data/challenges/sysdesign.json').then((m) => m.default, (e) => { sysPromise = null; throw e; });
  return sysPromise;
}

// ── picking ──

/** Today's challenge of one kind, or null once the whole bank is done. */
export function pickToday(log, today, items, kind) {
  const rows = (log || []).filter((r) => r.kind === kind);
  const byId = (id) => items.find((i) => i.id === id) || null;
  const mine = rows.find((r) => r.day === today);
  if (mine) return byId(mine.challenge_id);
  const earlier = rows.filter((r) => r.day < today).sort((a, b) => (a.day < b.day ? 1 : -1))[0];
  if (earlier && earlier.status === 'served') {
    const carried = byId(earlier.challenge_id);
    if (carried) return carried;
  }
  const used = new Set(rows.filter((r) => r.status === 'started' || r.status === 'done').map((r) => r.challenge_id));
  const next = [...items].sort((a, b) => a.order - b.order).find((i) => !used.has(i.id));
  return next || null;
}

// ── DSA starter code (see challengeStarters.js) ──

export { dsaStarter, dsaStarters, dsaHarness, dsaHarnesses, dsaSignature, dsaParams, inferType, pyIdent, STARTER_LANGUAGES, STARTER_VERSION };

/** The file name a challenge block gets in each language (Java's class must be Main). */
export const SOLUTION_TITLES = { python: 'solution.py', javascript: 'solution.js', cpp: 'solution.cpp', java: 'Main.java' };

export function dsaTestCases(item) {
  return (item.tests || []).map((t, i) => ({ id: `t${i + 1}`, stdin: JSON.stringify(t.in), expected: JSON.stringify(t.out) }));
}

// ── note docs ──

const text = (t, marks) => ({ type: 'text', text: t, ...(marks && { marks }) });
const para = (...content) => ({ type: 'paragraph', content: content.filter(Boolean) });
const heading = (t, level = 2) => ({ type: 'heading', attrs: { level }, content: [text(t)] });
const bullets = (items) => ({ type: 'bulletList', content: items.map((c) => ({ type: 'listItem', content: [para(...c)] })) });
const show = (v) => (typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v));

/** Plain text with `backticked` words turned into code marks. */
function inline(str) {
  const out = [];
  String(str).split(/(`[^`]+`)/g).forEach((part) => {
    if (!part) return;
    if (part.length > 2 && part.startsWith('`') && part.endsWith('`')) out.push(text(part.slice(1, -1), [{ type: 'code' }]));
    else out.push(text(part));
  });
  return out;
}
const code = (t) => text(t, [{ type: 'code' }]);

function hasTree(v) {
  if (Array.isArray(v)) return v.some(hasTree);
  if (v && typeof v === 'object') return ('val' in v && ('left' in v || 'right' in v)) || Object.values(v).some(hasTree);
  return false;
}

const inputText = (inp) => (inp && typeof inp === 'object' && !Array.isArray(inp)
  ? Object.entries(inp).map(([k, v]) => `${k} = ${show(v)}`).join(', ')
  : show(inp));

export function dsaDoc(item, blockId) {
  const content = [para(text(`${item.pattern} · ${item.difficulty} · Daily challenge`, [{ type: 'bold' }]))];
  String(item.description || '').split(/\n{1,}/).filter(Boolean).forEach((p) => content.push(para(...inline(p))));
  if (item.examples?.length) {
    content.push(heading('Examples'));
    item.examples.forEach((ex, i) => {
      content.push(para(text(`Example ${i + 1}`, [{ type: 'bold' }])));
      content.push(para(text('Input: '), code(inputText(ex.in))));
      content.push(para(text('Output: '), code(show(ex.out))));
    });
  }
  if (item.constraints?.length) {
    content.push(heading('Constraints'));
    content.push(bullets(item.constraints.map((c) => inline(c))));
  }
  const typed = dsaSignature(item).params.some((p) => p.type.startsWith('tree'));
  const tree = typed || (item.examples || []).some((e) => hasTree(e.in)) || (item.tests || []).some((t) => hasTree(t.in));
  if (typed) content.push(para(text('Trees are shown as nested '), code('{val, left, right}'), text(' objects; '), code('solve()'), text(' receives them as '), code('TreeNode'), text(' objects.')));
  else if (tree) content.push(para(text('Trees are given as nested '), code('{val, left, right}'), text(' objects.')));
  content.push({ type: 'codeEmbed', attrs: { blockId } });
  content.push({ type: 'paragraph' });
  return { type: 'doc', content };
}

export function sysDoc(item, choice) {
  const letters = 'ABCD';
  const correct = choice === item.answer;
  const content = [
    para(text(`${item.category} · ${item.difficulty} · Daily challenge`, [{ type: 'bold' }])),
    para(text(item.question)),
    bullets(item.options.map((o, i) => [text(`${letters[i] || i + 1}. ${o}${i === item.answer ? ' ✓' : ''}${i === choice ? ' (your answer)' : ''}`)])),
    para(text(correct ? 'Correct.' : 'Not quite.', [{ type: 'bold' }])),
    heading('Explanation'),
    para(...inline(item.explanation || '')),
    { type: 'paragraph' },
  ];
  return { type: 'doc', content };
}

// ── orchestration ──

/** Finds or creates the "Daily Challenges" subject and a notebook under it. */
export async function ensureNotebook(api, { subjects = [], notebooks = [] }, title) {
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b).trim().toLowerCase();
  let created = false;
  let subject = subjects.find((s) => same(s.title, SUBJECT_TITLE));
  if (!subject) { subject = await api.createSubject(SUBJECT_TITLE); created = true; }
  let notebook = notebooks.find((n) => n.subject_id === subject.id && same(n.title, title));
  if (!notebook) { notebook = await api.createNotebook(title, subject.id); created = true; }
  return { subjectId: subject.id, notebookId: notebook.id, created };
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

const sameCode = (a, b) => String(a ?? '').trimEnd() === String(b ?? '').trimEnd();

/** The runner line every Python-only starter (before per-language starters) carried. */
export const LEGACY_RUNNER = '# --- runner: reads the test input from stdin, do not edit ---';

const isCurrent = (content) => !!content?.starters && !!content.harness && content.starterVersion === STARTER_VERSION;
const allTexts = (content) => [content.text, ...Object.values(content.drafts || {})].filter((t) => typeof t === 'string');

/**
 * A challenge block's content brought up to the current starters: the short
 * starter per language plus the hidden harness. Text and drafts the student
 * never touched (still an older starter) become the new starter; anything they
 * wrote stays, and since it carries its own runner it keeps running as it is.
 */
export function upgradeChallengeContent(content, language, item) {
  const current = content || {};
  const lang = language === 'c++' ? 'cpp' : language;
  const starters = dsaStarters(item);
  const legacy = legacyPythonStarter(item);
  // An older starter for that language, or the Python-only one (which used to follow the block into any language).
  const stale = (t, l) => sameCode(t, legacy) || (current.starters?.[l] != null && sameCode(t, current.starters[l]));
  const next = { ...current, starters, harness: dsaHarnesses(item), starterVersion: STARTER_VERSION };
  const drafts = Object.fromEntries(Object.entries(current.drafts || {}).filter(([l, t]) => !stale(t, l)));
  const text = String(current.text ?? '');
  if (!text.trim() || stale(text, lang)) {
    next.text = starters[lang] ?? text;
  } else if (text.includes(LEGACY_RUNNER) && lang !== 'python') {
    // Python the student wrote, sitting in a C++/Java/JS block: keep it as the Python draft.
    if (drafts.python == null) drafts.python = text;
    next.text = starters[lang] ?? text;
  }
  if (Object.keys(drafts).length) next.drafts = drafts;
  else delete next.drafts;
  return next;
}

/**
 * Brings a challenge's code block up to date when its note is reopened (see
 * upgradeChallengeContent). Returns the block, updated or not.
 */
export async function ensureStarters(api, block, item) {
  if (!block?.id || isCurrent(block.content)) return block;
  const next = upgradeChallengeContent(block.content, block.language, item);
  const saved = await api.updateBlock(block.id, { content: next });
  return saved || { ...block, content: next };
}

/** True when a code block holds an old challenge starter: the Python-only one (as its text or a draft), or starters from before the hidden harness. */
export function needsHeal(content) {
  if (!content) return false;
  if (content.starters && !isCurrent(content)) return true;
  return allTexts(content).some((t) => t.includes(LEGACY_RUNNER));
}

const TITLE_LINE = /^(?:#|\/\/) (.+): write solve\(\)/m;

/** The problem a block belongs to: by the title its starter names, checked against its test cases when titles collide. */
function findItem(content, list) {
  const sources = [...allTexts(content).filter((t) => t.includes(LEGACY_RUNNER)), ...Object.values(content.starters || {})];
  for (const src of sources) {
    const m = TITLE_LINE.exec(String(src));
    if (!m) continue;
    const named = list.filter((x) => x.title === m[1]);
    if (named.length > 1) {
      const first = content.testCases?.[0]?.stdin;
      const exact = named.find((x) => x.tests?.[0] && JSON.stringify(x.tests[0].in) === first);
      if (exact) return exact;
    }
    if (named.length) return named[0];
  }
  return null;
}

/**
 * Heals an out-of-date challenge block wherever it is opened: finds its
 * problem and upgrades the content (see upgradeChallengeContent). Returns the
 * new content, or null when there is nothing to do.
 */
export async function healChallengeContent(content, language, items) {
  if (!needsHeal(content)) return null;
  const list = items || (await loadDsa());
  const item = findItem(content, list);
  if (!item) return null;
  const next = upgradeChallengeContent(content, language, item);
  return JSON.stringify(next) === JSON.stringify(content) ? null : next;
}

/**
 * Opens (creating on first use) the note for a DSA challenge.
 * ctx: { subjects, notebooks, row? } where row is today's log row, if any.
 * Returns the note (with notebook_id); `onTree` is called if the tree changed.
 */
export async function startDsa(api, ctx, item, today) {
  const row = ctx.row;
  if (row?.note_id) {
    // A note from before the other languages had starters gets them now.
    // Best effort: reopening must not fail over it.
    try {
      const blocks = (await api.getBlocks?.(row.note_id)) || [];
      const block = blocks.find((b) => b.type === 'code' && b.content?.testCases?.length) || blocks.find((b) => b.type === 'code');
      if (block) await ensureStarters(api, block, item);
    } catch { /* the note still opens, with whatever it has */ }
    const nb = (ctx.notebooks || []).find((n) => n.title === item.pattern);
    return { id: row.note_id, notebook_id: row.notebook_id ?? nb?.id ?? null, reopened: true };
  }
  const { notebookId, created } = await ensureNotebook(api, ctx, item.pattern);
  const note = await api.createNote(notebookId, item.title);
  const starters = dsaStarters(item);
  const block = await api.createBlock(note.id, 'code', 0, {
    text: starters.python, title: SOLUTION_TITLES.python, stdin: '', testCases: dsaTestCases(item), runtime: 'auto',
    starters, harness: dsaHarnesses(item), starterVersion: STARTER_VERSION,
  }, 'python');
  await api.updateNoteDoc(note.id, dsaDoc(item, block.id));
  await api.saveChallenge({ day: today, kind: 'dsa', challenge_id: item.id, status: 'started', note_id: note.id });
  return { ...note, notebook_id: note.notebook_id ?? notebookId, treeChanged: created };
}

export async function answerSys(api, ctx, item, choice, today) {
  const { notebookId, created } = await ensureNotebook(api, ctx, SYS_NOTEBOOK);
  const correct = choice === item.answer;
  const note = await api.createNote(notebookId, clip(item.question, 120));
  await api.updateNoteDoc(note.id, sysDoc(item, choice));
  await api.saveChallenge({ day: today, kind: 'sys', challenge_id: item.id, status: 'done', answer: choice, correct, note_id: note.id });
  return { correct, note: { ...note, notebook_id: note.notebook_id ?? notebookId }, treeChanged: created };
}

export async function markDone(api, row) {
  return api.saveChallenge({ ...row, status: 'done' });
}
