// Tools the app agent can use: find, create, organise, study. Each is
// { name, group, confirm, validate(args, snapshot, opts), preview?(args, snapshot), run(args, ctx) }.
// confirm is true, false, or a function of the validated args; opts.local marks a call the student asked for directly.
// validate resolves every id against the snapshot, so ids the model made up are rejected before anything runs.
// run never throws: it resolves to { ok, summary (≤300 chars, sent to the model), chip? | chips?, data?, created? }.
// data carries ids and titles, plus capped note excerpts only in summarise_recent and read_content; created is not sent back.
// ctx = { api, actions, snapshot, controller, cache, now?, waitForNote? }, injected so this module imports in Node.
//
// Snapshot: { view, activeNoteId, subjects: [{ id, title }], notebooks: [{ id, title, subjectId }],
// notes: [{ id, title, notebookId, pinned, review_at, review_step, updated_at? }], features }.

import { waitForNote as busWaitForNote } from './bus';
import { norm, editDistance, matchTitle } from './text';

const DAY = 86_400_000;
const SOON_DAYS = 3;
const SUMMARY_MAX = 300;
const TITLE_MAX = 80; // subjects, notebooks
const NOTE_TITLE_MAX = 120;
const OUTLINE_MAX = 12;
const OUTLINE_ITEM_MAX = 120;
const EXCERPT_NOTE = 400;
const EXCERPT_TOTAL = 1500; // what's sent back is clipped to 2000 chars
export const VIEWS = Object.freeze(['home', 'graph', 'settings', 'trash']);
const KINDS = ['note', 'notebook', 'subject'];

// helpers

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const listOf = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
const same = (a, b) => a != null && b != null && String(a) === String(b);
const q = (t) => `"${clip(String(t ?? 'Untitled'), 60)}"`;
const fail = (error) => ({ ok: false, error });
const okArgs = (args) => ({ ok: true, args });

/** The snapshot's lists, always arrays. */
export function lists(snapshot) {
  const s = isObj(snapshot) ? snapshot : {};
  return {
    subjects: listOf(s.subjects), notebooks: listOf(s.notebooks), notes: listOf(s.notes),
    features: isObj(s.features) ? s.features : {}, view: s.view, activeNoteId: s.activeNoteId ?? null,
  };
}
const byId = (list, id) => list.find((x) => same(x.id, id)) ?? null;
const findNote = (snap, id) => byId(lists(snap).notes, id);
const findNotebook = (snap, id) => byId(lists(snap).notebooks, id);
const findSubject = (snap, id) => byId(lists(snap).subjects, id);

function title(v, max = TITLE_MAX) {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, max) : null;
}
function limit(v, def, max) {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n > 0 ? Math.min(max, n) : def;
}
const argsOf = (a) => (isObj(a) ? a : {});
const timeOf = (v) => { const t = Date.parse(v); return Number.isFinite(t) ? t : null; };
const nowOf = (ctx) => (typeof ctx?.now === 'function' ? ctx.now() : Date.now());
const studyOff = (snap) => lists(snap).features.study === false;

function needNote(snap, id) {
  if (id == null || id === '') return fail('noteId is required');
  return findNote(snap, id) ? null : fail(`no note has id ${String(id).slice(0, 60)}`);
}

const chip = (label, status = 'done', action) => ({ label: clip(label, 80), status, ...(action && { action }) });
const done = (summary, extra = {}) => ({ ok: true, summary: clip(summary, SUMMARY_MAX), ...extra });
function failed(summary, label) {
  return { ok: false, summary: clip(summary, SUMMARY_MAX), chip: chip(label ?? summary, 'failed') };
}
const errText = (err) => String(err?.message ?? err ?? 'unknown error').slice(0, 120);
const call = (fn, ...a) => (typeof fn === 'function' ? fn(...a) : undefined);

// One search index per agent run.
async function searchIndex(ctx) {
  if (ctx?.cache && Array.isArray(ctx.cache.index)) return ctx.cache.index;
  const index = listOf(await ctx.api.getSearchIndex());
  if (ctx?.cache) ctx.cache.index = index;
  return index;
}

