import { parseDocument, LineCounter } from 'yaml';

// GitHub Actions–style pipelines for the pipeline block: read the YAML,
// check it the way GitHub would (and explain what's wrong in plain words),
// work out which jobs run in which order, and evaluate `if:` / `${{ }}`
// expressions. Used by both the simulated run and the real one
// (pipelineRun.js).

const KNOWN_EVENTS = new Set(['push', 'pull_request', 'pull_request_target', 'workflow_dispatch', 'schedule', 'release', 'workflow_call', 'workflow_run', 'merge_group', 'issues', 'issue_comment', 'create', 'delete', 'deployment', 'page_build', 'repository_dispatch', 'registry_package', 'status', 'watch', 'fork', 'check_run', 'check_suite', 'discussion', 'label', 'milestone', 'project']);
const JOB_KEYS = new Set(['name', 'needs', 'runs-on', 'steps', 'if', 'env', 'strategy', 'services', 'container', 'outputs', 'permissions', 'timeout-minutes', 'continue-on-error', 'environment', 'concurrency', 'defaults', 'uses', 'with', 'secrets']);
const STEP_KEYS = new Set(['name', 'id', 'uses', 'run', 'with', 'env', 'if', 'continue-on-error', 'timeout-minutes', 'shell', 'working-directory']);
const RUNNERS = ['ubuntu-latest', 'ubuntu-24.04', 'ubuntu-22.04', 'windows-latest', 'windows-2025', 'windows-2022', 'macos-latest', 'macos-15', 'macos-14', 'macos-13', 'self-hosted'];

const YAML_HELP = {
  BAD_INDENT: 'The indentation is off here — YAML uses spaces to show what belongs inside what. Line this up with its neighbours.',
  TAB_AS_INDENT: 'YAML doesn’t allow tabs for indentation — use spaces.',
  DUPLICATE_KEY: 'This key appears twice at the same level — YAML keeps only one, so merge them.',
  MULTILINE_IMPLICIT_KEY: 'A key runs over more than one line — usually a missing ":" or an indentation slip just above.',
  BLOCK_AS_IMPLICIT_KEY: 'A key runs over more than one line — usually a missing ":" or an indentation slip just above.',
  BAD_SCALAR_START: 'A value can’t start with this character — wrap it in quotes.',
  MISSING_CHAR: 'Something’s missing here — often a closing quote or bracket.',
  UNEXPECTED_TOKEN: 'Unexpected text here — check the line for a stray character or a missing ":".',
};

const toList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/** Every key=value combination of a `strategy.matrix`, with include/exclude applied. */
export function expandMatrix(matrix) {
  if (!matrix || typeof matrix !== 'object') return [null];
  const axes = Object.entries(matrix).filter(([k, v]) => k !== 'include' && k !== 'exclude' && Array.isArray(v));
  let combos = [{}];
  for (const [key, values] of axes) combos = combos.flatMap((c) => values.map((v) => ({ ...c, [key]: v })));
  if (!axes.length) combos = [];
  const matches = (combo, partial) => Object.entries(partial).every(([k, v]) => combo[k] === v);
  for (const ex of toList(matrix.exclude)) if (ex && typeof ex === 'object') combos = combos.filter((c) => !matches(c, ex));
  for (const inc of toList(matrix.include)) {
    if (!inc || typeof inc !== 'object') continue;
    const target = combos.find((c) => Object.entries(inc).every(([k, v]) => !(k in c) || c[k] === v) && Object.keys(inc).some((k) => k in c));
    if (target) Object.assign(target, inc); else combos.push({ ...inc });
  }
  return combos.length ? combos.slice(0, 32) : [null];
}

export const comboLabel = (combo) => (combo ? Object.values(combo).join(', ') : '');

/**
 * Small pieces are fine: a lone step, a list of steps, one job, or jobs
 * without `on:` get the minimum workflow around them, so even
 * `run: echo hello` can run and show its output.
 * → { text (what to analyse), offset (lines added above yours), kind: null | 'step' | 'steps' | 'job' | 'jobs', wrapper (the added lines) }
 */
