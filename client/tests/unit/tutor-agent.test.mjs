// The app agent loop (lib/tutor/agent.js) and its confirm gate, with the
// model faked: nothing here touches the network.
import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import * as bus from '../../src/lib/tutor/bus.js';
import { run, runLocal, MAX_TOOL_RUNS, LOOP_CAP_TEXT, LOCAL_HELP_TEXT, STOPPED_TEXT, buildAppContext, resultContent } from '../../src/lib/tutor/agent.js';
import { clampAgentBody, askAgent } from '../../src/lib/tutor/aiClient.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
const state = () => bus.getTutorState();

let snap; let calls; let app;
function setupApp() {
  snap = {
    view: 'home', activeNoteId: null, features: { study: true },
    subjects: [{ id: 's1', title: 'CS' }],
    notebooks: [{ id: 'nb1', title: 'DSA', subjectId: 's1' }, { id: 'nb2', title: 'Systems', subjectId: 's1' }],
    notes: [{ id: 'n1', title: 'Stacks', notebookId: 'nb1', pinned: false, review_at: null }, { id: 'n4', title: 'Paging', notebookId: 'nb2', review_at: '2026-11-01T00:00:00Z' }],
  };
  calls = [];
  const rec = (name, fn) => (...a) => { calls.push([name, ...a]); return fn?.(...a); };
  const actions = {
    openNote: rec('openNote', (id) => { bus.registerTutorNote({ noteId: id, getDoc: () => null }); }),
    trash: rec('trash', (id) => { snap = { ...snap, notes: snap.notes.filter((n) => n.id !== id) }; }),
    navigate: rec('navigate'), goHome: rec('goHome'), reloadTree: rec('reloadTree'), refreshNotes: rec('refreshNotes'),
  };
  const api = { renameNote: rec('renameNote') };
  bus.registerTutorApp({ getSnapshot: () => snap, actions });
  bus.openTutor();
  app = { api };
}

// A fake model: answers in order; the bodies it was sent are kept (copied).
function model(...answers) {
  const bodies = [];
  const fn = async (body) => {
    bodies.push(structuredClone(body));
    const a = answers.length > 1 ? answers.shift() : answers[0];
    return typeof a === 'function' ? a(body) : a;
  };
  fn.bodies = bodies;
  return fn;
}
const toolCall = (name, args, id = `c${Math.random().toString(36).slice(2, 8)}`) => ({ ok: true, type: 'tool_call', call: { id, name, args }, model: 'm' });
const say = (text) => ({ ok: true, type: 'message', text, model: 'm', fallback: false, quota: { remainingRequests: 3 } });
const deps = (askAgent, extra = {}) => ({ askAgent, getTutorApp: bus.getTutorApp, controller: { startQuiz: () => ({ ok: true }) }, api: app.api, isConnected: async () => true, ...extra });
async function pendingConfirm() {
  for (let i = 0; i < 100; i += 1) { if (state().agent.pendingConfirm) return state().agent.pendingConfirm; await tick(); }
  throw new Error('no confirm came');
}
const card = () => state().messages.find((m) => m.kind === 'confirm');
const lastTool = (body) => JSON.parse(body.messages.at(-1).content);

beforeEach(() => { bus.__resetTutorForTests(); setupApp(); });