const STOP = new Set('the a an and or of to in on for with is are was be by as at it this that from into how what why when which notes note'.split(' '));
const words = (s) => String(s ?? '').toLowerCase().match(/[a-z0-9][a-z0-9+#-]{2,}/g)?.filter((w) => !STOP.has(w)) ?? [];

function keywords(text, n) {
  const counts = new Map();
  for (const w of words(text)) counts.set(w, (counts.get(w) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([w]) => w);
}

// A note's doc with one level-2 heading and an empty paragraph per outline item.
export function outlineDoc(outline) {
  const content = [];
  for (const item of outline) {
    content.push({ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: item }] });
    content.push({ type: 'paragraph' });
  }
  return { type: 'doc', content: content.length ? content : [{ type: 'paragraph' }] };
}

function strings(v, maxItems, maxLen) {
  if (!Array.isArray(v)) return null;
  return v.map((s) => title(s, maxLen)).filter(Boolean).slice(0, maxItems);
}

function dueLists(snap, now) {
  const inReview = lists(snap).notes.map((n) => ({ n, at: timeOf(n.review_at) })).filter((x) => x.at != null).sort((a, b) => a.at - b.at);
  return {
    due: inReview.filter((x) => x.at <= now).map((x) => x.n),
    soon: inReview.filter((x) => x.at > now && x.at <= now + SOON_DAYS * DAY).map((x) => x.n),
  };
}
const brief = (n) => ({ id: n.id, title: n.title ?? 'Untitled', notebookId: n.notebookId ?? null, ...(n.review_at != null && { review_at: n.review_at }) });
const titles = (list) => list.map((n) => q(n.title)).join(', ');

// the tools

const tools = [];
const tool = (t) => { tools.push(Object.freeze(t)); };

// find

tool({
  name: 'search_notes', group: 'find', confirm: false, required: ['query'],
  validate(a) {
    const query = title(argsOf(a).query, 120);
    return query ? okArgs({ query, limit: limit(argsOf(a).limit, 5, 8) }) : fail('query is required');
  },
  async run({ query, limit: n }, ctx) {
    const index = await searchIndex(ctx);
    const ql = query.toLowerCase();
    const hits = index
      .map((e) => ({ e, inTitle: String(e.title ?? '').toLowerCase().includes(ql), inText: String(e.text ?? '').toLowerCase().includes(ql) }))
      .filter((h) => h.inTitle || h.inText)
      .sort((a, b) => (b.inTitle - a.inTitle) || ((timeOf(b.e.updated_at) ?? 0) - (timeOf(a.e.updated_at) ?? 0)))
      .slice(0, n)
      .map(({ e }) => {
        const s = typeof ctx.api.searchSnippet === 'function' ? ctx.api.searchSnippet(String(e.text ?? ''), query) : null;
        return { id: e.id, title: e.title ?? 'Untitled', notebookId: e.notebook_id ?? null, snippet: s ? `${s.before}${s.match}${s.after}`.slice(0, 160) : '' };
      });
    const summary = hits.length ? `Found ${hits.length} for ${q(query)}: ${hits.map((h) => `${q(h.title)} (${h.id})`).join(', ')}` : `No notes match ${q(query)}.`;
    return done(summary, { chip: chip(`Searched ${q(query)}: ${hits.length} found`), data: { results: hits } });
  },
});

tool({
  name: 'related_notes', group: 'find', confirm: false, required: ['noteId'],
  validate(a, snap) { const e = needNote(snap, argsOf(a).noteId); return e ?? okArgs({ noteId: findNote(snap, argsOf(a).noteId).id }); },
  async run({ noteId }, ctx) {
    const index = await searchIndex(ctx);
    const source = index.find((e) => same(e.id, noteId));
    const sourceTitle = source?.title ?? findNote(ctx.snapshot, noteId)?.title ?? '';
    const titleWords = new Set(words(sourceTitle));
    const keys = new Set([...titleWords, ...keywords(source?.text, 12)]);
    if (!keys.size) return done(`Nothing to compare ${q(sourceTitle)} with.`, { chip: chip('No related notes'), data: { results: [] } });
    const scored = index.filter((e) => !same(e.id, noteId)).map((e) => {
      const tw = words(e.title);
      const text = String(e.text ?? '').toLowerCase();
      let score = 0;
      for (const w of tw) if (titleWords.has(w)) score += 3;
      for (const k of keys) if (text.includes(k)) score += 1;
      return { e, score };
    }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, 5);
    const results = scored.map(({ e }) => ({ id: e.id, title: e.title ?? 'Untitled', notebookId: e.notebook_id ?? null }));
    const summary = results.length ? `Related to ${q(sourceTitle)}: ${results.map((r) => `${q(r.title)} (${r.id})`).join(', ')}` : `No notes look related to ${q(sourceTitle)}.`;
    return done(summary, { chip: chip(`${results.length} related to ${q(sourceTitle)}`), data: { results } });
  },
});

tool({
  name: 'open_note', group: 'find', confirm: false, required: ['noteId'],
  validate(a, snap) { const e = needNote(snap, argsOf(a).noteId); return e ?? okArgs({ noteId: findNote(snap, argsOf(a).noteId).id }); },
  async run({ noteId }, ctx) {
    const n = findNote(ctx.snapshot, noteId);
    await call(ctx.actions.openNote, n.id, n.notebookId ?? null);
    return done(`Opened ${q(n.title)}.`, { chip: chip(`Opened ${q(n.title)}`, 'done', { type: 'open_note', noteId: n.id, notebookId: n.notebookId ?? null }) });
  },
});

tool({
  name: 'open_subject', group: 'find', confirm: false, required: ['subjectId'],
  validate(a, snap) {
    const s = findSubject(snap, argsOf(a).subjectId);
    return s ? okArgs({ subjectId: s.id }) : fail(`no subject has id ${String(argsOf(a).subjectId ?? '').slice(0, 60)}`);
  },
  async run({ subjectId }, ctx) {
    const s = findSubject(ctx.snapshot, subjectId);
    await call(ctx.actions.openSubject, s.id);
    return done(`Opened subject ${q(s.title)}.`, { chip: chip(`Opened ${q(s.title)}`, 'done', { type: 'open_subject', id: s.id }) });
  },
});

tool({
  name: 'open_notebook', group: 'find', confirm: false, required: ['notebookId'],
  validate(a, snap) {
    const nb = findNotebook(snap, argsOf(a).notebookId);
    return nb ? okArgs({ notebookId: nb.id }) : fail(`no notebook has id ${String(argsOf(a).notebookId ?? '').slice(0, 60)}`);
  },
  async run({ notebookId }, ctx) {
    const nb = findNotebook(ctx.snapshot, notebookId);
    await call(ctx.actions.openNotebook, nb.id);
    return done(`Opened notebook ${q(nb.title)}.`, { chip: chip(`Opened ${q(nb.title)}`, 'done', { type: 'open_notebook', id: nb.id }) });
  },
});

tool({
  name: 'open_view', group: 'find', confirm: false, required: ['view'],
  validate(a) { const v = argsOf(a).view; return VIEWS.includes(v) ? okArgs({ view: v }) : fail(`view must be one of ${VIEWS.join(', ')}`); },
  async run({ view }, ctx) {
    if (view === 'home') await call(ctx.actions.goHome);
    else await call(ctx.actions.navigate, view);
    return done(`Opened ${view}.`, { chip: chip(`Opened ${view}`, 'done', { type: 'open_view', view }) });
  },
});

// study (read-only)

tool({
  name: 'list_due', group: 'study', confirm: false, required: [],
  validate(a) { return okArgs({ limit: limit(argsOf(a).limit, 5, 10) }); },
  async run({ limit: n }, ctx) {
    const { due, soon } = dueLists(ctx.snapshot, nowOf(ctx));
    const d = due.slice(0, n).map(brief);
    const s = soon.slice(0, n).map(brief);
    const summary = !due.length && !soon.length
      ? 'Nothing is due for review.'
      : `Due now (${due.length}): ${titles(d) || 'none'}. Soon (${soon.length}): ${titles(s) || 'none'}.`;
    return done(summary, { chip: chip(due.length ? `${due.length} due for review` : 'Nothing due now'), data: { due: d, soon: s } });
  },
});

tool({
  name: 'suggest_next', group: 'study', confirm: false, required: [],
  validate() { return okArgs({}); },
  async run(_args, ctx) {
    const now = nowOf(ctx);
    const { due, soon } = dueLists(ctx.snapshot, now);
    const picked = [];
    const seen = new Set();
    const add = (n, reason) => { if (picked.length < 5 && !seen.has(String(n.id))) { seen.add(String(n.id)); picked.push({ ...brief(n), reason }); } };
    for (const n of due) add(n, 'overdue');
    for (const n of soon) add(n, 'due soon');
    const recent = lists(ctx.snapshot).notes.filter((n) => n.review_at == null)
      .sort((a, b) => (timeOf(b.updated_at) ?? 0) - (timeOf(a.updated_at) ?? 0));
    for (const n of recent) add(n, 'recent, not in review');
    const top = picked[0];
    const summary = picked.length ? `Next: ${picked.map((p) => `${q(p.title)} (${p.reason})`).join(', ')}` : 'No notes to suggest yet.';
    return done(summary, {
      chip: chip(top ? `Start with ${q(top.title)}` : 'Nothing to suggest', 'done', top && { type: 'open_note', noteId: top.id, notebookId: top.notebookId }),
      data: { suggestions: picked },
    });
  },
});

tool({
  name: 'summarise_recent', group: 'study', confirm: false, required: ['days'],
  validate(a) {
    const raw = argsOf(a).days;
    const n = raw == null ? 7 : Math.trunc(Number(raw));
    return Number.isFinite(n) && n >= 1 && n <= 14 ? okArgs({ days: n }) : fail('days must be 1 to 14');
  },
  async run({ days }, ctx) {
    const since = nowOf(ctx) - days * DAY;
    const recent = listOf(await ctx.api.getRecentNotes(20)).filter((n) => (timeOf(n.updated_at) ?? 0) >= since);
    let activity;
    try { activity = await ctx.api.getStudyActivity(days); } catch { activity = null; }
    let index;
    try { index = await searchIndex(ctx); } catch { index = []; }
    let budget = EXCERPT_TOTAL;
    const notes = recent.slice(0, 7).map((n) => {
      const text = String(index.find((e) => same(e.id, n.id))?.text ?? n.snippet ?? '').replace(/\s+/g, ' ').trim();
      const excerpt = text.slice(0, Math.max(0, Math.min(EXCERPT_NOTE, budget)));
      budget -= excerpt.length;
      return { id: n.id, title: n.title ?? 'Untitled', notebook: n.notebooks?.title ?? null, updated_at: n.updated_at, excerpt };
    });
    const rows = Array.isArray(activity) ? activity : [];
    const edits = rows.reduce((t, r) => t + (Number(r?.edits) || 0), 0);
    const act = Array.isArray(activity) ? ` ${edits} edits over ${rows.length} day${rows.length === 1 ? '' : 's'}.` : '';
    const summary = notes.length ? `${notes.length} note${notes.length === 1 ? '' : 's'} edited in the last ${days} days: ${titles(notes)}.${act}` : `No notes edited in the last ${days} days.${act}`;
    return done(summary, { chip: chip(`Last ${days} days: ${notes.length} notes`), data: { notes, activity: Array.isArray(activity) ? { days: rows.length, edits } : null } });
  },
});

tool({
  name: 'read_content', group: 'find', confirm: false, required: ['kind', 'id'],
  validate(a, snap) {
    const { kind, id } = argsOf(a);
    if (kind !== 'note' && kind !== 'notebook') return fail('kind must be note or notebook');
    const found = kind === 'note' ? findNote(snap, id) : findNotebook(snap, id);
    return found ? okArgs({ kind, id: found.id }) : fail(`no ${kind} has id ${String(id ?? '').slice(0, 60)}`);
  },
  async run({ kind, id }, ctx) {
    let index;
    try { index = await searchIndex(ctx); } catch (err) { return failed(`Could not read the ${kind}: ${errText(err)}`); }
    const flat = (e) => String(e?.text ?? '').replace(/\s+/g, ' ').trim();
    const find = (nid) => index.find((e) => same(e.id, nid));
    let data;
    let name;
    if (kind === 'note') {
      const n = findNote(ctx.snapshot, id);
      name = n?.title ?? 'Untitled';
      data = { kind, id, title: name, notebookId: n?.notebookId ?? null, text: flat(find(id)).slice(0, 1200) };
    } else {
      const nb = findNotebook(ctx.snapshot, id);
      name = nb?.title ?? 'Untitled';
      const mine = lists(ctx.snapshot).notes.filter((n) => same(n.notebookId, id))
        .sort((a, b) => (timeOf(b.updated_at) ?? 0) - (timeOf(a.updated_at) ?? 0));
      data = {
        kind, id, title: name, noteCount: mine.length,
        notes: mine.slice(0, 12).map((n) => ({ title: clip(String(n.title ?? 'Untitled'), 60), excerpt: flat(find(n.id)).slice(0, 60) })),
      };
    }
    const summary = `Read ${q(name)}. Suggest a title, then call rename.`;
    const size = () => JSON.stringify({ ok: true, summary, data }).length;
    while (data.notes?.length && size() > 1800) data.notes.pop();
    return done(summary, { chip: chip(`Read ${q(name)}`), data });
  },
});

// create

tool({
  name: 'create_subject', group: 'create', confirm: false, required: ['title'],
  validate(a, snap) {
    const t = title(argsOf(a).title);
    if (!t) return fail('title is required');
    const dup = lists(snap).subjects.find((s) => String(s.title ?? '').trim().toLowerCase() === t.toLowerCase());
    return dup ? fail(`a subject named ${q(t)} already exists (${dup.id})`) : okArgs({ title: t });
  },
  async run({ title: t }, ctx) {
    const s = await ctx.api.createSubject(t);
    if (!s?.id) return failed(`Could not create subject ${q(t)}.`);
    await call(ctx.actions.reloadTree);
    return done(`Created subject ${q(t)} (${s.id}).`, {
      chip: chip(`Created subject ${q(t)}`, 'done', { type: 'open_subject', id: s.id }), data: { created: { kind: 'subject', id: s.id, title: t } },
    });
  },
});

tool({
  name: 'create_notebook', group: 'create', confirm: false, required: ['title'],
  validate(a, snap) {
    const t = title(argsOf(a).title);
    if (!t) return fail('title is required');
    const sid = argsOf(a).subjectId;
    let subjectId = null;
    if (sid != null && sid !== '') {
      const s = findSubject(snap, sid);
      if (!s) return fail(`no subject has id ${String(sid).slice(0, 60)}`);
      subjectId = s.id;
    }
    const dup = lists(snap).notebooks.find((nb) => same(nb.subjectId ?? '', subjectId ?? '') && String(nb.title ?? '').trim().toLowerCase() === t.toLowerCase());
    return dup ? fail(`a notebook named ${q(t)} already exists there (${dup.id})`) : okArgs({ title: t, subjectId });
  },
  async run({ title: t, subjectId }, ctx) {
    const nb = await ctx.api.createNotebook(t, subjectId);
    if (!nb?.id) return failed(`Could not create notebook ${q(t)}.`);
    await call(ctx.actions.reloadTree);
    return done(`Created notebook ${q(t)} (${nb.id}).`, {
      chip: chip(`Created notebook ${q(t)}`, 'done', { type: 'open_notebook', id: nb.id }), data: { created: { kind: 'notebook', id: nb.id, title: t, subjectId } },
    });
  },
});

tool({
  name: 'create_note', group: 'create', confirm: false, required: ['title', 'notebookId'],
  validate(a, snap) {
    const t = title(argsOf(a).title, NOTE_TITLE_MAX);
    if (!t) return fail('title is required');
    const nb = findNotebook(snap, argsOf(a).notebookId);
    if (!nb) return fail(argsOf(a).notebookId == null ? 'notebookId is required' : `no notebook has id ${String(argsOf(a).notebookId).slice(0, 60)}`);
    const outline = argsOf(a).outline == null ? [] : strings(argsOf(a).outline, OUTLINE_MAX, OUTLINE_ITEM_MAX);
    if (!outline) return fail('outline must be a list of headings');
    return okArgs({ title: t, notebookId: nb.id, outline });
  },
  async run({ title: t, notebookId, outline }, ctx) {
    const note = await ctx.api.createNote(notebookId, t);
    if (!note?.id) return failed(`Could not create note ${q(t)}.`);
    let outlineSaved = true;
    if (outline.length) {
      try { await ctx.api.updateNoteDoc(note.id, outlineDoc(outline)); } catch { outlineSaved = false; }
    }
    await call(ctx.actions.refreshNotes);
    const extra = outlineSaved ? (outline.length ? ` with ${outline.length} headings` : '') : ', but its outline could not be saved';
    return done(`Created note ${q(t)} (${note.id})${extra}.`, {
      chip: chip(`Created ${q(t)}`, 'done', { type: 'open_note', noteId: note.id, notebookId }),
      data: { created: { kind: 'note', id: note.id, title: t, notebookId }, outlineSaved },
    });
  },
});

// organise

function renameTarget(kind, id, snap) {
  const l = lists(snap);
  const list = { note: l.notes, notebook: l.notebooks, subject: l.subjects }[kind];
  return list ? byId(list, id) : null;
}

tool({
  name: 'rename', group: 'organise', confirm: true, required: ['kind', 'id', 'title'],
  validate(a, snap) {
    const { kind, id } = argsOf(a);
    if (!KINDS.includes(kind)) return fail(`kind must be one of ${KINDS.join(', ')}`);
    const max = kind === 'note' ? NOTE_TITLE_MAX : TITLE_MAX;
    const t = title(argsOf(a).title, Infinity);
    if (!t) return fail('title is required');
    if (t.length > max) return fail(`a ${kind} title can be at most ${max} characters`);
    const target = renameTarget(kind, id, snap);
    if (!target) return fail(`no ${kind} has id ${String(id ?? '').slice(0, 60)}`);
    if (String(target.title ?? '').trim() === t) return fail(`it is already called ${q(t)}`);
    return okArgs({ kind, id: target.id, title: t });
  },
  preview({ kind, id, title: t }, snap) {
    return { title: `Rename ${kind}`, lines: [['From', String(renameTarget(kind, id, snap)?.title ?? 'Untitled')], ['To', t]] };
  },
  async run({ kind, id, title: t }, ctx) {
    const from = renameTarget(kind, id, ctx.snapshot)?.title ?? 'Untitled';
    if (kind === 'note') { await ctx.api.renameNote(id, t); call(ctx.actions.patchNote, id, { title: t }); }
    else if (kind === 'notebook') { await ctx.api.renameNotebook(id, t); await call(ctx.actions.reloadTree); }
    else { await ctx.api.renameSubject(id, t); await call(ctx.actions.reloadTree); }
    const action = kind === 'note' ? { type: 'open_note', noteId: id, notebookId: findNote(ctx.snapshot, id)?.notebookId ?? null }
      : kind === 'notebook' ? { type: 'open_notebook', id } : { type: 'open_subject', id };
    return done(`Renamed ${kind} ${q(from)} to ${q(t)}.`, { chip: chip(`Renamed to ${q(t)}`, 'done', action) });
  },
});

tool({
  name: 'move_note', group: 'organise', confirm: true, required: ['noteId', 'notebookId'],
  validate(a, snap) {
    const e = needNote(snap, argsOf(a).noteId);
    if (e) return e;
    const n = findNote(snap, argsOf(a).noteId);
    const nb = findNotebook(snap, argsOf(a).notebookId);
    if (!nb) return fail(`no notebook has id ${String(argsOf(a).notebookId ?? '').slice(0, 60)}`);
    if (same(n.notebookId, nb.id)) return fail(`${q(n.title)} is already in ${q(nb.title)}`);
    return okArgs({ noteId: n.id, notebookId: nb.id });
  },
  preview({ noteId, notebookId }, snap) {
    const n = findNote(snap, noteId);
    return { title: 'Move note', lines: [['Note', String(n?.title ?? 'Untitled')], ['From', String(findNotebook(snap, n?.notebookId)?.title ?? 'No notebook')], ['To', String(findNotebook(snap, notebookId)?.title ?? '')]] };
  },
  async run({ noteId, notebookId }, ctx) {
    const n = findNote(ctx.snapshot, noteId);
    const nb = findNotebook(ctx.snapshot, notebookId);
    await ctx.api.moveNote(noteId, notebookId);
    await call(ctx.actions.refreshNotes);
    await call(ctx.actions.reloadTree);
    return done(`Moved ${q(n?.title)} to ${q(nb?.title)}.`, { chip: chip(`Moved ${q(n?.title)} to ${q(nb?.title)}`, 'done', { type: 'open_note', noteId, notebookId }) });
  },
});

tool({
  name: 'pin_note', group: 'organise', confirm: false, required: ['noteId', 'pinned'],
  validate(a, snap) {
    if (studyOff(snap)) return fail('pins are not available yet');
    const e = needNote(snap, argsOf(a).noteId);
    if (e) return e;
    const pinned = argsOf(a).pinned;
    if (pinned !== undefined && typeof pinned !== 'boolean') return fail('pinned must be true or false');
    return okArgs({ noteId: findNote(snap, argsOf(a).noteId).id, pinned: pinned !== false });
  },
  async run({ noteId, pinned }, ctx) {
    const n = findNote(ctx.snapshot, noteId);
    const action = { type: 'open_note', noteId, notebookId: n.notebookId ?? null };
    if ((n.pinned === true) === pinned) return done(`${q(n.title)} was already ${pinned ? 'pinned' : 'unpinned'}.`, { chip: chip(`${q(n.title)} already ${pinned ? 'pinned' : 'unpinned'}`, 'done', action) });
    await call(ctx.actions.togglePin, noteId, pinned);
    return done(`${pinned ? 'Pinned' : 'Unpinned'} ${q(n.title)}.`, { chip: chip(`${pinned ? 'Pinned' : 'Unpinned'} ${q(n.title)}`, 'done', action) });
  },
});

tool({
  name: 'trash_note', group: 'organise', confirm: true, required: ['noteId'],
  validate(a, snap) { const e = needNote(snap, argsOf(a).noteId); return e ?? okArgs({ noteId: findNote(snap, argsOf(a).noteId).id }); },
  preview({ noteId }, snap) {
    const n = findNote(snap, noteId);
    return { title: 'Move note to Trash', lines: [['Note', String(n?.title ?? 'Untitled')], ['Notebook', String(findNotebook(snap, n?.notebookId)?.title ?? 'No notebook')], ['Undo', 'Can be restored from Trash']] };
  },
  async run({ noteId }, ctx) {
    const n = findNote(ctx.snapshot, noteId);
    await call(ctx.actions.trash, noteId);
    return done(`Moved ${q(n?.title)} to Trash (it can be restored from there).`, { chip: chip(`Trashed ${q(n?.title)}`, 'done', { type: 'open_view', view: 'trash' }) });
  },
});

// study (review schedule and quizzes)

function reviewTool(name, apply) {
  tool({
    name, group: 'study', confirm: false, required: ['noteId'],
    validate(a, snap) {
      if (studyOff(snap)) return fail('the review schedule is not available yet');
      const e = needNote(snap, argsOf(a).noteId);
      if (e) return e;
      const out = { noteId: findNote(snap, argsOf(a).noteId).id };
      if (name === 'mark_reviewed') {
        if (findNote(snap, out.noteId).review_at == null) return fail('that note is not in the review list');
        out.hard = argsOf(a).hard === true;
      }
      return okArgs(out);
    },
    async run(args, ctx) {
      const n = findNote(ctx.snapshot, args.noteId);
      const text = await apply(n, args, ctx);
      return done(text, { chip: chip(text.replace(/\.$/, ''), 'done', { type: 'open_note', noteId: n.id, notebookId: n.notebookId ?? null }) });
    },
  });
}
reviewTool('add_to_review', async (n, _a, ctx) => {
  if (n.review_at != null) return `${q(n.title)} is already in the review list.`;
  await call(ctx.actions.addToReview, n.id);
  return `Added ${q(n.title)} to the review list.`;
});
reviewTool('mark_reviewed', async (n, { hard }, ctx) => {
  await call(ctx.actions.markReviewed, n, { hard });
  return `Marked ${q(n.title)} reviewed${hard ? ' (hard: back to the start)' : ''}.`;
});
reviewTool('remove_from_review', async (n, _a, ctx) => {
  if (n.review_at == null) return `${q(n.title)} was not in the review list.`;
  await call(ctx.actions.removeFromReview, n.id);
  return `Removed ${q(n.title)} from the review list.`;
});

tool({
  name: 'start_quiz', group: 'study', confirm: false, required: ['noteId'],
  validate(a, snap) { const e = needNote(snap, argsOf(a).noteId); return e ?? okArgs({ noteId: findNote(snap, argsOf(a).noteId).id }); },
  async run({ noteId }, ctx) {
    const n = findNote(ctx.snapshot, noteId);
    await call(ctx.actions.openNote, n.id, n.notebookId ?? null);
    const wait = typeof ctx.waitForNote === 'function' ? ctx.waitForNote : busWaitForNote;
    if (!(await wait(n.id))) return failed(`${q(n.title)} did not open, so there is no quiz.`, `Could not open ${q(n.title)} for a quiz`);
    const r = ctx.controller?.startQuiz?.();
    if (!r?.ok) return failed(`No quiz for ${q(n.title)}: ${String(r?.title ?? 'nothing to ask about')}`, `No quiz for ${q(n.title)}`);
    return done(`Started a quiz on ${q(n.title)}.`, { chip: chip(`Quiz on ${q(n.title)}`, 'done', { type: 'open_note', noteId: n.id, notebookId: n.notebookId ?? null }) });
  },
});

// organising: lists, bulk moves and copies, the trash
// Ids are checked against the snapshot (the trash against api.getTrash). Moving several things, moving a notebook, and
// making a container by moving things all wait for the student's OK. Nothing here deletes.

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_IDS = 20; // what the server lets the model send
const MAX_IDS_LOCAL = 50; // move_notes asked for directly (an intent)
const PREVIEW_ITEMS = 12;
const LIST_MAX = 15;
const DATA_MAX = 1500; // JSON of what a list sends back (all of it is clipped at 2000)
const DUP_GROUPS = 10;
const DUP_ITEMS = 5;
const FUZZY_MAX = 500; // one-typo duplicates are looked for up to this many items of a kind
const FUZZY_MIN = 5; // ...between titles at least this long ("OS" is not "DS")
const COPY_SUFFIX = ' (copy)';

const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const idOk = (v) => (typeof v === 'string' || typeof v === 'number') && ID_RE.test(String(v));
const idText = (v) => String(v ?? '').slice(0, 60);
const sameTitle = (a, b) => String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
const short = (t) => clip(String(t ?? 'Untitled'), 60);
const byRecent = (a, b) => (timeOf(b.updated_at) ?? 0) - (timeOf(a.updated_at) ?? 0);
const nbName = (snap, id) => findNotebook(snap, id)?.title ?? 'No notebook';
const subName = (snap, id) => findSubject(snap, id)?.title ?? 'No subject';
const noteRef = (n) => ({ id: n.id, title: short(n.title), notebookId: n.notebookId ?? null });
const ref = (x) => ({ id: x.id, title: short(x.title) });
const openNoteOf = (n) => ({ type: 'open_note', noteId: n.id, notebookId: n.notebookId ?? null });
const noteTitleOf = (n) => title(n.title, NOTE_TITLE_MAX) ?? 'Untitled';
const copyTitle = (t) => `${(title(t, NOTE_TITLE_MAX) ?? 'Untitled').slice(0, NOTE_TITLE_MAX - COPY_SUFFIX.length)}${COPY_SUFFIX}`;

// A list of ids, each resolved against `list` (duplicates dropped, order kept). → { ok, items } | fail
function resolveIds(raw, list, what, cap) {
  if (!Array.isArray(raw) || !raw.length) return fail(`${what}Ids must be a list of 1 to ${cap} ids`);
  if (raw.length > cap) return fail(`at most ${cap} ${what}s at a time`);
  const seen = new Set();
  const items = [];
  for (const id of raw) {
    if (!idOk(id)) return fail(`${what}Ids must hold ids`);
    if (seen.has(String(id))) continue;
    seen.add(String(id));
    const x = byId(list, id);
    if (!x) return fail(`no ${what} has id ${idText(id)}`);
    items.push(x);
  }
  return { ok: true, items };
}

// One confirm-card line per item: the first 12, then "+N more".
function itemLines(label, items, text) {
  const lines = items.slice(0, PREVIEW_ITEMS).map((x, i) => [i === 0 ? label : '', text(x)]);
  if (items.length > PREVIEW_ITEMS) lines.push(['', `+${items.length - PREVIEW_ITEMS} more`]);
  return lines;
}

// { key: list, ... } trimmed (the longest list first) until its JSON fits DATA_MAX.
function fitLists(obj, max = DATA_MAX) {
  const out = Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, [...v]]));
  const fits = () => JSON.stringify(out).length <= max;
  while (!fits()) {
    const longest = Object.keys(out).reduce((a, b) => (out[b].length > out[a].length ? b : a));
    if (!out[longest].length) break;
    out[longest].pop();
  }
  return out;
}