export function wrapPipelineSnippet(text) {
  const src = String(text || '');
  let parsed = null;
  try { const d = parseDocument(src); if (!d.errors.length) parsed = d.toJS(); } catch { /* full analysis reports it */ }
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const lines = src.replace(/\n+$/, '').split('\n');
  const indent = (n, first) => `${lines.map((l, i) => (i === 0 && first != null ? first : ' '.repeat(n)) + l).join('\n')}\n`;
  const wrap = (prefix, body, kind) => ({ text: prefix + body, offset: prefix.split('\n').length - 1, kind, wrapper: prefix });
  if (Array.isArray(parsed) && parsed.length && parsed.every(isObj)) return wrap('jobs:\n  job:\n    steps:\n', indent(6), 'steps');
  if (isObj(parsed) && !('jobs' in parsed)) {
    if ('run' in parsed || 'uses' in parsed) return wrap('jobs:\n  job:\n    steps:\n', indent(8, '      - '), 'step');
    if ('steps' in parsed || 'runs-on' in parsed) return wrap('jobs:\n  job:\n', indent(4), 'job');
    if (Object.values(parsed).some((v) => isObj(v) && ('steps' in v || 'runs-on' in v))) return wrap('jobs:\n', indent(2), 'jobs');
  }
  return { text: src, offset: 0, kind: null, wrapper: '' };
}

const PROJECT_WORK = /\b(npm|npx|yarn|pnpm|node|python3?|pytest|pip|make|mvn|gradle|go|cargo|cat|ls|test|build|lint)\b/;

/**
 * → { problems: [{ level: 'error'|'warning'|'info', line, message }], workflow, jobs: [...], levels: [[jobId]] }
 * snippet: true when wrapPipelineSnippet added the workflow around the text —
 * then a missing on:/runs-on: is assumed quietly, and a checkout is assumed
 * when the steps clearly need the project's files.
 * jobs: { id, name, line, runsOn, needs, if, env, combos, steps: [{ index, name, uses, run, with, env, if, continueOnError, workingDirectory, line }] }
 */