describe('the confirm gate', () => {
  test('a confirm tool never runs before confirmAgent(true); then it runs once and the result goes back', async () => {
    const args = { noteId: 'n1' };
    const ask = model(toolCall('trash_note', args, 'call_1'), say('Moved it to Trash.'));
    const p = run('trash my stacks note', deps(ask));
    const pc = await pendingConfirm();
    await tick();
    assert.deepEqual(calls, [], 'nothing ran while waiting');
    assert.deepEqual([pc.tool, card().status, card().confirmId], ['trash_note', 'pending', pc.id]);
    assert.equal(state().messages.some((m) => m.pending), false, 'the card took the place of "Thinking…"');
    assert.equal(bus.confirmAgent('wrong-id', true), false);
    assert.equal(bus.confirmAgent(pc.id, true), true);
    const r = await p;
    assert.deepEqual(calls, [['trash', 'n1']]);
    assert.equal(card().status, 'approved');
    assert.deepEqual([r.ok, r.toolRuns], [true, 1]);
    const second = ask.bodies[1];
    assert.deepEqual(second.messages.slice(-2).map((m) => m.role), ['assistant', 'tool']);
    assert.deepEqual(second.messages.at(-2).tool_calls, [{ id: 'call_1', name: 'trash_note', args }], 'the call is echoed exactly');
    assert.equal(second.messages.at(-1).tool_call_id, 'call_1');
    assert.equal(lastTool(second).ok, true);
    assert.equal(state().messages.at(-1).text, 'Moved it to Trash.');
    assert.equal(state().agent.running, false);
  });

  test('declining: nothing runs, the card says declined, and { ok: false, declined: true } goes back', async () => {
    const ask = model(toolCall('trash_note', { noteId: 'n1' }), say('Okay, I left it.'));
    const p = run('trash stacks', deps(ask));
    bus.confirmAgent((await pendingConfirm()).id, false);
    await p;
    assert.deepEqual(calls, []);
    assert.equal(card().status, 'declined');
    assert.deepEqual([lastTool(ask.bodies[1]).ok, lastTool(ask.bodies[1]).declined], [false, true]);
  });

  test('Stop and closing the panel decline the confirm and end the run (no more model calls)', async () => {
    for (const end of [bus.stopAgent, bus.closeTutor]) {
      bus.openTutor();
      const ask = model(toolCall('rename', { kind: 'note', id: 'n1', title: 'LIFO' }), say('never'));
      const p = run('rename stacks to LIFO', deps(ask));
      await pendingConfirm();
      end();
      const r = await p;
      assert.equal(r.stopped, true);
      assert.equal(ask.bodies.length, 1, 'the declined result is not sent after a stop');
      assert.deepEqual(calls, []);
      assert.equal(state().messages.filter((m) => m.kind === 'confirm').at(-1).status, 'declined');
      assert.deepEqual([state().agent.running, state().agent.pendingConfirm], [false, null]);
    }
  });

  test('an unanswered confirm times out as declined and the run carries on', async () => {
    const ask = model(toolCall('trash_note', { noteId: 'n1' }), say('No answer, so I left it.'));
    const r = await run('trash stacks', deps(ask, { confirmTimeoutMs: 10 }));
    assert.equal(card().status, 'declined');
    assert.equal(card().reason, 'timeout');
    assert.equal(lastTool(ask.bodies[1]).declined, true);
    assert.deepEqual([r.ok, calls], [true, []]);
  });

  test('a target gone by the time of the OK: the card expires, nothing runs, target_missing goes back', async () => {
    const ask = model(toolCall('move_note', { noteId: 'n1', notebookId: 'nb2' }), say('It was gone.'));
    const p = run('move stacks to systems', deps(ask));
    const pc = await pendingConfirm();
    snap = { ...snap, notes: snap.notes.filter((n) => n.id !== 'n1') }; // deleted in another tab
    bus.confirmAgent(pc.id, true);
    await p;
    assert.equal(card().status, 'expired');
    assert.deepEqual(calls, []);
    assert.equal(lastTool(ask.bodies[1]).error, 'target_missing');
  });

  test('runLocal (intents) goes through the same gate', async () => {
    const p = runLocal({ tool: 'trash_note', args: { noteId: 'n1' } }, deps(null));
    const pc = await pendingConfirm();
    assert.deepEqual(calls, []);
    bus.confirmAgent(pc.id, true);
    const r = await p;
    assert.deepEqual([r.ok, calls], [true, [['trash', 'n1']]]);
    assert.equal(state().messages.at(-1).kind, 'actions');
  });
});

