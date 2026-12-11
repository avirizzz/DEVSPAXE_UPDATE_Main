// What the student typed, when it is plainly an app command the tutor can do
// without the AI ("open stacks", "new note on heaps in DSA", "what's due").
//
// parse(text, snapshot) → null | { tool, args } | { choices: [{ label, tool, args }] }
//
// Anchored at the start, case-insensitive. A command must start with its verb
// (after a polite "please", "can you", "i want to"... and before a trailing
// "please" or "for me", which are dropped) AND (where it names a note,
// notebook or subject) name one that exists; anything else is null and goes to
// the AI. Titles match exactly first, then by startsWith, then by contains
// (3+ characters), then with a typo or two (see matchTitle). A compound
// request ("open heaps and quiz me") is null too: the agent plans those. The
// organising commands that name several notes ("copy A, B and C into X") are
// tried before that test, and only when every title names exactly one note.

import { lists, VIEWS } from './tools';
import { norm, strip, editDistance, matchTitle } from './text';

const MAX_CHOICES = 6;
const TITLE_MAX = 80;

export { norm, editDistance, matchTitle };

const cleanTitle = (s) => String(s ?? '').replace(/\s+/g, ' ').trim().replace(/[.?!]+$/, '').slice(0, TITLE_MAX);
const choicesOf = (matches, label, make) => ({ choices: matches.slice(0, MAX_CHOICES).map((m) => ({ label: label(m), ...make(m) })) });
const nbTitle = (l, id) => l.notebooks.find((nb) => String(nb.id) === String(id))?.title;

// One target, or choices between several, or null.
function pick(matches, label, make) {
  if (!matches.length) return null;
  if (matches.length === 1) return make(matches[0]);
  return choicesOf(matches, label, make);
}

const VIEW_WORDS = { home: 'home', graph: 'graph', settings: 'settings', trash: 'trash' };

function openIntent(rest, l) {
  const key = strip(rest);
  const exactNote = matchTitle(l.notes, rest).filter((n) => strip(n.title) === key || norm(n.title) === key);
  if (exactNote.length) return pick(exactNote, (n) => n.title, (n) => ({ tool: 'open_note', args: { noteId: n.id } }));
  const exactNb = l.notebooks.filter((nb) => norm(nb.title) === key || strip(nb.title) === key);
  if (exactNb.length === 1) return { tool: 'open_notebook', args: { notebookId: exactNb[0].id } };
  const exactSub = l.subjects.filter((s) => norm(s.title) === key || strip(s.title) === key);
  if (exactSub.length === 1) return { tool: 'open_subject', args: { subjectId: exactSub[0].id } };
  const view = VIEW_WORDS[key.replace(/\s+(?:view|page)$/, '')];
  if (view && VIEWS.includes(view)) return { tool: 'open_view', args: { view } };
  const notes = matchTitle(l.notes, rest);
  if (notes.length) return pick(notes, (n) => n.title, (n) => ({ tool: 'open_note', args: { noteId: n.id } }));
  const nbs = matchTitle(l.notebooks, rest);
  if (nbs.length) return pick(nbs, (nb) => nb.title, (nb) => ({ tool: 'open_notebook', args: { notebookId: nb.id } }));
  const subs = matchTitle(l.subjects, rest);
  return pick(subs, (s) => s.title, (s) => ({ tool: 'open_subject', args: { subjectId: s.id } }));
}

const subTitle = (l, id) => l.subjects.find((x) => String(x.id) === String(id))?.title;
// "Arrays" alone when the name is unique, "New Notebook · DSA" when another notebook shares it
function nbLabel(l, nb) {
  const twins = l.notebooks.filter((x) => norm(x.title) === norm(nb.title)).length > 1;
  const sub = twins ? subTitle(l, nb.subjectId) : null;
  return sub ? `${nb.title} · ${sub}` : nb.title;
}