export function analyzePipeline(text, { snippet = false } = {}) {
  const problems = [];
  const lc = new LineCounter();
  const doc = parseDocument(String(text || ''), { lineCounter: lc, uniqueKeys: true, prettyErrors: true });
  const add = (level, line, message) => problems.push({ level, line, message });
  const lineOf = (...path) => {
    for (let p = path; p.length; p = p.slice(0, -1)) {
      const node = doc.getIn(p, true);
      if (node?.range) return lc.linePos(node.range[0]).line;
    }
    return 1;
  };
  // the line of a key itself (for "this key is unknown")
  const keyLine = (path, key) => {
    const parent = doc.getIn(path, true);
    const pair = parent?.items?.find((it) => (it.key?.value ?? it.key) === key);
    return pair?.key?.range ? lc.linePos(pair.key.range[0]).line : lineOf(...path);
  };

  const seen = new Set();
  for (const e of doc.errors) {
    const line = e.linePos?.[0]?.line ?? (e.pos ? lc.linePos(e.pos[0]).line : null);
    const message = YAML_HELP[e.code] || String(e.message).split('\n')[0].replace(/ at line \d+, column \d+:?$/, '');
    if (seen.has(`${line}:${message}`)) continue;
    seen.add(`${line}:${message}`);
    add('error', line, message);
  }
  if (doc.errors.length) return { problems, workflow: null, jobs: [], levels: [] };

  const wf = doc.toJS() || {};
  if (typeof wf !== 'object' || Array.isArray(wf)) {
    add('error', 1, 'A workflow is a set of keys — start with name:, on: and jobs:.');
    return { problems, workflow: null, jobs: [], levels: [] };
  }

  // triggers
  if (!('on' in wf) && !snippet) add('warning', 1, 'GitHub needs `on:` to know when to run this (e.g. `on: push`) — assuming push here so you can try it.');
  const events = typeof wf.on === 'string' ? [wf.on] : Array.isArray(wf.on) ? wf.on : wf.on && typeof wf.on === 'object' ? Object.keys(wf.on) : [];
  for (const ev of events) if (!KNOWN_EVENTS.has(ev)) add('warning', keyLine(['on'], ev) || lineOf('on'), `\`${ev}\` isn’t a GitHub event — did you mean push, pull_request or workflow_dispatch?`);
  if (wf.on?.schedule) for (const s of toList(wf.on.schedule)) if (!s?.cron) add('error', lineOf('on', 'schedule'), 'Each schedule entry needs a `cron:` string, e.g. `- cron: "0 6 * * 1"` (Mondays 06:00 UTC).');

  // jobs
  const jobs = [];
  if (!wf.jobs || typeof wf.jobs !== 'object' || Array.isArray(wf.jobs)) {
    add('error', lineOf('jobs'), 'Missing `jobs:` — a workflow needs at least one job, each with `runs-on:` and `steps:`.');
  } else {
    for (const [id, job] of Object.entries(wf.jobs)) {
      const jl = keyLine(['jobs'], id);
      if (!/^[A-Za-z_][\w-]*$/.test(id)) add('error', jl, `Job id \`${id}\` can only use letters, numbers, - and _, and must start with a letter or _.`);
      if (!job || typeof job !== 'object') { add('error', jl, `Job \`${id}\` is empty — give it \`runs-on:\` and \`steps:\`.`); continue; }
      for (const k of Object.keys(job)) if (!JOB_KEYS.has(k)) add('warning', keyLine(['jobs', id], k), `\`${k}\` isn’t a job setting GitHub knows${k === 'run' ? ' — did you mean to put it inside a step?' : '.'}`);
      const reusable = typeof job.uses === 'string';
      if (!reusable && !job['runs-on'] && !snippet) add('warning', jl, `GitHub needs \`runs-on:\` for job \`${id}\` — the machine it runs on. Assuming \`ubuntu-latest\` here.`);
      for (const label of toList(job['runs-on'])) {
        if (typeof label === 'string' && !label.includes('${{') && !RUNNERS.includes(label)) add('warning', lineOf('jobs', id, 'runs-on'), `\`${label}\` isn’t a GitHub-hosted runner — try ubuntu-latest, windows-latest or macos-latest.`);
      }
      const steps = [];
      if (!reusable) {
        if (!('steps' in job)) add('error', jl, `Job \`${id}\` has no \`steps:\` — list what it should do.`);
        else if (!Array.isArray(job.steps)) add('error', lineOf('jobs', id, 'steps'), '`steps:` must be a list — start each step with "- ".');
        else if (!job.steps.length) add('error', lineOf('jobs', id, 'steps'), `Job \`${id}\` has an empty \`steps:\` list.`);
        else {
          job.steps.forEach((st, i) => {
            const sl = lineOf('jobs', id, 'steps', i);
            if (!st || typeof st !== 'object') { add('error', sl, 'Each step needs `uses:` (an action) or `run:` (commands).'); return; }
            for (const k of Object.keys(st)) if (!STEP_KEYS.has(k)) add('warning', keyLine(['jobs', id, 'steps', i], k), `\`${k}\` isn’t a step setting${k === 'runs-on' || k === 'needs' ? ' — that belongs on the job' : ''}.`);
            if (st.uses && st.run) add('error', sl, 'A step can’t have both `uses:` and `run:` — split it into two steps.');
            else if (!st.uses && !st.run) add('error', sl, 'This step does nothing — give it `uses:` (an action) or `run:` (commands).');
            if (st.run && st.with) add('warning', lineOf('jobs', id, 'steps', i, 'with'), '`with:` only applies to `uses:` steps — for `run:` use `env:`.');
            if (typeof st.uses === 'string' && !/^(\.\/|docker:\/\/)/.test(st.uses) && !/@[\w.\-/]+$/.test(st.uses)) add('warning', lineOf('jobs', id, 'steps', i, 'uses'), `Pin a version: \`${st.uses}@v4\` (or a tag / commit) so the build can’t change under you.`);
            steps.push({
              index: i, line: sl, name: st.name || (st.uses ? `Run ${st.uses}` : `Run ${String(st.run).split('\n')[0]}`),
              uses: st.uses, run: st.run != null ? String(st.run) : undefined, with: st.with || {}, env: st.env || {}, if: st.if,
              continueOnError: st['continue-on-error'] === true, workingDirectory: st['working-directory'],
            });
          });
          const runs = steps.filter((s) => s.run);
          const checksOut = steps.some((s) => /actions\/checkout/.test(s.uses || ''));
          if (snippet && !checksOut && runs.some((s) => PROJECT_WORK.test(s.run))) {
            steps.unshift({ index: -1, line: null, name: 'Check out the project (assumed)', uses: 'actions/checkout@v4', with: {}, env: {}, assumed: true });
          } else if (runs.length && !checksOut && runs.some((s) => /\b(npm|yarn|pnpm|pip|pytest|python|node|make|mvn|gradle|go|cargo|docker)\b/.test(s.run))) {
            add('warning', jl, `Job \`${id}\` never runs \`actions/checkout\`, so your repository’s files won’t be there for \`${runs[0].run.split('\n')[0]}\`. Every job starts on a fresh machine.`);
          }
        }
      }
      jobs.push({
        id, line: jl, name: job.name || id, runsOn: toList(job['runs-on']).join(', ') || (reusable ? `reusable: ${job.uses}` : 'ubuntu-latest'),
        needs: toList(job.needs).map(String), if: job.if, env: job.env || {}, continueOnError: job['continue-on-error'] === true,
        combos: expandMatrix(job.strategy?.matrix), steps, reusable,
      });
    }
    // needs → existing jobs, no cycles
    const ids = new Set(jobs.map((j) => j.id));
    for (const j of jobs) for (const n of j.needs) if (!ids.has(n)) add('error', lineOf('jobs', j.id, 'needs'), `\`needs: ${n}\` — there’s no job called \`${n}\`${jobs.length ? ` (jobs: ${[...ids].join(', ')})` : ''}.`);
  }

  // order: each level runs after the one before (jobs in a level run side by side)
  const levels = [];
  const placed = new Set();
  let remaining = jobs.filter((j) => j.needs.every((n) => jobs.some((x) => x.id === n)));
  while (remaining.length) {
    const ready = remaining.filter((j) => j.needs.every((n) => placed.has(n)));
    if (!ready.length) {
      add('error', remaining[0].line, `These jobs wait on each other in a circle: ${remaining.map((j) => j.id).join(' → ')}. Remove one of the \`needs:\`.`);
      break;
    }
    levels.push(ready.map((j) => j.id));
    ready.forEach((j) => placed.add(j.id));
    remaining = remaining.filter((j) => !placed.has(j.id));
  }

  if (/\$\{\{\s*secrets\./.test(text)) add('info', lineOf('jobs'), 'Uses secrets — on GitHub, add them under Settings → Secrets and variables → Actions. Here they show as ***.');
  return { problems, workflow: wf, jobs, levels };
}

// ── expressions: ${{ github.ref == 'refs/heads/main' && success() }} ──

function tokenize(src) {
  const out = [];
  const re = /\s*(?:(\d+(?:\.\d+)?)|'((?:[^']|'')*)'|(==|!=|<=|>=|&&|\|\||[!<>().,[\]*])|([A-Za-z_][\w-]*))/y;
  let m;
  while (re.lastIndex < src.length && (m = re.exec(src))) {
    if (m[1] != null) out.push({ t: 'num', v: Number(m[1]) });
    else if (m[2] != null) out.push({ t: 'str', v: m[2].replace(/''/g, "'") });
    else if (m[3]) out.push({ t: 'op', v: m[3] });
    else out.push({ t: 'id', v: m[4] });
  }
  return out;
}