const listChip = (label, items) => chip(label, 'done', items.length === 1 ? openNoteOf(items[0]) : undefined);

// list_pinned / recent_notes / find_* (read-only)

tool({
  name: 'list_pinned', group: 'find', confirm: false, required: [],
  validate(_a, snap) { return studyOff(snap) ? fail('pins are not available yet') : okArgs({}); },
  async run(_args, ctx) {
    const all = lists(ctx.snapshot).notes.filter((n) => n.pinned === true).sort(byRecent);
    const { pinned } = fitLists({ pinned: all.slice(0, LIST_MAX).map(noteRef) });
    const summary = all.length ? `Pinned (${all.length}): ${titles(pinned)}.` : 'No notes are pinned.';
    return done(summary, { chip: listChip(all.length ? `${plural(all.length, 'pinned note')}` : 'Nothing pinned', pinned), data: { pinned, total: all.length } });
  },
});

tool({
  name: 'recent_notes', group: 'find', confirm: false, required: [],
  validate(a) {
    const { days, day } = argsOf(a);
    if (day != null && day !== 'today' && day !== 'yesterday') return fail('day must be today or yesterday');
    const n = days == null ? 7 : Math.trunc(Number(days));
    if (!Number.isFinite(n) || n < 1 || n > 30) return fail('days must be 1 to 30');
    return okArgs({ days: n, limit: limit(argsOf(a).limit, 10, 20), ...(day != null && { day }) });
  },
  async run({ days, limit: max, day }, ctx) {
    const now = nowOf(ctx);
    let from = now - days * DAY;
    let to = Infinity;
    if (day) { // the student's local calendar day
      const start = new Date(now);
      start.setHours(0, 0, 0, 0);
      if (day === 'yesterday') { to = start.getTime(); start.setDate(start.getDate() - 1); }
      from = start.getTime();
    }
    const all = lists(ctx.snapshot).notes.map((n) => ({ n, at: timeOf(n.updated_at) })).filter((x) => x.at != null && x.at >= from && x.at < to)
      .sort((a, b) => b.at - a.at).map((x) => x.n);
    const { notes } = fitLists({ notes: all.slice(0, max).map((n) => ({ ...noteRef(n), updated_at: n.updated_at })) });
    const span = day ?? `in the last ${plural(days, 'day')}`;
    const summary = all.length ? `${plural(all.length, 'note')} edited ${span}: ${titles(notes)}.` : `No notes edited ${span}.`;
    return done(summary, { chip: listChip(`Edited ${span}: ${all.length}`, notes), data: { notes, total: all.length } });
  },
});