// Clause words, typos included: "notbook", "note book", "subj".
const NB_WORD = String.raw`(?:no?te?\s?bo{0,2}k|nb)`;
const SUB_WORD = String.raw`(?:subject|subj|sub)`;
const NAME_WORD = String.raw`(?:titled|title|called|named|name)`;
const clause = (word) => new RegExp(String.raw`(?:^|[\s,;])(?:(?:in|under|inside|into|from)\s+)?(?:the\s+)?${word}\s*[:=]?\s+(?:called\s+|named\s+)?(.+?)(?=\s*(?:[,;]|\s(?:and\s+)?(?:in|under|inside|into)\s+(?:the\s+)?(?:${NB_WORD}|${SUB_WORD})\b|\s(?:and\s+)?${NAME_WORD}\b|$))`, 'i');
const NB_CLAUSE = clause(NB_WORD);
const SUB_CLAUSE = clause(SUB_WORD);
const NAME_CLAUSE = new RegExp(String.raw`(?:^|[\s,;])(?:and\s+)?${NAME_WORD}\s*[:=]?\s+(.+?)(?=\s*[,;]|\s(?:and\s+)?(?:in|under|inside|into)\s+(?:the\s+)?(?:${NB_WORD}|${SUB_WORD})\b|$)`, 'i');
// A title that reads like a sentence is a request the parser did not understand: the AI's turn.
const looksLikeSentence = (t) => /[,;]/.test(t) || t.split(/\s+/).length > 7 || /^(?:make|create|add|start|new)\b/i.test(t);

// "in subject DSA, notebook Arrays, titled Leetcode 02" (any order), or null when there are no clauses.
function structuredNote(body, l) {
  const nbM = NB_CLAUSE.exec(body);
  const subM = SUB_CLAUSE.exec(body);
  const nameM = NAME_CLAUSE.exec(body);
  if (!nbM && !subM && !nameM) return null;
  let rest = body;
  for (const m of [nbM, subM, nameM]) if (m) rest = rest.replace(m[0], ' ');
  rest = rest.replace(/^(?:\s|,|;|and\b|about\b|on\b|in\b)+|(?:\s|,|;|and|in)+$/gi, '').trim();
  const title = cleanTitle(nameM ? nameM[1] : rest);
  if (!title || looksLikeSentence(title)) return { unsure: true };
  let subjects = null;
  if (subM) {
    subjects = matchTitle(l.subjects, subM[1]);
    if (!subjects.length) return { unsure: true };
  }
  const inSubject = (nb) => !subjects || subjects.some((x) => String(x.id) === String(nb.subjectId));
  const pool = l.notebooks.filter(inSubject);
  const nbs = nbM ? matchTitle(pool, nbM[1]) : pool;
  if (!nbs.length) return { unsure: true };
  return { title, nbs };
}

function newNoteIntent(body, l, activeNotebookId) {
  const make = (t) => (nb) => ({ tool: 'create_note', args: { title: t, notebookId: nb.id } });
  const label = (nb) => `In ${nbLabel(l, nb)}`;
  const st = structuredNote(body, l);
  if (st?.unsure) return null;
  if (st) return pick(st.nbs, label, make(st.title));
  // "heaps in DSA": the last " in " that names a notebook splits the title from it
  const parts = body.split(/\s+in\s+/i);
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    const t = cleanTitle(parts.slice(0, i).join(' in '));
    const nbs = matchTitle(l.notebooks, parts.slice(i).join(' in '));
    if (t && !looksLikeSentence(t) && nbs.length) return pick(nbs, label, make(t));
  }
  const t = cleanTitle(body);
  if (!t || looksLikeSentence(t) || !l.notebooks.length) return null;
  if (l.notebooks.length === 1) return make(t)(l.notebooks[0]);
  const ordered = [...l.notebooks].sort((a, b) => (String(b.id) === String(activeNotebookId)) - (String(a.id) === String(activeNotebookId)));
  return choicesOf(ordered, label, make(t));
}

// "rename A to B" / "move A to B": try each " to " split, left to right.
function splitTo(rest, re, resolve) {
  const parts = rest.split(re);
  for (let i = 1; i < parts.length; i += 1) {
    const r = resolve(parts.slice(0, i).join(' to '), parts.slice(i).join(' to '));
    if (r) return r;
  }
  return null;
}