/** Evaluate a GitHub Actions expression against `ctx` ({ github, matrix, env, secrets, needs, runner, status }). */
export function evalExpression(source, ctx) {
  const src = String(source).trim().replace(/^\$\{\{([\s\S]*)\}\}$/, '$1');
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const eat = (v) => { if (toks[i]?.v === v) { i++; return true; } return false; };
  const truthy = (v) => !(v === false || v === 0 || v === '' || v == null);
  const loose = (v) => (typeof v === 'string' ? v.toLowerCase() : v);
  const fns = {
    success: () => ctx.status === 'success',
    failure: () => ctx.status === 'failure',
    always: () => true,
    cancelled: () => false,
    startswith: (a, b) => String(a ?? '').toLowerCase().startsWith(String(b ?? '').toLowerCase()),
    endswith: (a, b) => String(a ?? '').toLowerCase().endsWith(String(b ?? '').toLowerCase()),
    contains: (a, b) => (Array.isArray(a) ? a.map(loose).includes(loose(b)) : String(a ?? '').toLowerCase().includes(String(b ?? '').toLowerCase())),
    format: (f, ...args) => String(f).replace(/\{(\d+)\}/g, (_, n) => args[n] ?? ''),
    tojson: (v) => JSON.stringify(v, null, 2),
    fromjson: (v) => { try { return JSON.parse(v); } catch { return undefined; } },
    hashfiles: () => 'a1b2c3d4',
  };
  const primary = () => {
    const tk = toks[i++];
    if (!tk) return undefined;
    if (tk.t === 'num' || tk.t === 'str') return tk.v;
    if (tk.v === '(') { const v = or(); eat(')'); return v; }
    if (tk.v === '!') return !truthy(primary());
    if (tk.t === 'id') {
      if (tk.v === 'true') return true;
      if (tk.v === 'false') return false;
      if (tk.v === 'null') return null;
      if (peek()?.v === '(') {
        i++;
        const args = [];
        if (!eat(')')) { do { args.push(or()); } while (eat(',')); eat(')'); }
        const fn = fns[tk.v.toLowerCase()];
        return fn ? fn(...args) : undefined;
      }
      let v = ctx[tk.v];
      for (;;) {
        if (eat('.')) { const k = toks[i++]; v = k?.v === '*' ? v : v?.[k?.v]; }
        else if (eat('[')) { const k = or(); eat(']'); v = v?.[k]; }
        else break;
      }
      return v;
    }
    return undefined;
  };
  const cmp = () => {
    let a = primary();
    for (;;) {
      const op = peek()?.v;
      if (!['==', '!=', '<', '>', '<=', '>='].includes(op)) return a;
      i++;
      const b = primary();
      const [x, y] = [loose(a), loose(b)];
      a = op === '==' ? x == y : op === '!=' ? x != y : op === '<' ? x < y : op === '>' ? x > y : op === '<=' ? x <= y : x >= y;
    }
  };
  const and = () => { let a = cmp(); while (eat('&&')) { const b = cmp(); a = truthy(a) ? b : a; } return a; };
  const or = () => { let a = and(); while (eat('||')) { const b = and(); a = truthy(a) ? a : b; } return a; };
  try { return or(); } catch { return undefined; }
}