// One trash list per agent run.
async function trashList(ctx) {
  if (isObj(ctx?.cache?.trash)) return ctx.cache.trash;
  const t = await ctx.api.getTrash();
  const out = { notebooks: listOf(t?.notebooks), notes: listOf(t?.notes) };
  if (ctx?.cache) ctx.cache.trash = out;
  return out;
}
const trashItems = (t) => [
  ...t.notes.map((n) => ({ kind: 'note', id: n.id, title: n.title ?? 'Untitled', notebookId: n.notebook_id ?? null, notebook: n.notebooks?.title ?? null, deletedAt: n.deleted_at ?? null })),
  ...t.notebooks.map((nb) => ({ kind: 'notebook', id: nb.id, title: nb.title ?? 'Untitled', noteCount: Number(nb.noteCount) || 0, deletedAt: nb.deleted_at ?? null })),
].sort((a, b) => (timeOf(b.deletedAt) ?? 0) - (timeOf(a.deletedAt) ?? 0));
const trashRef = (x) => ({ kind: x.kind, id: x.id, title: short(x.title), ...(x.notebook && { notebook: short(x.notebook) }) });
const trashText = (x) => `${q(x.title)} (${x.kind === 'note' ? `note${x.notebook ? ` from ${q(x.notebook)}` : ''}` : `notebook, ${plural(x.noteCount ?? 0, 'note')}`})`;