function renameIntent(rest, l) {
  return splitTo(rest, /\s+to\s+/i, (a, b) => {
    const t = cleanTitle(b);
    if (!t) return null;
    const found = [
      ...matchTitle(l.notes, a).map((x) => ['note', x]),
      ...matchTitle(l.notebooks, a).map((x) => ['notebook', x]),
      ...matchTitle(l.subjects, a).map((x) => ['subject', x]),
    ];
    return pick(found, ([kind, x]) => `${x.title} (${kind})`, ([kind, x]) => ({ tool: 'rename', args: { kind, id: x.id, title: t } }));
  });
}

function moveIntent(rest, l) {
  return splitTo(rest, /\s+(?:to|into)\s+/i, (a, b) => {
    const notes = matchTitle(l.notes, a);
    const nbs = matchTitle(l.notebooks, b);
    if (!notes.length || !nbs.length) return null;
    if (notes.length > 1) return choicesOf(notes, (n) => `${n.title} (in ${nbTitle(l, n.notebookId) ?? 'no notebook'})`, (n) => ({ tool: 'move_note', args: { noteId: n.id, notebookId: nbs[0].id } }));
    return pick(nbs, (nb) => `To ${nbLabel(l, nb)}`, (nb) => ({ tool: 'move_note', args: { noteId: notes[0].id, notebookId: nb.id } }));
  });
}

// "A", "A and B", "A, B and C": the notes a list of titles names, or null when
// any piece names no note or more than one. The whole text is tried first, and
// then the longest run of pieces (joined back as typed) that names exactly one
// note, so a title with "and" in it ("Stacks and Queues") stays whole.
const LIST_SEP = /(\s*,\s*(?:and\s+)?|\s+(?:and|&)\s+)/i;
const exactly = (items, s) => { const k = strip(s); return k ? items.filter((x) => x?.title != null && (norm(x.title) === k || strip(x.title) === k)) : []; };
export function splitTitles(text, notes) {
  const whole = String(text ?? '').trim();
  if (!whole || !Array.isArray(notes)) return null;
  const ex = exactly(notes, whole);
  if (ex.length) return ex.length === 1 ? ex : null;
  const key = strip(whole);
  const starts = key.length >= 3 ? notes.filter((x) => x?.title != null && norm(x.title).startsWith(key)) : [];
  if (starts.length === 1) return starts;
  const bits = whole.split(LIST_SEP);
  const pieces = bits.filter((_, i) => i % 2 === 0);
  const seps = bits.filter((_, i) => i % 2 === 1);
  const out = [];
  for (let i = 0; i < pieces.length;) {
    let next = -1;
    for (let j = pieces.length - 1; j >= i && next < 0; j -= 1) {
      let run = pieces[i];
      for (let k = i; k < j; k += 1) run += seps[k] + pieces[k + 1];
      const hits = j > i ? exactly(notes, run) : matchTitle(notes, run);
      if (hits.length > 1) return null; // ambiguous: not a guess
      if (hits.length === 1) {
        if (!out.some((n) => String(n.id) === String(hits[0].id))) out.push(hits[0]);
        next = j + 1;
      }
    }
    if (next < 0) return null;
    i = next;
  }
  return out.length ? out : null;
}

// "A, B to X": the last " to "/" into " whose right side resolves (right → a
// non-empty list) and whose left side does too (left → non-null).
function splitLast(rest, right, left) {
  const bits = rest.split(/(\s+(?:in)?to\s+)/i);
  for (let i = bits.length - 2; i >= 1; i -= 2) {
    const targets = right(bits.slice(i + 1).join(''));
    if (!targets?.length) continue;
    const items = left(bits.slice(0, i).join(''));
    if (items) return { items, targets };
  }
  return null;
}

const ids = (list) => list.map((x) => x.id);
const toNotebooks = (l, make) => (r) => (r ? pick(r.targets, (nb) => `To ${nbLabel(l, nb)}`, (nb) => make(r.items, nb)) : null);