const truthy = (v) => !(v === false || v === 0 || v === '' || v == null);
const usesStatusFn = (cond) => /\b(success|failure|always|cancelled)\s*\(/.test(String(cond || ''));

/** Should a job/step with `if:` run? Default (no if) is "only if everything before succeeded". */
export function shouldRun(cond, ctx) {
  if (cond == null || cond === '') return ctx.status === 'success';
  const v = truthy(evalExpression(cond, ctx));
  return usesStatusFn(cond) ? v : v && ctx.status === 'success';
}

/** Replace every ${{ … }} in a string. */
export const interpolate = (s, ctx) => String(s ?? '').replace(/\$\{\{([\s\S]*?)\}\}/g, (_, e) => {
  const v = evalExpression(e, ctx);
  return v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v);
});

// ── triggers ──

const glob = (pattern, value) => new RegExp(`^${String(pattern).replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '§§').replace(/\*/g, '[^/]*').replace(/§§/g, '.*')}$`).test(value);

/** Would `on:` fire for this event and branch? → { runs, why } */
export function triggerMatches(on, event, branch) {
  if (on == null) return { runs: true, why: '' }; // no on: (a snippet) — run it
  const events = typeof on === 'string' ? { [on]: null } : Array.isArray(on) ? Object.fromEntries(on.map((e) => [e, null])) : on || {};
  if (!(event in events)) return { runs: false, why: `\`on:\` doesn’t include ${event}, so this workflow wouldn’t start.` };
  const filter = events[event] || {};
  const branches = filter.branches ? toList(filter.branches) : null;
  const ignore = filter['branches-ignore'] ? toList(filter['branches-ignore']) : null;
  if (branches && !branches.some((p) => glob(p, branch))) return { runs: false, why: `${event} only runs for branches ${branches.join(', ')} — not ${branch}.` };
  if (ignore && ignore.some((p) => glob(p, branch))) return { runs: false, why: `${event} ignores the branch ${branch}.` };
  return { runs: true, why: '' };
}

export function makeContext({ event = 'push', branch = 'main', combo = null, env = {} } = {}) {
  return {
    github: {
      event_name: event, ref: `refs/heads/${branch}`, ref_name: branch, head_ref: event === 'pull_request' ? branch : '', base_ref: event === 'pull_request' ? 'main' : '',
      sha: '4f2c9e1a7b3d5c8e9f0a1b2c3d4e5f6a7b8c9d0e', repository: 'you/project', repository_owner: 'you', actor: 'you', run_number: 42, run_id: 7012345678, workflow: 'CI', job: '',
    },
    matrix: combo || {},
    env,
    secrets: new Proxy({}, { get: () => '***' }),
    vars: {},
    runner: { os: 'Linux', arch: 'X64', temp: '/tmp' },
    needs: {},
    steps: {},
    status: 'success',
  };
}