tool({
  name: 'list_trash', group: 'find', confirm: false, required: [],
  validate(a, snap) {
    if (studyOff(snap)) return fail('the trash is not available yet');
    const query = argsOf(a).query == null ? null : title(argsOf(a).query);
    return okArgs(query ? { query } : {});
  },
  async run({ query }, ctx) {
    let all = trashItems(await trashList(ctx));
    if (query) all = matchTitle(all, query);
    const { items } = fitLists({ items: all.slice(0, LIST_MAX).map(trashRef) });
    const what = query ? ` matching ${q(query)}` : '';
    const summary = all.length ? `In the trash${what} (${all.length}): ${all.slice(0, items.length).map(trashText).join(', ')}.` : `Nothing in the trash${what}.`;
    return done(summary, { chip: chip(`${all.length} in the trash${what}`, 'done', { type: 'open_view', view: 'trash' }), data: { items, total: all.length } });
  },
});

// Same normalised title within a kind; with a few hundred items, also one typo apart
// (titles of 5+ characters whose numbers agree: "Week 1" and "Week 2" are not the same).
function duplicateGroups(items) {
  const byKey = new Map();
  for (const x of items) {
    const k = norm(x.title);
    if (!k) continue;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(x);
  }
  const keys = [...byKey.keys()];
  const parent = keys.map((_, i) => i);
  const root = (i) => { while (parent[i] !== i) i = parent[i]; return i; };
  if (items.length <= FUZZY_MAX) {
    const digits = keys.map((k) => (k.match(/\d+/g) ?? []).join(' '));
    for (let i = 0; i < keys.length; i += 1) {
      if (keys[i].length < FUZZY_MIN) continue;
      for (let j = i + 1; j < keys.length; j += 1) {
        if (keys[j].length >= FUZZY_MIN && digits[i] === digits[j] && editDistance(keys[i], keys[j], 1) <= 1) parent[root(j)] = root(i);
      }
    }
  }
  const groups = new Map();
  keys.forEach((k, i) => { const r = root(i); groups.set(r, [...(groups.get(r) ?? []), ...byKey.get(k)]); });
  return [...groups.values()].filter((g) => g.length > 1);
}

tool({
  name: 'find_duplicates', group: 'find', confirm: false, required: [],
  validate() { return okArgs({}); },
  async run(_args, ctx) {
    const l = lists(ctx.snapshot);
    const all = [
      ...duplicateGroups(l.notes).map((g) => ({ kind: 'note', items: g.map((n) => ({ ...ref(n), notebook: short(nbName(ctx.snapshot, n.notebookId)) })) })),
      ...duplicateGroups(l.notebooks).map((g) => ({ kind: 'notebook', items: g.map((nb) => ({ ...ref(nb), subject: short(subName(ctx.snapshot, nb.subjectId)) })) })),
      ...duplicateGroups(l.subjects).map((g) => ({ kind: 'subject', items: g.map(ref) })),
    ].sort((a, b) => b.items.length - a.items.length);
    const { groups } = fitLists({ groups: all.slice(0, DUP_GROUPS).map((g) => ({ ...g, items: g.items.slice(0, DUP_ITEMS) })) });
    const summary = all.length
      ? `${plural(all.length, 'set')} of look-alike titles: ${groups.map((g) => `${g.kind}s ${q(g.items[0].title)} ×${g.items.length}`).join(', ')}.`
      : 'No duplicate titles found.';
    return done(summary, { chip: chip(all.length ? `${plural(all.length, 'possible duplicate set')}` : 'No duplicates'), data: { groups, total: all.length } });
  },
});