describe('the loop', () => {
  test('ids the model made up are refused and the error goes back; nothing runs', async () => {
    const ask = model(toolCall('open_note', { noteId: 'n-ghost' }), say('Let me search instead.'));
    await run('open my ghost note', deps(ask));
    assert.deepEqual(calls, []);
    const back = lastTool(ask.bodies[1]);
    assert.equal(back.ok, false);
    assert.match(back.error, /no note has id/);
    assert.equal(state().messages.some((m) => m.pending), false, 'no "Thinking…" left behind');
  });

  test('at most 4 tool runs a turn, then the loop-cap message', async () => {
    const ask = model(() => toolCall('list_due', {}));
    const r = await run('loop forever', deps(ask));
    assert.equal(r.toolRuns, MAX_TOOL_RUNS);
    assert.deepEqual(ask.bodies.map((b) => b.step), [0, 1, 2, 3, 4]);
    assert.ok(ask.bodies.every((b) => b.messages.length <= 12 && ['user', 'tool'].includes(b.messages.at(-1).role)));
    assert.equal(state().messages.at(-1).text, LOOP_CAP_TEXT);
    assert.equal(state().messages.filter((m) => m.kind === 'actions').length, 4);
  });

  test('open_note switching notes mid-run does not end the run', async () => {
    const ask = model(toolCall('open_note', { noteId: 'n4' }), say('Opened Paging.'));
    const seq = state().seq;
    const r = await run('open paging', deps(ask));
    assert.equal(state().noteId, 'n4');
    assert.ok(state().seq > seq, 'the note switch bumped seq');
    assert.deepEqual([r.ok, r.text], [true, 'Opened Paging.']);
    assert.equal(ask.bodies[1].appContext.view, 'home');
  });

  test('Stop while the model is thinking aborts the request and says Stopped', async () => {
    let seen;
    const ask = model((body) => new Promise((resolve) => { seen = body; resolve.later = resolve; ask.resolve = resolve; }));
    const p = run('do something', { ...deps(async (b, opts) => { opts.signal.addEventListener('abort', () => ask.resolve?.({ ok: false, code: 'offline', error: 'aborted' })); return ask(b); }) });
    await tick(); await tick();
    assert.ok(seen);
    bus.stopAgent();
    const r = await p;
    assert.equal(r.stopped, true);
    assert.equal(state().messages.at(-1).text, STOPPED_TEXT);
  });

  test('without the AI: the list of what works offline', async () => {
    const ask = model(say('unused'));
    await run('what can you do', deps(ask, { isConnected: async () => false }));
    assert.equal(ask.bodies.length, 0);
    assert.equal(state().messages.at(-1).text, LOCAL_HELP_TEXT);
    await run('make me a study plan for graphs', deps(ask, { isConnected: async () => false }));
    assert.equal(state().messages.at(-1).text, LOCAL_HELP_TEXT);
    assert.equal(calls.length, 0);
    // the AI going away mid-conversation (step 0) falls back the same way
    await run('hello', deps(model({ ok: false, code: 'not_connected' })));
    assert.equal(state().messages.at(-1).text, LOCAL_HELP_TEXT);
    assert.equal(state().session.ai.connected, false);
  });

  test('a rate limit is recorded and the next run does not ask', async () => {
    let now = 1_000_000;
    const ask = model({ ok: false, code: 'rate_limited', retryAfterSec: 12 });
    await run('hi', deps(ask, { now: () => now }));
    assert.match(state().messages.at(-1).text, /12s/);
    now += 1000;
    await run('hi again', deps(ask, { now: () => now }));
    assert.equal(ask.bodies.length, 1);
  });

  test('the app context respects the server caps and drops ids it would refuse', () => {
    const many = Array.from({ length: 80 }, (_, i) => ({ id: `nb${i}`, title: 'x'.repeat(300) }));
    const ctx = buildAppContext({ ...snap, notebooks: [...many, { id: 'bad id!', title: 'b' }], activeNoteId: 'n1' });
    assert.equal(ctx.notebooks.length, 60);
    assert.ok(ctx.notebooks.every((nb) => nb.title.length <= 200 && /^[A-Za-z0-9_-]+$/.test(nb.id)));
    assert.deepEqual(ctx.note, { id: 'n1', title: 'Stacks' });
    assert.deepEqual(ctx.due, [{ id: 'n4', title: 'Paging', dueAt: '2026-11-01T00:00:00Z' }]);
    assert.ok(resultContent({ ok: true, summary: 's', data: { big: 'x'.repeat(5000) } }).length <= 2000);
  });
});