// "copy A and B into new notebook X (in [new] subject Y)", "move A, B to a new notebook X in CS"
function groupIntent(m, l) {
  const notes = splitTitles(m[2], l.notes);
  if (!notes) return null;
  let t = cleanTitle(m[3]);
  const args = { kind: 'notebook', mode: /^move$/i.test(m[1]) ? 'move' : 'copy', noteIds: ids(notes) };
  if (m[5]) {
    if (m[4]) {
      const sub = cleanTitle(m[5]);
      if (!sub || looksLikeSentence(sub)) return null;
      args.newSubjectTitle = sub;
    } else {
      const subs = matchTitle(l.subjects, m[5]);
      if (subs.length !== 1) return null;
      args.subjectId = subs[0].id;
    }
  } else {
    // "...new notebook Trees in CS": the last " in " that names one subject
    const parts = t.split(/\s+in\s+/i);
    for (let i = parts.length - 1; i >= 1; i -= 1) {
      const subs = matchTitle(l.subjects, parts.slice(i).join(' in '));
      if (subs.length === 1) { t = cleanTitle(parts.slice(0, i).join(' in ')); args.subjectId = subs[0].id; break; }
    }
  }
  if (!t || looksLikeSentence(t)) return null;
  return { tool: 'group_into_new', args: { ...args, title: t } };
}

// Checked before the compound test: every title must name a note, so "move
// heaps to DSA and quiz me" names no notebook and still goes to the AI.
const PRE_RULES = [
  [new RegExp(String.raw`^(copy|duplicate|move)\s+(.+?)\s+(?:in)?to\s+(?:a\s+)?new\s+${NB_WORD}\s+(?:called\s+|named\s+)?(.+?)(?:\s+in\s+(?:the\s+|a\s+)?(new\s+)?${SUB_WORD}\s+(?:called\s+|named\s+)?(.+))?$`, 'i'), groupIntent],
  [/^copy\s+(.+\s+(?:in)?to\s+.+)$/i, (m, l) => toNotebooks(l, (notes, nb) => ({ tool: 'copy_notes', args: { noteIds: ids(notes), notebookId: nb.id } }))(
    splitLast(m[1], (b) => matchTitle(l.notebooks, b), (a) => splitTitles(a, l.notes)))],
  [/^duplicate\s+(.+)$/i, (m, l) => noteTool('duplicate_note')(m[1], l)],
  [new RegExp(String.raw`^move\s+(?:the\s+)?${NB_WORD}\s+(.+\s+(?:in)?to\s+.+)$`, 'i'), (m, l) => {
    const r = splitLast(m[1], (b) => { const subs = matchTitle(l.subjects, b.replace(new RegExp(String.raw`^(?:the\s+)?${SUB_WORD}\s+`, 'i'), '')); return subs.length === 1 ? subs : null; },
      (a) => { const nbs = matchTitle(l.notebooks, a); return nbs.length ? nbs : null; });
    return r ? pick(r.items, (nb) => nbLabel(l, nb), (nb) => ({ tool: 'move_notebook', args: { notebookId: nb.id, subjectId: r.targets[0].id } })) : null;
  }],
  // several notes; one note is the move rule below
  [/^move\s+(.+\s+(?:in)?to\s+.+)$/i, (m, l) => toNotebooks(l, (notes, nb) => ({ tool: 'move_notes', args: { noteIds: ids(notes), notebookId: nb.id } }))(
    splitLast(m[1], (b) => matchTitle(l.notebooks, b), (a) => { const notes = splitTitles(a, l.notes); return notes?.length >= 2 ? notes : null; }))],
];

const noteTool = (tool, extra = {}) => (rest, l) => pick(matchTitle(l.notes, rest), (n) => `${n.title} (in ${nbTitle(l, n.notebookId) ?? 'no notebook'})`, (n) => ({ tool, args: { noteId: n.id, ...extra } }));