tool({
  name: 'find_empty', group: 'find', confirm: false, required: [],
  validate() { return okArgs({}); },
  async run(_args, ctx) {
    const l = lists(ctx.snapshot);
    let fill = ctx.cache?.fill instanceof Map ? ctx.cache.fill : null;
    if (!fill) {
      try { fill = await ctx.api.getNoteFill(); } catch { fill = null; }
      if (fill instanceof Map && ctx.cache) ctx.cache.fill = fill;
    }
    const checked = fill instanceof Map;
    const notes = checked ? l.notes.filter((n) => { const f = fill.get(String(n.id)); return !!f && !f.chars && !f.embeds && !f.hasBlocks; }) : [];
    const used = new Set(l.notes.map((n) => String(n.notebookId)));
    const notebooks = l.notebooks.filter((nb) => !used.has(String(nb.id)));
    const filled = new Set(l.notebooks.map((nb) => String(nb.subjectId)));
    const subjects = l.subjects.filter((s) => !filled.has(String(s.id)));
    const data = fitLists({ notes: notes.slice(0, LIST_MAX).map(noteRef), notebooks: notebooks.slice(0, LIST_MAX).map(ref), subjects: subjects.slice(0, LIST_MAX).map(ref) });
    const part = (list, shown, w) => (list.length ? `${plural(list.length, w)} (${titles(shown)})` : `no ${w}s`);
    const total = notes.length + notebooks.length + subjects.length;
    const summary = `Empty: ${part(notes, data.notes, 'note')}, ${part(notebooks, data.notebooks, 'notebook')}, ${part(subjects, data.subjects, 'subject')}.${checked ? '' : " (Couldn't check the notes' contents.)"}`;
    return done(summary, {
      chip: chip(total ? `${plural(total, 'empty item')}` : 'Nothing empty'),
      data: { ...data, counts: { notes: notes.length, notebooks: notebooks.length, subjects: subjects.length }, ...(!checked && { notesChecked: false }) },
    });
  },
});

// copy_notes / duplicate_note / group_into_new / move_notes / move_notebook / restore_from_trash

// Copy notes one at a time (a failure is reported, the rest carry on). → { copied: [{ id, title }], misses: [{ id, title, error }] }
async function copyEach(ctx, notes, notebookId, titleOf) {
  const copied = [];
  const misses = [];
  for (const n of notes) {
    const t = titleOf(n);
    try {
      const c = await ctx.api.copyNote(n.id, notebookId, t);
      if (!c?.id) throw new Error('no copy came back');
      copied.push({ id: c.id, title: t });
    } catch (err) {
      misses.push({ id: n.id, title: n.title ?? 'Untitled', error: errText(err) });
    }
  }
  return { copied, misses };
}
const canCopy = (ctx) => typeof ctx?.api?.copyNote === 'function';

// What a copy run says: how many, what failed; and what it made, for the rest of the run.
function copyReport({ copied, misses }, nb, lead = '') {
  const total = copied.length + misses.length;
  const where = q(nb.title);
  const failedText = misses.map((m) => `${q(m.title)} (${m.error})`).join(', ');
  const summary = !copied.length ? `${lead}Could not copy ${total === 1 ? q(misses[0]?.title) : `any of the ${total} notes`}: ${failedText}.`
    : misses.length ? `${lead}Copied ${copied.length} of ${total} to ${where}; failed: ${failedText}.`
      : `${lead}Copied ${plural(copied.length, 'note')} to ${where}.`;
  const chips = [
    ...(copied.length ? [chip(`Copied ${plural(copied.length, 'note')} to ${where}`, 'done', { type: 'open_notebook', id: nb.id })] : []),
    ...misses.slice(0, 3).map((m) => chip(`Could not copy ${q(m.title)}`, 'failed')),
  ];
  const data = fitLists({ copied: copied.map(ref), failed: misses.map(ref) });
  return {
    ok: copied.length > 0, summary: clip(summary, SUMMARY_MAX), chips, data: { ...data, notebookId: nb.id },
    created: copied.map((c) => ({ kind: 'note', id: c.id, title: c.title, notebookId: nb.id })),
  };
}

tool({
  name: 'copy_notes', group: 'organise', confirm: false, required: ['noteIds', 'notebookId'],
  validate(a, snap) {
    const r = resolveIds(argsOf(a).noteIds, lists(snap).notes, 'note', MAX_IDS);
    if (!r.ok) return r;
    const nb = findNotebook(snap, argsOf(a).notebookId);
    if (!nb) return fail(argsOf(a).notebookId == null ? 'notebookId is required' : `no notebook has id ${idText(argsOf(a).notebookId)}`);
    return okArgs({ noteIds: r.items.map((n) => n.id), notebookId: nb.id });
  },
  async run({ noteIds, notebookId }, ctx) {
    if (!canCopy(ctx)) return failed('Copying notes is not available.');
    const nb = findNotebook(ctx.snapshot, notebookId);
    const notes = noteIds.map((id) => findNote(ctx.snapshot, id)).filter(Boolean);
    // a copy next to its original is told apart by "(copy)"
    const res = await copyEach(ctx, notes, nb.id, (n) => (same(n.notebookId, nb.id) ? copyTitle(n.title) : noteTitleOf(n)));
    if (res.copied.length) await call(ctx.actions.reloadTree);
    return copyReport(res, nb);
  },
});

tool({
  name: 'duplicate_note', group: 'organise', confirm: false, required: ['noteId'],
  validate(a, snap) {
    const e = needNote(snap, argsOf(a).noteId);
    if (e) return e;
    const n = findNote(snap, argsOf(a).noteId);
    if (!findNotebook(snap, n.notebookId)) return fail(`${q(n.title)} is not in a notebook`);
    return okArgs({ noteId: n.id });
  },
  async run({ noteId }, ctx) {
    if (!canCopy(ctx)) return failed('Copying notes is not available.');
    const n = findNote(ctx.snapshot, noteId);
    const { copied, misses } = await copyEach(ctx, [n], n.notebookId, (x) => copyTitle(x.title));
    if (!copied.length) return failed(`Could not duplicate ${q(n.title)}: ${misses[0]?.error ?? 'unknown error'}.`, `Could not duplicate ${q(n.title)}`);
    const c = copied[0];
    await call(ctx.actions.reloadTree);
    return done(`Duplicated ${q(n.title)} as ${q(c.title)} (${c.id}).`, {
      chip: chip(`Duplicated as ${q(c.title)}`, 'done', { type: 'open_note', noteId: c.id, notebookId: n.notebookId }),
      data: { copy: ref(c) }, created: [{ kind: 'note', id: c.id, title: c.title, notebookId: n.notebookId }],
    });
  },
});

tool({
  name: 'move_notes', group: 'organise', confirm: true, required: ['noteIds', 'notebookId'],
  validate(a, snap, opts) {
    const r = resolveIds(argsOf(a).noteIds, lists(snap).notes, 'note', opts?.local ? MAX_IDS_LOCAL : MAX_IDS);
    if (!r.ok) return r;
    const nb = findNotebook(snap, argsOf(a).notebookId);
    if (!nb) return fail(argsOf(a).notebookId == null ? 'notebookId is required' : `no notebook has id ${idText(argsOf(a).notebookId)}`);
    const there = r.items.filter((n) => same(n.notebookId, nb.id));
    if (there.length) return fail(`${titles(there.slice(0, 3))} ${there.length === 1 ? 'is' : 'are'} already in ${q(nb.title)}`);
    return okArgs({ noteIds: r.items.map((n) => n.id), notebookId: nb.id });
  },
  preview({ noteIds, notebookId }, snap) {
    const notes = noteIds.map((id) => findNote(snap, id)).filter(Boolean);
    return {
      title: `Move ${plural(notes.length, 'note')}`,
      lines: [['To', nbName(snap, notebookId)], ...itemLines('Notes', notes, (n) => `${n.title ?? 'Untitled'} (from ${nbName(snap, n.notebookId)})`)],
    };
  },
  async run({ noteIds, notebookId }, ctx) {
    const nb = findNotebook(ctx.snapshot, notebookId);
    const moved = listOf(await ctx.api.moveNotes(noteIds, notebookId)).length;
    await call(ctx.actions.refreshNotes);
    await call(ctx.actions.reloadTree);
    if (!moved) return failed(`None of the ${plural(noteIds.length, 'note')} could be moved.`, 'Could not move the notes');
    const summary = moved === noteIds.length ? `Moved ${plural(moved, 'note')} to ${q(nb.title)}.` : `Moved ${moved} of ${noteIds.length} notes to ${q(nb.title)}; the rest could not be changed.`;
    return done(summary, { chip: chip(`Moved ${plural(moved, 'note')} to ${q(nb.title)}`, 'done', { type: 'open_notebook', id: nb.id }), data: { moved, notebookId: nb.id } });
  },
});