describe('organising through the agent', () => {
  const orgApi = (over = {}) => ({
    ...app.api,
    createNotebook: async (t) => ({ id: 'nbNew', title: t }),
    copyNote: async (id, nb, t) => { calls.push(['copyNote', id, nb]); if (id === 'n4') throw new Error('copy failed'); return { id: `c-${id}`, title: t }; },
    moveNotes: async (ids, nb) => { calls.push(['moveNotes', ids, nb]); return ids.map((id) => ({ id })); },
    ...over,
  });

  test('group_into_new asks only when it moves; the gate re-checks after the OK', async () => {
    // copy: no card, it just runs
    let ask = model(toolCall('group_into_new', { kind: 'notebook', title: 'Trees', noteIds: ['n1'] }), say('Done.'));
    await run('copy stacks into a new notebook Trees', deps(ask, { api: orgApi() }));
    assert.equal(card(), undefined);
    assert.deepEqual(calls.filter((c) => c[0] === 'copyNote'), [['copyNote', 'n1', 'nbNew']]);
    // move: a card listing the notes; a note gone by the OK expires it and nothing runs
    calls.length = 0;
    ask = model(toolCall('group_into_new', { kind: 'notebook', title: 'Trees 2', mode: 'move', noteIds: ['n1', 'n4'] }), say('It changed.'));
    const p = run('move stacks and paging into a new notebook Trees 2', deps(ask, { api: orgApi() }));
    const pc = await pendingConfirm();
    assert.match(JSON.stringify(card().preview.lines), /Stacks \(from DSA\).*Paging \(from Systems\)/);
    snap = { ...snap, notes: snap.notes.filter((n) => n.id !== 'n4') };
    bus.confirmAgent(pc.id, true);
    await p;
    assert.equal(card().status, 'expired');
    assert.deepEqual(calls, []);
  });

  test('a partial copy shows one chip per outcome, and what it made is usable later in the run', async () => {
    const ask = model(toolCall('copy_notes', { noteIds: ['n1', 'n4'], notebookId: 'nb2' }), toolCall('open_note', { noteId: 'c-n1' }), say('Copied one.'));
    const r = await run('copy stacks and paging to systems', deps(ask, { api: orgApi() }));
    const chips = state().messages.filter((m) => m.kind === 'actions');
    assert.deepEqual(chips[0].chips.map((c) => c.status), ['done', 'failed']);
    assert.equal(lastTool(ask.bodies[1]).ok, true);
    assert.equal(lastTool(ask.bodies[2]).ok, true, 'the copy (in created) resolves for open_note');
    assert.equal(JSON.stringify(ask.bodies[1].messages.at(-1)).includes('"created"'), false, 'created is not sent back');
    assert.deepEqual([r.ok, r.toolRuns], [true, 2]);
  });

  test('move_notes takes up to 50 ids only when asked for directly', async () => {
    snap = { ...snap, notes: Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, title: `Note ${i}`, notebookId: 'nb1' })) };
    const args = { noteIds: snap.notes.map((n) => n.id), notebookId: 'nb2' };
    const ask = model(toolCall('move_notes', args), say('Too many.'));
    await run('move them all', deps(ask, { api: orgApi() }));
    assert.match(lastTool(ask.bodies[1]).error, /at most 20/);
    const p = runLocal({ tool: 'move_notes', args }, deps(null, { api: orgApi() }));
    const pc = await pendingConfirm();
    assert.equal(card().preview.lines.at(-1)[1], '+18 more');
    bus.confirmAgent(pc.id, true);
    const r = await p;
    assert.deepEqual([r.ok, calls.slice(-2).map((c) => c[0])], [true, ['refreshNotes', 'reloadTree']]);
    assert.equal(calls.find((c) => c[0] === 'moveNotes')[1].length, 30);
  });
});

describe('aiClient.askAgent', () => {
  test('clampAgentBody keeps calls paired with results and ends on a user or tool message', () => {
    const call = (id) => ({ role: 'assistant', content: '', tool_calls: [{ id, name: 'list_due', args: { limit: 2 } }] });
    const res = (id) => ({ role: 'tool', tool_call_id: id, name: 'list_due', content: '{}' });
    const body = clampAgentBody({
      step: 9,
      messages: [res('orphan'), { role: 'user', content: 'hi' }, call('a'), res('a'), call('b'), { role: 'user', content: 'again' }, { role: 'assistant', content: 'trailing' }],
    });
    assert.equal(body.step, 4);
    assert.deepEqual(body.messages.map((m) => m.role), ['user', 'assistant', 'tool', 'user']);
    assert.deepEqual(body.messages[1].tool_calls[0].args, { limit: 2 });
  });

  test('parses tool calls and messages, passing fallback and quota through; bad shapes are upstream', async () => {
    const reply = (b) => async () => ({ ok: true, status: 200, json: async () => b });
    const opts = (b) => ({ fetchImpl: reply(b), getToken: () => 't' });
    let r = await askAgent({ step: 0, messages: [{ role: 'user', content: 'x' }] }, opts({ ok: true, type: 'tool_call', call: { id: 'call_1', name: 'list_due', args: {} }, model: 'm', fallback: true, quota: { a: 1 } }));
    assert.deepEqual(r, { ok: true, type: 'tool_call', call: { id: 'call_1', name: 'list_due', args: {} }, model: 'm', fallback: true, quota: { a: 1 } });
    r = await askAgent({}, opts({ ok: true, type: 'message', text: 'hi' }));
    assert.deepEqual([r.ok, r.type, r.text], [true, 'message', 'hi']);
    r = await askAgent({}, opts({ ok: true, type: 'tool_call', call: { id: 'bad id', name: 'x', args: {} } }));
    assert.deepEqual([r.ok, r.code], [false, 'upstream']);
    r = await askAgent({}, { fetchImpl: async () => { throw new Error('down'); }, getToken: () => 't' });
    assert.deepEqual([r.ok, r.code], [false, 'offline']);
  });
});