// "new", "a new", "create a", "make me a new", ... before note / notebook / subject
const NEW = String.raw`(?:(?:create|make|add|start)(?:\s+me)?\s+(?:a\s+)?(?:new\s+)?|(?:a\s+)?new\s+)`;
const DUE = /^(?:whats|what\s+is)\s+due\b|^(?:is\s+)?anything\s+due\b|^(?:show\s+(?:me\s+)?)?(?:my\s+)?due\s+notes?$|^(?:show\s+(?:me\s+)?)?(?:my\s+)?review\s+list$|^what\s+(?:do|should)\s+i\s+(?:need\s+to\s+)?(?:review|revise|study)\b(?!.*\b(?:in|on|about|with)\s+(?:this|my|the)\b)/i;

const RULES = [
  // before "show me ..." opens something
  [/^(?:show|list)\s+(?:me\s+)?(?:my\s+|all\s+)?pinned(?:\s+notes)?$/i, () => ({ tool: 'list_pinned', args: {} })],
  [/^what\s+(?:did\s+i|have\s+i)\s+(?:edit(?:ed)?|change(?:d)?|work(?:ed)?\s+on)\s+(today|yesterday)$/i, (m) => ({ tool: 'recent_notes', args: { day: m[1].toLowerCase() } })],
  [/^(?:find|show)\s+(?:me\s+)?(?:my\s+|any\s+)?duplicates?(?:\s+notes)?$/i, () => ({ tool: 'find_duplicates', args: {} })],
  [/^(?:find|show)\s+(?:me\s+)?(?:my\s+|any\s+)?empty(?:\s+(?:notes|notebooks|subjects))?$/i, () => ({ tool: 'find_empty', args: {} })],
  [/^(?:show|open)\s+(?:me\s+)?(?:the\s+|my\s+)?trash\s+list$|^whats\s+in\s+(?:the\s+|my\s+)?trash$/i, () => ({ tool: 'list_trash', args: {} })],
  // the trash is not in the snapshot: the tool matches the title (and lists several, never guessing)
  [/^(?:restore|undelete|recover)\s+(?:(note|notebook)\s+)?(.+?)(?:\s+from\s+(?:the\s+|my\s+)?trash)?$/i, (m, l) => {
    const query = cleanTitle(m[2]);
    if (!query || looksLikeSentence(query) || l.features.study === false) return null;
    return { tool: 'restore_from_trash', args: { query, ...(m[1] && { kind: m[1].toLowerCase() }) } };
  }],
  [/^(?:open|go\s+to|goto|show\s+me|switch\s+to|take\s+me\s+to|navigate\s+to|view)\s+(.+)$/i, (m, l) => openIntent(m[1], l)],
  [/^go\s+(?:back\s+)?home$/i, () => ({ tool: 'open_view', args: { view: 'home' } })],
  [new RegExp(String.raw`^${NEW}note\s+(?:(?:about|on|for|called|titled|named)\s+)?(.+)$`, 'i'), (m, l, s) => newNoteIntent(m[1], l, s.activeNotebookId)],
  [new RegExp(String.raw`^${NEW}notebook\s+(?:called\s+|named\s+|titled\s+|about\s+|on\s+|for\s+)?(.+)$`, 'i'), (m, l) => {
    const parts = m[1].split(/\s+in\s+/i);
    for (let i = parts.length - 1; i >= 1; i -= 1) {
      const subs = matchTitle(l.subjects, parts.slice(i).join(' in '));
      const t = cleanTitle(parts.slice(0, i).join(' in '));
      if (t && subs.length === 1) return { tool: 'create_notebook', args: { title: t, subjectId: subs[0].id } };
    }
    const t = cleanTitle(m[1]);
    return t ? { tool: 'create_notebook', args: { title: t } } : null;
  }],
  [new RegExp(String.raw`^${NEW}subject\s+(?:called\s+|named\s+|titled\s+|about\s+|on\s+|for\s+)?(.+)$`, 'i'), (m) => {
    const t = cleanTitle(m[1]);
    return t ? { tool: 'create_subject', args: { title: t } } : null;
  }],
  [DUE, () => ({ tool: 'list_due', args: {} })],
  [/^quiz\s+me\s+(?:on|about)\s+(.+)$/i, (m, l) => noteTool('start_quiz')(m[1], l)],
  [/^pin\s+(.+)$/i, (m, l) => noteTool('pin_note', { pinned: true })(m[1], l)],
  [/^unpin\s+(.+)$/i, (m, l) => noteTool('pin_note', { pinned: false })(m[1], l)],
  [/^(?:trash|delete|remove)\s+(.+)$/i, (m, l) => noteTool('trash_note')(m[1], l)],
  [/^rename\s+(.+)$/i, (m, l) => renameIntent(m[1], l)],
  [/^move\s+(.+)$/i, (m, l) => moveIntent(m[1], l)],
];