tool({
  name: 'move_notebook', group: 'organise', confirm: true, required: ['notebookId', 'subjectId'],
  validate(a, snap) {
    const nb = findNotebook(snap, argsOf(a).notebookId);
    if (!nb) return fail(`no notebook has id ${idText(argsOf(a).notebookId)}`);
    const s = findSubject(snap, argsOf(a).subjectId);
    if (!s) return fail(`no subject has id ${idText(argsOf(a).subjectId)}`);
    if (same(nb.subjectId, s.id)) return fail(`${q(nb.title)} is already in ${q(s.title)}`);
    const dup = lists(snap).notebooks.find((x) => !same(x.id, nb.id) && same(x.subjectId, s.id) && sameTitle(x.title, nb.title));
    if (dup) return fail(`${q(s.title)} already has a notebook named ${q(nb.title)} (${dup.id})`);
    return okArgs({ notebookId: nb.id, subjectId: s.id });
  },
  preview({ notebookId, subjectId }, snap) {
    const nb = findNotebook(snap, notebookId);
    const count = lists(snap).notes.filter((n) => same(n.notebookId, notebookId)).length;
    return { title: 'Move notebook', lines: [['Notebook', String(nb?.title ?? 'Untitled')], ['From', subName(snap, nb?.subjectId)], ['To', subName(snap, subjectId)], ['Notes', `${count} go with it`]] };
  },
  async run({ notebookId, subjectId }, ctx) {
    const nb = findNotebook(ctx.snapshot, notebookId);
    const s = findSubject(ctx.snapshot, subjectId);
    await ctx.api.moveNotebook(notebookId, subjectId);
    await call(ctx.actions.reloadTree);
    return done(`Moved notebook ${q(nb?.title)} to ${q(s?.title)}.`, { chip: chip(`Moved ${q(nb?.title)} to ${q(s?.title)}`, 'done', { type: 'open_notebook', id: notebookId }) });
  },
});

// A new notebook (notes copied or moved in, optionally in a new or existing
// subject) or a new subject (notebooks moved in). Asks first whenever it moves.
tool({
  name: 'group_into_new', group: 'organise', required: ['kind', 'title'],
  confirm: (a) => a?.kind === 'subject' || a?.mode === 'move',
  validate(a, snap) {
    const x = argsOf(a);
    const l = lists(snap);
    if (x.kind !== 'notebook' && x.kind !== 'subject') return fail('kind must be notebook or subject');
    const t = title(x.title);
    if (!t) return fail('title is required');
    if (x.kind === 'subject') {
      if (x.noteIds != null || x.subjectId != null || x.newSubjectTitle != null) return fail('a new subject takes notebookIds only');
      if (x.mode != null && x.mode !== 'move') return fail('notebooks are moved into a new subject, not copied');
      if (l.subjects.some((s) => sameTitle(s.title, t))) return fail(`a subject named ${q(t)} already exists`);
      const r = resolveIds(x.notebookIds, l.notebooks, 'notebook', MAX_IDS);
      if (!r.ok) return r;
      const twin = r.items.find((nb, i) => r.items.findIndex((y) => sameTitle(y.title, nb.title)) !== i);
      if (twin) return fail(`two of those notebooks are named ${q(twin.title)}`);
      return okArgs({ kind: 'subject', title: t, mode: 'move', notebookIds: r.items.map((nb) => nb.id) });
    }
    if (x.notebookIds != null) return fail('a new notebook takes noteIds, not notebookIds');
    const mode = x.mode ?? 'copy';
    if (mode !== 'copy' && mode !== 'move') return fail('mode must be copy or move');
    const r = resolveIds(x.noteIds, l.notes, 'note', MAX_IDS);
    if (!r.ok) return r;
    const out = { kind: 'notebook', title: t, mode, noteIds: r.items.map((n) => n.id) };
    const hasSubject = x.subjectId != null && x.subjectId !== '';
    const newSubject = x.newSubjectTitle == null ? null : title(x.newSubjectTitle);
    if (x.newSubjectTitle != null && !newSubject) return fail('newSubjectTitle is empty');
    if (hasSubject && newSubject) return fail('give subjectId or newSubjectTitle, not both');
    if (newSubject) {
      if (l.subjects.some((s) => sameTitle(s.title, newSubject))) return fail(`a subject named ${q(newSubject)} already exists`);
      out.newSubjectTitle = newSubject;
    } else {
      if (hasSubject) {
        const s = findSubject(snap, x.subjectId);
        if (!s) return fail(`no subject has id ${idText(x.subjectId)}`);
        out.subjectId = s.id;
      }
      const dup = l.notebooks.find((nb) => same(nb.subjectId ?? '', out.subjectId ?? '') && sameTitle(nb.title, t));
      if (dup) return fail(`a notebook named ${q(t)} already exists there (${dup.id})`);
    }
    return okArgs(out);
  },
  preview(a, snap) {
    if (a.kind === 'subject') {
      const nbs = a.notebookIds.map((id) => findNotebook(snap, id)).filter(Boolean);
      return {
        title: `New subject ${q(a.title)}`,
        lines: [['Does', `Moves ${plural(nbs.length, 'notebook')} (and their notes) into it`], ...itemLines('Notebooks', nbs, (nb) => `${nb.title ?? 'Untitled'} (from ${subName(snap, nb.subjectId)})`)],
      };
    }
    const notes = a.noteIds.map((id) => findNote(snap, id)).filter(Boolean);
    const where = a.newSubjectTitle ? `New subject ${q(a.newSubjectTitle)}` : subName(snap, a.subjectId);
    return {
      title: `New notebook ${q(a.title)}`,
      lines: [['Subject', where], ['Does', a.mode === 'move' ? 'Moves the notes out of their notebooks into it' : 'Copies the notes into it (the originals stay)'],
        ...itemLines('Notes', notes, (n) => `${n.title ?? 'Untitled'} (from ${nbName(snap, n.notebookId)})`)],
    };
  },
  async run(a, ctx) {
    const created = [];
    const partFailed = (summary) => ({ ...failed(summary), created });
    if (a.kind === 'subject') {
      if (typeof ctx.api.moveNotebooks !== 'function') return failed('Moving notebooks is not available.');
      const s = await ctx.api.createSubject(a.title);
      if (!s?.id) return failed(`Could not create subject ${q(a.title)}.`);
      created.push({ kind: 'subject', id: s.id, title: a.title });
      let moved;
      try { moved = listOf(await ctx.api.moveNotebooks(a.notebookIds, s.id)).length; } catch (err) {
        await call(ctx.actions.reloadTree);
        return partFailed(`Created subject ${q(a.title)}, but could not move the notebooks into it: ${errText(err)}.`);
      }
      await call(ctx.actions.reloadTree);
      const n = a.notebookIds.length;
      const summary = moved === n ? `Created subject ${q(a.title)} and moved ${plural(n, 'notebook')} into it.` : `Created subject ${q(a.title)}; moved ${moved} of ${n} notebooks into it.`;
      return done(summary, { chip: chip(`Created ${q(a.title)} with ${plural(moved, 'notebook')}`, 'done', { type: 'open_subject', id: s.id }), data: { subjectId: s.id, moved }, created });
    }

    if (a.mode === 'move' ? typeof ctx.api.moveNotes !== 'function' : !canCopy(ctx)) return failed(`${a.mode === 'move' ? 'Moving' : 'Copying'} notes is not available.`);
    let subjectId = a.subjectId ?? null;
    if (a.newSubjectTitle) {
      const s = await ctx.api.createSubject(a.newSubjectTitle);
      if (!s?.id) return failed(`Could not create subject ${q(a.newSubjectTitle)}.`);
      subjectId = s.id;
      created.push({ kind: 'subject', id: s.id, title: a.newSubjectTitle });
    }
    let nb = null;
    let why = 'no notebook came back';
    try { nb = await ctx.api.createNotebook(a.title, subjectId); } catch (err) { why = errText(err); }
    if (!nb?.id) {
      if (created.length) await call(ctx.actions.reloadTree);
      return partFailed(`Could not create notebook ${q(a.title)}: ${why}.${created.length ? ` (Subject ${q(a.newSubjectTitle)} was created.)` : ''}`);
    }
    created.push({ kind: 'notebook', id: nb.id, title: a.title, subjectId });
    const target = { id: nb.id, title: a.title };
    const lead = `Created notebook ${q(a.title)}${a.newSubjectTitle ? ` in new subject ${q(a.newSubjectTitle)}` : ''}. `;

    if (a.mode === 'move') {
      let moved;
      try { moved = listOf(await ctx.api.moveNotes(a.noteIds, nb.id)).length; } catch (err) {
        await call(ctx.actions.reloadTree);
        return partFailed(`${lead}Could not move the notes into it: ${errText(err)}.`);
      }
      await call(ctx.actions.refreshNotes);
      await call(ctx.actions.reloadTree);
      const n = a.noteIds.length;
      return done(`${lead}Moved ${moved === n ? plural(n, 'note') : `${moved} of ${n} notes`} into it.`, {
        chip: chip(`${q(a.title)}: moved ${plural(moved, 'note')} in`, 'done', { type: 'open_notebook', id: nb.id }), data: { notebookId: nb.id, moved }, created,
      });
    }

    const notes = a.noteIds.map((id) => findNote(ctx.snapshot, id)).filter(Boolean);
    const res = await copyEach(ctx, notes, nb.id, noteTitleOf);
    await call(ctx.actions.reloadTree);
    const report = copyReport(res, target, lead);
    // the new containers are there even if no copy made it
    const chips = res.copied.length ? report.chips : [chip(`Created notebook ${q(a.title)}`, 'done', { type: 'open_notebook', id: nb.id }), ...report.chips];
    return { ...report, ok: true, chips, created: [...created, ...report.created] };
  },
});

tool({
  name: 'restore_from_trash', group: 'organise', confirm: false, required: [],
  validate(a, snap) {
    if (studyOff(snap)) return fail('the trash is not available yet');
    const { kind, id } = argsOf(a);
    if (kind != null && kind !== 'note' && kind !== 'notebook') return fail('kind must be note or notebook');
    const k = kind != null ? { kind } : {};
    if (id != null && id !== '') return idOk(id) ? okArgs({ id: String(id), ...k }) : fail('id must be an id');
    const query = argsOf(a).query == null ? null : title(argsOf(a).query);
    return query ? okArgs({ query, ...k }) : fail('give the id or the title of what to restore');
  },
  async run({ id, query, kind }, ctx) {
    const items = trashItems(await trashList(ctx)).filter((x) => !kind || x.kind === kind);
    let target;
    if (id != null) {
      target = items.find((x) => same(x.id, id));
      if (!target) return failed(`Nothing in the trash has id ${idText(id)}.`, 'Not in the trash');
    } else {
      const hits = matchTitle(items, query);
      if (!hits.length) return failed(`Nothing in the trash matches ${q(query)}.`, `Nothing in the trash matches ${q(query)}`);
      if (hits.length > 1) { // never a guess: the list, with ids in data, to pick from
        const matches = hits.slice(0, 8).map(trashRef);
        return { ok: false, error: 'ambiguous', summary: clip(`Several things in the trash match ${q(query)}: ${hits.slice(0, 8).map(trashText).join(', ')}. Which one?`, SUMMARY_MAX), data: { matches } };
      }
      [target] = hits;
    }
    if (target.kind === 'note') await ctx.api.restoreNote(target.id);
    else await ctx.api.restoreNotebook(target.id, target.deletedAt);
    if (ctx.cache) delete ctx.cache.trash;
    await call(ctx.actions.reloadTree);
    await call(ctx.actions.refreshNotes);
    const isNote = target.kind === 'note';
    return done(`Restored ${target.kind} ${q(target.title)}${isNote ? '' : ` with ${plural(target.noteCount, 'note')}`}.`, {
      chip: chip(`Restored ${q(target.title)}`, 'done', isNote ? { type: 'open_note', noteId: target.id, notebookId: target.notebookId } : { type: 'open_notebook', id: target.id }),
      data: { restored: trashRef(target) },
      created: [isNote ? { kind: 'note', id: target.id, title: target.title, notebookId: target.notebookId } : { kind: 'notebook', id: target.id, title: target.title }],
    });
  },
});

// the registry

export const TOOLS = Object.freeze(Object.fromEntries(tools.map((t) => [t.name, t])));
export const TOOL_NAMES = Object.freeze(tools.map((t) => t.name));
export const getTool = (name) => (typeof name === 'string' && Object.hasOwn(TOOLS, name) ? TOOLS[name] : null);

/** Does this call wait for the student's OK? A confirm function that throws means yes. */
export function needsConfirm(t, args) {
  if (t?.confirm === true) return true;
  if (typeof t?.confirm !== 'function') return false;
  try { return t.confirm(args) !== false; } catch { return true; }
}

/** Validate without throwing. opts: { local } (see the top). → { ok: true, args } | { ok: false, error } */
export function validateTool(t, args, snapshot, opts = {}) {
  try {
    const v = t.validate(args, snapshot, { local: opts?.local === true });
    return v?.ok === true ? v : fail(typeof v?.error === 'string' ? v.error : 'invalid arguments');
  } catch (err) {
    return fail(`invalid arguments (${errText(err)})`);
  }
}

/** A tool's preview for the confirm card, never throwing. */
export function previewTool(t, args, snapshot) {
  try {
    const p = t.preview?.(args, snapshot);
    if (p && typeof p.title === 'string') return { title: p.title, lines: Array.isArray(p.lines) ? p.lines : [] };
  } catch { /* fall through */ }
  return { title: t.name.replace(/_/g, ' '), lines: [] };
}

/** Run a validated tool. Never throws; a failure comes back as { ok: false, summary, chip }. */
export async function runTool(t, args, ctx) {
  try {
    const r = await t.run(args, ctx);
    if (!r || typeof r !== 'object' || typeof r.summary !== 'string') return failed(`${t.name} gave no result.`);
    return r;
  } catch (err) {
    return failed(`${t.name.replace(/_/g, ' ')} failed: ${errText(err)}`, `Failed: ${t.name.replace(/_/g, ' ')}`);
  }
}

/** Do what a chip's action says. True when it was a known action and ran. Never throws. */
export function executeChipAction(action, actions) {
  if (!isObj(action) || !isObj(actions)) return false;
  try {
    switch (action.type) {
      case 'open_note':
        if (action.noteId == null || typeof actions.openNote !== 'function') return false;
        actions.openNote(action.noteId, action.notebookId ?? null);
        return true;
      case 'open_subject':
        if (action.id == null || typeof actions.openSubject !== 'function') return false;
        actions.openSubject(action.id);
        return true;
      case 'open_notebook':
        if (action.id == null || typeof actions.openNotebook !== 'function') return false;
        actions.openNotebook(action.id);
        return true;
      case 'open_view':
        if (!VIEWS.includes(action.view)) return false;
        if (action.view === 'home') { if (typeof actions.goHome !== 'function') return false; actions.goHome(); return true; }
        if (typeof actions.navigate !== 'function') return false;
        actions.navigate(action.view);
        return true;
      default:
        return false;
    }
  } catch (err) {
    console.error('tutor: a chip action failed', err);
    return false;
  }
}