// Politeness around the command: "can you open heaps please" is "open heaps".
const LEAD = /^(?:please\s+|(?:can|could|would)\s+you\s+(?:please\s+)?|i\s+(?:want|need|would\s+like)\s+(?:you\s+)?to\s+|i\s+(?:want|need)\s+)/i;
const TRAIL = /\s+(?:please|pls|for\s+me)$/i;
// "...and explain it", "...then quiz me": more than one step, so the agent's.
const COMPOUND = /\b(?:and|then)\s+(?:explain|quiz|open|write|summari[sz]e|fill|add)\b/i;

function unwrap(text) {
  let t = text;
  for (let i = 0; i < 3; i += 1) {
    const next = t.replace(LEAD, '').replace(TRAIL, '').replace(/[?!.,]+$/, '').trim();
    if (next === t) break;
    t = next;
  }
  return t;
}

/** See the top of the file. Never throws. */
export function parse(text, snapshot) {
  if (typeof text !== 'string' || !snapshot || typeof snapshot !== 'object') return null;
  const t = unwrap(text.replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[?!.]+$/, ''));
  if (!t || t.length > 300) return null;
  const flat = t.replace(/'/g, '');
  const l = lists(snapshot);
  try {
    for (const [re, make] of PRE_RULES) {
      const m = re.exec(t) ?? re.exec(flat);
      const found = m ? make(m, l, snapshot) : null;
      if (found) return found;
    }
    if (COMPOUND.test(t)) return null;
    for (const [re, make] of RULES) {
      const m = re.exec(t) ?? re.exec(flat); // titles keep their apostrophes; "what's" still matches
      if (!m) continue;
      // a rule that matched the verb but named nothing that exists: the AI's turn
      return make(m, l, snapshot) ?? null;
    }
  } catch (err) {
    console.error('tutor: intent parsing failed', err);
  }
  return null;
}

/**
 * True for a command parse declines only because it asks for more than one
 * step ("open heaps and quiz me"): it starts like one of the commands above.
 * "fix it and explain why" is not one.
 */
export function isCompoundCommand(text) {
  if (typeof text !== 'string') return false;
  const t = unwrap(text.replace(/[’]/g, "'").replace(/\s+/g, ' ').trim().replace(/[?!.]+$/, ''));
  if (!t || t.length > 300 || !COMPOUND.test(t)) return false;
  const flat = t.replace(/'/g, '');
  return [...PRE_RULES, ...RULES].some(([re]) => re.test(t) || re.test(flat));
}

/** The text of a /open, /new or /due command, as a sentence parse understands. */
export function commandText(intent, rest) {
  const r = String(rest ?? '').trim();
  if (intent === 'due') return "what's due";
  if (intent === 'open') return r ? `open ${r}` : '';
  if (intent === 'new') {
    if (!r) return '';
    // "/new make a new note in DSA titled X": already a full request
    if (/^(?:(?:create|make|add|start)(?:\s+me)?\s+(?:a\s+)?(?:new\s+)?|(?:a\s+)?new\s+)(?:note|notebook|subject)\b/i.test(r)) return r.replace(/^(?:create|make|add|start)(?:\s+me)?\s+(?:a\s+)?(?:new\s+)?|^(?:a\s+)?new\s+/i, 'new ');
    if (/^(?:a\s+)?note\s+(?!about\b|on\b|for\b|called\b|titled\b|named\b)/i.test(r)) return `new note on ${r.replace(/^(?:a\s+)?note\s+/i, '')}`;
    if (/^(?:a\s+)?(?:note|notebook|subject)\b/i.test(r)) return `new ${r}`;
    return `new note on ${r}`;
  }
  return '';
}
