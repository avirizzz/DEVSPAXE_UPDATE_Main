// A small POSIX-style shell, for running the little scripts students write
// in Dockerfile RUN/CMD lines, pipeline `run:` steps and container commands.
// The browser sandbox's own shell can't do loops or `if`, and lacks grep,
// seq, sleep… — exactly what a first "for i in 1 2 3" needs.
//
// Supports: variables and $VAR / ${VAR} / ${VAR:-default}, '…' and "…",
// ; && || | & newlines, > >> < 2>&1 redirects, for / while / until / if,
// { …; }, [ ] / test / [[ ]], $(( math )), $( command ), globs, # comments,
// and common commands (echo printf cat ls pwd cd mkdir touch rm cp mv head
// tail wc grep sort uniq tr seq sleep env printenv export date whoami
// hostname basename dirname true false exit test sed awk cut tee find xargs
// ln id uname expr exec source…), scripts with $1 "$@" (./run.sh a b, or
// #!/usr/bin/env node). Anything else (node, npm, python3…) is handed to
// the host via `spawn`.
//
// const sh = createShell({ fs, spawn, env, cwd, root, commands });
// const code = await sh.run(script, { onOutput })
//   fs:    { readFile(path) → string, writeFile(path, text), readdir(path) → [{ name, dir }], mkdir(path), rm(path, {recursive}), stat(path) → { dir } | null }
//   spawn: (cmd, args, { cwd, env, stdin, onOutput }) → Promise<exit code> (127 if not found)
//   root:  where "/" lives on the host fs (for a container's filesystem), default ""
//   commands: names `spawn` can run, for `which` / `command -v`

import { awkProgram } from './miniawk';
import { sedProgram } from './minised';

const MAX_STEPS = 20_000;        // loop iterations, so `while true` can't hang the page
const MAX_OUTPUT = 200_000;
const MAX_SLEEP_MS = 2_000;      // a single `sleep` really waits, up to this

class ExitError extends Error { constructor(code) { super('exit'); this.code = code; } }
class BreakError extends Error { constructor(kind, n = 1) { super(kind); this.kind = kind; this.n = n; } }
class ReturnError extends Error { constructor(code) { super('return'); this.code = code; } }

// ── tokens ──────────────────────────────────────────────────────────────────

// A word is a list of parts: { t: 'lit'|'sq'|'dq'|'var'|'arith'|'cmd', v }
function tokenize(input) {
  let src = input;
  const toks = [];
  let i = 0;
  let word = null;
  const push = () => { if (word) { toks.push({ type: 'word', parts: word }); word = null; } };
  const lit = (s) => { word ||= []; const last = word[word.length - 1]; if (last?.t === 'lit') last.v += s; else word.push({ t: 'lit', v: s }); };
  const dq = (s) => { const last = word[word.length - 1]; if (last?.t === 'dq') last.v += s; else word.push({ t: 'dq', v: s }); };
  const readVar = (q) => { // at '$'
    const c = src[i + 1];
    if (c === '(' && src[i + 2] === '(') {
      let depth = 2, j = i + 3;
      for (; j < src.length && depth; j++) { if (src[j] === '(') depth++; else if (src[j] === ')') depth--; }
      (word ||= []).push({ t: 'arith', v: src.slice(i + 3, j - 2), q });
      i = j; return;
    }
    if (c === '(') {
      let depth = 1, j = i + 2;
      for (; j < src.length && depth; j++) { if (src[j] === '(') depth++; else if (src[j] === ')') depth--; }
      (word ||= []).push({ t: 'cmd', v: src.slice(i + 2, j - 1), q });
      i = j; return;
    }
    if (c === '{') {
      const j = src.indexOf('}', i);
      (word ||= []).push({ t: 'var', v: src.slice(i + 2, j), q, braced: true });
      i = j + 1; return;
    }
    const m = src.slice(i + 1).match(/^([A-Za-z_]\w*|[0-9?#@*$!])/);
    if (m) { (word ||= []).push({ t: 'var', v: m[1], q }); i += 1 + m[1].length; return; }
    lit('$'); i++;
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '\\' && src[i + 1] === '\n') { i += 2; continue; }
    if (c === '#' && !word) { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === ' ' || c === '\t') { push(); i++; continue; }
    if (c === '\n') { push(); toks.push({ type: 'op', v: '\n' }); i++; continue; }
    if (c === "'") { const j = src.indexOf("'", i + 1); (word ||= []).push({ t: 'sq', v: src.slice(i + 1, j < 0 ? src.length : j) }); i = j < 0 ? src.length : j + 1; continue; }
    if (c === '"') {
      i++;
      (word ||= []).push({ t: 'dq', v: '' });
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\' && /["\\$`\n]/.test(src[i + 1])) { dq(src[i + 1]); i += 2; }
        else if (src[i] === '$') readVar(true);
        else { dq(src[i]); i++; }
      }
      i++; continue;
    }
    if (c === '\\') { (word ||= []).push({ t: 'sq', v: src[i + 1] ?? '' }); i += 2; continue; } // escaped: literal, never a glob
    if (c === '$') { readVar(false); continue; }
    // here-document: cat <<EOF … EOF (quoted delimiter = no expansion)
    const hd = src.slice(i).match(/^<<(-?)\s*(['"]?)([A-Za-z_]\w*)\2/);
    if (hd) {
      push();
      const lineEnd = src.indexOf('\n', i);
      const rest = lineEnd < 0 ? '' : src.slice(lineEnd + 1);
      const bodyLines = [];
      let consumed = 0;
      let found = false;
      for (const line of rest.split('\n')) {
        consumed += line.length + 1;
        if ((hd[1] ? line.trim() : line) === hd[3]) { found = true; break; }
        bodyLines.push(hd[1] ? line.replace(/^\t+/, '') : line);
      }
      toks.push({ type: 'op', v: '<<', body: `${bodyLines.join('\n')}\n`, quoted: !!hd[2] });
      // the rest of the command line stays; the body lines are skipped
      const tail = lineEnd < 0 ? '' : src.slice(i + hd[0].length, lineEnd);
      src = `${src.slice(0, i)}${' '.repeat(hd[0].length)}${tail}\n${found ? rest.slice(consumed) : ''}`;
      i += hd[0].length;
      continue;
    }
    let op = src.slice(i).match(/^(&&|\|\||;;|2>&1|>>|2>|[;|&<>(){}])/);
    if (op && op[1].startsWith('2') && word) op = null; // a2>f is the word "a2", then >
    if (op && !(op[1] === '{' || op[1] === '}') ) { push(); toks.push({ type: 'op', v: op[1] }); i += op[1].length; continue; }
    if (op && (op[1] === '{' || op[1] === '}') && !word && (src[i + 1] === undefined || /[\s;]/.test(src[i + 1]) || op[1] === '}')) { push(); toks.push({ type: 'op', v: op[1] }); i++; continue; }
    lit(c); i++;
  }
  push();
  return toks;
}

const plain = (tok) => tok?.type === 'word' && tok.parts.every((p) => p.t === 'lit') ? tok.parts.map((p) => p.v).join('') : null;

// ── parser ──────────────────────────────────────────────────────────────────

function parse(src) {
  const toks = tokenize(src);
  let i = 0;
  const peek = () => toks[i];
  const isOp = (v) => toks[i]?.type === 'op' && toks[i].v === v;
  const isWord = (w) => plain(toks[i]) === w;
  const skipNl = () => { while (isOp('\n') || isOp(';')) i++; };
  const expectWord = (w) => { skipNl(); if (!isWord(w)) throw new SyntaxError(`expected "${w}"${toks[i] ? ` near "${plain(toks[i]) ?? toks[i].v}"` : ' before the end'}`); i++; };
  const RESERVED = new Set(['do', 'done', 'then', 'fi', 'elif', 'else', 'esac', '}']);

  function list(stop = []) {
    const items = [];
    for (;;) {
      skipNl();
      if (i >= toks.length || stop.some((w) => isWord(w) || isOp(w))) break;
      const p = andOr();
      items.push(p);
      if (isOp('&')) { p.background = true; i++; }
    }
    return { type: 'list', items };
  }
  function andOr() {
    let left = pipeline();
    while (isOp('&&') || isOp('||')) {
      const op = toks[i++].v;
      skipNl();
      left = { type: op === '&&' ? 'and' : 'or', left, right: pipeline() };
    }
    return left;
  }
  function pipeline() {
    let negate = false;
    if (isWord('!')) { negate = true; i++; }
    const cmds = [command()];
    while (isOp('|')) { i++; skipNl(); cmds.push(command()); }
    return { type: 'pipeline', cmds, negate };
  }
  function redirects(node) {
    for (;;) {
      if (isOp('<<')) { const t = toks[i++]; node.redir.push({ op: '<<', body: t.body, quoted: t.quoted }); }
      else if (isOp('>') || isOp('>>') || isOp('<') || isOp('2>')) { const op = toks[i++].v; node.redir.push({ op, target: toks[i++] }); }
      else if (isOp('2>&1')) { i++; node.redir.push({ op: '2>&1' }); }
      else break;
    }
    return node;
  }
  function command() {
    const w = plain(peek());
    // functions: greet() { …; }  ·  function greet { …; }
    if (w === 'function' && toks[i + 1]?.type === 'word') {
      i++;
      const name = plain(toks[i++]);
      if (isOp('(') && toks[i + 1]?.type === 'op' && toks[i + 1].v === ')') i += 2;
      skipNl();
      return { type: 'funcdef', name, body: command() };
    }
    if (w && /^[A-Za-z_][\w-]*$/.test(w) && toks[i + 1]?.type === 'op' && toks[i + 1].v === '(' && toks[i + 2]?.type === 'op' && toks[i + 2].v === ')') {
      i += 3;
      skipNl();
      if (i >= toks.length) throw new SyntaxError('expected a function body before the end');
      return { type: 'funcdef', name: w, body: command() };
    }
    // case $x in a|b) …;; *) …;; esac
    if (w === 'case') {
      i++;
      const word = toks[i++];
      expectWord('in');
      const arms = [];
      for (;;) {
        skipNl();
        if (isWord('esac')) { i++; break; }
        if (i >= toks.length) throw new SyntaxError('expected "esac" before the end');
        if (isOp('(')) i++;
        const pats = [];
        for (;;) {
          const t = toks[i];
          if (!t || t.type !== 'word') throw new SyntaxError('expected a pattern like  start)  in case');
          pats.push(t);
          i++;
          if (isOp('|')) { i++; continue; }
          if (isOp(')')) { i++; break; }
          throw new SyntaxError('expected ")" after a case pattern');
        }
        const body = list([';;', 'esac']);
        if (isOp(';;')) i++;
        arms.push({ pats, body });
      }
      return redirects({ type: 'case', word, arms, redir: [] });
    }
    if (w === 'for') {
      i++;
      const name = plain(toks[i++]);
      const items = [];
      let hasIn = false;
      if (isWord('in')) { hasIn = true; i++; while (toks[i]?.type === 'word') items.push(toks[i++]); }
      expectWord('do');
      const body = list(['done']);
      expectWord('done');
      return redirects({ type: 'for', name, items, hasIn, body, redir: [] });
    }
    if (w === 'while' || w === 'until') {
      i++;
      const cond = list(['do']);
      expectWord('do');
      const body = list(['done']);
      expectWord('done');
      return redirects({ type: 'while', until: w === 'until', cond, body, redir: [] });
    }
    if (w === 'if') {
      i++;
      const branches = [];
      let cond = list(['then']);
      expectWord('then');
      let body = list(['elif', 'else', 'fi']);
      branches.push({ cond, body });
      let elseBody = null;
      for (;;) {
        skipNl();
        if (isWord('elif')) { i++; cond = list(['then']); expectWord('then'); body = list(['elif', 'else', 'fi']); branches.push({ cond, body }); }
        else if (isWord('else')) { i++; elseBody = list(['fi']); }
        else break;
      }
      expectWord('fi');
      return redirects({ type: 'if', branches, elseBody, redir: [] });
    }
    if (isOp('{')) { i++; const body = list(['}']); skipNl(); if (isOp('}')) i++; else throw new SyntaxError('expected "}"'); return redirects({ type: 'group', body, redir: [] }); }
    if (isOp('(')) { i++; const body = list([')']); skipNl(); if (isOp(')')) i++; else throw new SyntaxError('expected ")"'); return redirects({ type: 'group', body, subshell: true, redir: [] }); }
    // simple command
    const node = { type: 'simple', assigns: [], words: [], redir: [] };
    for (;;) {
      const t = peek();
      if (!t) break;
      if (t.type === 'op') {
        if (['>', '>>', '<', '<<', '2>', '2>&1'].includes(t.v)) { redirects(node); continue; }
        break;
      }
      const p = plain(t);
      if (!node.words.length && p != null && RESERVED.has(p)) break;
      if (!node.words.length && t.parts[0]?.t === 'lit' && /^[A-Za-z_]\w*=/.test(t.parts[0].v)) {
        const eq = t.parts[0].v.indexOf('=');
        node.assigns.push({ name: t.parts[0].v.slice(0, eq), value: { type: 'word', parts: [{ t: 'lit', v: t.parts[0].v.slice(eq + 1) }, ...t.parts.slice(1)] } });
        i++; continue;
      }
      node.words.push(t); i++;
    }
    if (!node.words.length && !node.assigns.length && !node.redir.length) {
      const t = peek();
      throw new SyntaxError(t ? `unexpected "${plain(t) ?? t.v}"` : 'unexpected end of script');
    }
    return node;
  }
  const tree = list();
  if (i < toks.length) throw new SyntaxError(`unexpected "${plain(toks[i]) ?? toks[i].v}"`);
  return tree;
}

// ── arithmetic: $(( i + 1 )), $(( n % 2 == 0 )) ─────────────────────────────

function arith(expr, getVar, setVar) {
  const toks = expr.match(/\d+|[A-Za-z_]\w*|\+\+|--|\*\*|<=|>=|==|!=|&&|\|\||<<|>>|[-+*/%()<>!=?:]/g) || [];
  let i = 0;
  const num = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : 0; };
  const prim = () => {
    const t = toks[i++];
    if (t === '(') { const v = ternary(); i++; return v; }
    if (t === '-') return -prim();
    if (t === '+') return prim();
    if (t === '!') return prim() ? 0 : 1;
    if (t === '++' || t === '--') { const n = toks[i++]; const v = num(getVar(n)) + (t === '++' ? 1 : -1); setVar(n, String(v)); return v; }
    if (/^\d/.test(t)) return Number(t);
    if (/^[A-Za-z_]/.test(t)) {
      if (toks[i] === '++' || toks[i] === '--') { const old = num(getVar(t)); setVar(t, String(old + (toks[i] === '++' ? 1 : -1))); i++; return old; }
      if (toks[i] === '=' && toks[i + 1] !== '=') { i++; const v = ternary(); setVar(t, String(v)); return v; }
      return num(getVar(t));
    }
    return 0;
  };
  const pow = () => { const a = prim(); if (toks[i] === '**') { i++; return a ** pow(); } return a; };
  const mul = () => { let a = pow(); while (['*', '/', '%'].includes(toks[i])) { const op = toks[i++]; const b = pow(); if (op !== '*' && b === 0) throw new Error('division by 0'); a = op === '*' ? a * b : op === '/' ? Math.trunc(a / b) : a % b; } return a; };
  const add = () => { let a = mul(); while (toks[i] === '+' || toks[i] === '-') { const op = toks[i++]; const b = mul(); a = op === '+' ? a + b : a - b; } return a; };
  const cmp = () => { let a = add(); while (['<', '>', '<=', '>='].includes(toks[i])) { const op = toks[i++]; const b = add(); a = +(op === '<' ? a < b : op === '>' ? a > b : op === '<=' ? a <= b : a >= b); } return a; };
  const eq = () => { let a = cmp(); while (toks[i] === '==' || toks[i] === '!=') { const op = toks[i++]; const b = cmp(); a = +(op === '==' ? a === b : a !== b); } return a; };
  const and = () => { let a = eq(); while (toks[i] === '&&') { i++; const b = eq(); a = +(!!a && !!b); } return a; };
  const or = () => { let a = and(); while (toks[i] === '||') { i++; const b = and(); a = +(!!a || !!b); } return a; };
  const ternary = () => { const c = or(); if (toks[i] === '?') { i++; const a = ternary(); i++; const b = ternary(); return c ? a : b; } return c; };
  return ternary();
}

// ── the shell ───────────────────────────────────────────────────────────────

const globToRe = (g) => new RegExp(`^${g.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`);

export function createShell({ fs, spawn, env = {}, cwd = '/', root = '', user = 'root', hostname = 'sandbox', signal, commands = [], builtins = {}, input = null, maxSteps = MAX_STEPS, maxOutput = MAX_OUTPUT, maxSleepMs = MAX_SLEEP_MS } = {}) {
  const vars = { HOME: user === 'root' ? '/root' : `/home/${user}`, PATH: '/usr/local/bin:/usr/bin:/bin', USER: user, HOSTNAME: hostname, PWD: cwd, ...env };
  let dir = cwd;
  let status = 0;
  let steps = 0;
  let topWrite = null; // output that goes straight to the screen (a terminal), not into a pipe or file
  let errexit = false; // set -e: stop at the first failing command (GitHub runs `run:` steps this way)
  let inCondition = 0;
  let outLen = 0;
  let positional = []; // $1 $2 … inside a script run with arguments
  const funcs = {}; // name → body
  const aliases = {}; // name → text
  const frames = []; // per function call: variables made local, with their outer values
  const expanding = new Set(); // aliases being expanded (an alias can use a command of the same name)
  let depth = 0;
  let arg0 = 'sh';

  // "/" inside the shell is `root` on the host fs
  const norm = (p) => {
    const parts = [];
    for (const seg of p.split('/')) { if (!seg || seg === '.') continue; if (seg === '..') parts.pop(); else parts.push(seg); }
    return `/${parts.join('/')}`;
  };
  const abs = (p) => norm(String(p).startsWith('/') ? p : `${dir}/${p}`);
  const host = (p) => `${root}${abs(p)}`.replace(/\/+$/, '') || '/';

  // every so often let the page breathe, so a long loop can be stopped (Ctrl+C) and doesn't freeze it
  const tick = async () => {
    if (signal?.aborted) throw new ExitError(130);
    if (++steps > maxSteps) throw new Error(`stopped after ${maxSteps.toLocaleString()} steps — is there an endless loop?`);
    if (steps % 500 === 0) { await new Promise((r) => setTimeout(r, 0)); if (signal?.aborted) throw new ExitError(130); }
  };

  async function expandWord(word, { split = true, glob = true } = {}) {
    // → array of fields
    // ~ and ~/x at the start of a word: your home folder
    if (word.parts[0]?.t === 'lit' && /^~(\/|$)/.test(word.parts[0].v)) word = { ...word, parts: [{ t: 'sq', v: vars.HOME || '/' }, { t: 'lit', v: word.parts[0].v.slice(1) }, ...word.parts.slice(1)] };
    let fields = [''];
    let quotedAny = false;
    let globbable = false;
    const appendText = (text, quoted) => {
      if (quoted || !split) { fields[fields.length - 1] += text; return; }
      const pieces = text.split(/[ \t\n]+/);
      pieces.forEach((piece, k) => { if (k > 0) fields.push(''); fields[fields.length - 1] += piece; });
    };
    for (const p of word.parts) {
      if (p.t === 'lit') { fields[fields.length - 1] += p.v; if (/[*?]/.test(p.v)) globbable = true; }
      else if (p.t === 'sq' || p.t === 'dq') { quotedAny = true; fields[fields.length - 1] += p.v; }
      else if (p.t === 'var' && p.v === '@' && p.q && !p.braced) {
        // "$@": every argument stays its own word
        quotedAny = true;
        if (!positional.length && word.parts.length === 1) return [];
        positional.forEach((a, k) => { if (k > 0) fields.push(''); fields[fields.length - 1] += a; });
      }
      else if (p.t === 'var') appendText(getParam(p), p.q);
      else if (p.t === 'arith') { const inner = await expandString(p.v); fields[fields.length - 1] += String(arith(inner, (n) => vars[n] ?? '0', (n, v) => { vars[n] = v; })); }
      else if (p.t === 'cmd') { let out = ''; await runList(parseOrThrow(p.v), { write: (s) => { out += s; } }); appendText(out.replace(/\n+$/, ''), p.q); }
      if (p.q) quotedAny = true;
    }
    if (split && !quotedAny) fields = fields.filter((f) => f !== ''); // an unquoted empty $VAR vanishes
    if (glob && globbable && !quotedAny && fields.length === 1) {
      const pattern = fields[0];
      const slash = pattern.lastIndexOf('/');
      const base = slash >= 0 ? pattern.slice(0, slash) || '/' : '.';
      const re = globToRe(slash >= 0 ? pattern.slice(slash + 1) : pattern);
      try {
        const names = (await fs.readdir(host(base))).map((e) => e.name).filter((n) => re.test(n) && !n.startsWith('.')).sort();
        if (names.length) return names.map((n) => (slash >= 0 ? `${pattern.slice(0, slash + 1)}${n}` : n));
      } catch { /* no such dir: keep the pattern */ }
    }
    return fields;
  }
  async function expandString(s) { return (await expandWord({ parts: tokenize(`"${s.replace(/"/g, '\\"')}"`)[0]?.parts || [] }, { split: false, glob: false })).join(''); }
  async function expandOne(word) { return (await expandWord(word, { split: false, glob: false })).join(''); }

  const lookup = (name) => (/^\d+$/.test(name) ? (name === '0' ? arg0 : positional[Number(name) - 1]) : vars[name]);
  function getParam(p) {
    let name = p.v;
    if (p.braced) {
      const m = name.match(/^([A-Za-z_]\w*|\d+|#)(?:(:?[-=+?])(.*))?$/);
      if (m && m[1] === '#' ) return String(positional.length);
      if (m) {
        const v = lookup(m[1]);
        const empty = v == null || (m[2]?.startsWith(':') && v === '');
        if (m[2]?.endsWith('-')) return empty ? m[3] : v;
        if (m[2]?.endsWith('=')) { if (empty) vars[m[1]] = m[3]; return vars[m[1]]; }
        if (m[2]?.endsWith('+')) return empty ? '' : m[3];
        name = m[1];
      }
      const len = name.match(/^#([A-Za-z_]\w*)$/);
      if (len) return String((vars[len[1]] ?? '').length);
    }
    if (name === '?') return String(status);
    if (name === '$') return '1';
    if (name === '#') return String(positional.length);
    if (name === '@' || name === '*') return positional.join(' ');
    return lookup(name) ?? '';
  }

  const parseOrThrow = (src) => parse(src);

  // ── commands ──
  const B = {}; // builtins: async (args, io) → exit code
  const out = (io, s) => { if (outLen > maxOutput) return; outLen += s.length; io.write(s); };
  const err = (io, s) => { outLen += s.length; (io.writeErr || io.write)(s); };
  // stdin: piped/redirected text, or (in a terminal) what you type until Ctrl+D
  const stdinOf = async (io) => (io.stdin !== undefined ? io.stdin : input ? input.all() : '');
  const readIn = async (io, files) => {
    if (!files.length) return stdinOf(io);
    let text = '';
    for (const f of files) {
      try { text += await fs.readFile(host(f)); } catch { throw Object.assign(new Error(`${f}: No such file or directory`), { code: 1 }); }
    }
    return text;
  };
  const lines = (text) => { const l = text.split('\n'); if (l[l.length - 1] === '') l.pop(); return l; };
  const flags = (args, known) => { const f = {}; const rest = []; for (const a of args) { if (/^-[A-Za-z0-9]+$/.test(a) && [...a.slice(1)].every((c) => known.includes(c))) [...a.slice(1)].forEach((c) => { f[c] = true; }); else rest.push(a); } return [f, rest]; };

  B.echo = async (args, io) => {
    let n = false, e = false;
    while (/^-[ne]+$/.test(args[0] || '')) { if (args[0].includes('n')) n = true; if (args[0].includes('e')) e = true; args = args.slice(1); }
    let s = args.join(' ');
    if (e) s = s.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    out(io, n ? s : `${s}\n`); return 0;
  };
  B.printf = async (args, io) => {
    let [fmt, ...rest] = args;
    if (fmt == null) return 0;
    fmt = fmt.replace(/\\n/g, '\n').replace(/\\t/g, '\t');
    let s = '';
    do {
      let used = 0;
      s += fmt.replace(/%(-?)(\d*)(?:\.(\d+))?([sdif%])/g, (_, left, width, prec, conv) => {
        if (conv === '%') return '%';
        const a = rest[used++] ?? '';
        let v = conv === 's' ? a : conv === 'f' ? Number(a || 0).toFixed(prec ? Number(prec) : 6) : String(Math.trunc(Number(a || 0)));
        if (width) v = left ? v.padEnd(Number(width)) : v.padStart(Number(width));
        return v;
      });
      rest = rest.slice(used);
      if (!used) break;
    } while (rest.length);
    out(io, s); return 0;
  };
  B.pwd = async (_, io) => { out(io, `${dir}\n`); return 0; };
  B.cd = async (args, io) => {
    if (args[0] === '-' && vars.OLDPWD) { out(io, `${vars.OLDPWD}\n`); args = [vars.OLDPWD]; }
    const target = abs(args[0] || vars.HOME);
    const st = await fs.stat(host(target)).catch(() => null);
    if (!st?.dir) { err(io, `cd: ${args[0]}: No such file or directory\n`); return 1; }
    vars.OLDPWD = dir; dir = target; vars.PWD = dir; return 0;
  };
  B.export = async (args) => { for (const a of args) { const eq = a.indexOf('='); if (eq > 0) vars[a.slice(0, eq)] = a.slice(eq + 1); } return 0; };
  B.true = async () => 0;
  B.set = async (args) => { for (const a of args) { if (a === '-e') errexit = true; else if (a === '+e') errexit = false; } return 0; };
  B.chmod = B.chown = B.chgrp = async () => 0; // no permissions in the sandbox — accepted so scripts carry on
  B[':'] = async () => 0;
  B.false = async () => 1;
  B.exit = async (args) => { throw new ExitError(args[0] != null ? Number(args[0]) || 0 : status); };
  B.break = async (args) => { throw new BreakError('break', Number(args[0]) || 1); };
  B.continue = async (args) => { throw new BreakError('continue', Number(args[0]) || 1); };
  B.sleep = async (args) => {
    const end = Date.now() + Math.min(maxSleepMs, (parseFloat(args[0]) || 0) * 1000);
    while (Date.now() < end) { await new Promise((r) => setTimeout(r, Math.min(100, end - Date.now()))); if (signal?.aborted) throw new ExitError(130); }
    return 0;
  };
  B.seq = async (args, io) => {
    const n = args.map(Number);
    const [first, inc, last] = n.length === 1 ? [1, 1, n[0]] : n.length === 2 ? [n[0], 1, n[1]] : n;
    let s = '';
    for (let v = first, k = 0; inc > 0 ? v <= last : v >= last; v += inc, k++) { if (k > 100000) break; s += `${v}\n`; }
    out(io, s); return 0;
  };
  B.date = async (args, io) => { out(io, `${args[0] === '+%s' ? Math.floor(Date.now() / 1000) : new Date().toUTCString()}\n`); return 0; };
  B.whoami = async (_, io) => { out(io, `${vars.USER}\n`); return 0; };
  B.hostname = async (_, io) => { out(io, `${vars.HOSTNAME}\n`); return 0; };
  B.env = async (args, io) => {
    if (args.length) {
      const extra = {};
      let k = 0;
      for (; k < args.length && /^[A-Za-z_]\w*=/.test(args[k]); k++) { const eq = args[k].indexOf('='); extra[args[k].slice(0, eq)] = args[k].slice(eq + 1); }
      if (k < args.length) { const saved = { ...vars }; Object.assign(vars, extra); try { return await exec(args.slice(k), io); } finally { Object.keys(vars).forEach((key) => delete vars[key]); Object.assign(vars, saved); } }
    }
    out(io, Object.entries(vars).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'); return 0;
  };
  B.printenv = async (args, io) => { if (!args.length) return B.env([], io); const v = vars[args[0]]; if (v == null) return 1; out(io, `${v}\n`); return 0; };
  B.basename = async (args, io) => { const b = (args[0] || '').replace(/\/+$/, '').split('/').pop(); out(io, `${args[1] && b !== args[1] && b.endsWith(args[1]) ? b.slice(0, -args[1].length) : b}\n`); return 0; };
  B.dirname = async (args, io) => { const p = (args[0] || '').replace(/\/+$/, ''); out(io, `${p.includes('/') ? p.slice(0, p.lastIndexOf('/')) || '/' : '.'}\n`); return 0; };
  B.cat = async (args, io) => { try { out(io, await readIn(io, args.filter((a) => a !== '-'))); return 0; } catch (e) { err(io, `cat: ${e.message}\n`); return 1; } };
  B.ls = async (args, io) => {
    const [f, paths] = flags(args, 'laA1F');
    const targets = paths.length ? paths : ['.'];
    let code = 0;
    for (const t of targets) {
      const st = await fs.stat(host(t)).catch(() => null);
      if (!st) { err(io, `ls: ${t}: No such file or directory\n`); code = 1; continue; }
      if (!st.dir) { out(io, `${t}\n`); continue; }
      const entries = (await fs.readdir(host(t))).filter((e) => f.a || f.A || !e.name.startsWith('.')).sort((a, b) => a.name.localeCompare(b.name));
      if (targets.length > 1) out(io, `${t}:\n`);
      out(io, f.l ? entries.map((e) => `${e.dir ? 'd' : '-'}rw-r--r--  ${e.name}${e.dir && f.F ? '/' : ''}`).join('\n') + (entries.length ? '\n' : '') : entries.length ? `${entries.map((e) => e.name + (e.dir && f.F ? '/' : '')).join(f['1'] ? '\n' : '  ')}\n` : '');
    }
    return code;
  };
  B.mkdir = async (args) => { const [, paths] = flags(args, 'p'); for (const p of paths) await fs.mkdir(host(p)); return 0; };
  B.touch = async (args) => { for (const p of args) { const st = await fs.stat(host(p)).catch(() => null); if (!st) await fs.writeFile(host(p), ''); } return 0; };
  B.rm = async (args, io) => {
    const [f, paths] = flags(args, 'rfRv');
    for (const p of paths) {
      const st = await fs.stat(host(p)).catch(() => null);
      if (!st) { if (!f.f) { err(io, `rm: ${p}: No such file or directory\n`); return 1; } continue; }
      if (st.dir && !(f.r || f.R)) { err(io, `rm: ${p}: is a directory\n`); return 1; }
      await fs.rm(host(p), { recursive: true });
    }
    return 0;
  };
  const copy = async (from, to) => {
    const st = await fs.stat(host(from)).catch(() => null);
    if (!st) throw new Error(`${from}: No such file or directory`);
    if (st.dir) { await fs.mkdir(host(to)); for (const e of await fs.readdir(host(from))) await copy(`${from}/${e.name}`, `${to}/${e.name}`); }
    else await fs.writeFile(host(to), await fs.readFile(host(from)));
  };
  const destFor = async (src, dest, many) => { const st = await fs.stat(host(dest)).catch(() => null); return st?.dir || many ? `${dest}/${src.replace(/\/+$/, '').split('/').pop()}` : dest; };
  B.cp = async (args, io) => {
    const [f, paths] = flags(args, 'rRfa');
    const dest = paths.pop();
    try {
      for (const s of paths) {
        const st = await fs.stat(host(s)).catch(() => null);
        if (st?.dir && !(f.r || f.R || f.a)) { err(io, `cp: ${s} is a directory (not copied — add -r)\n`); return 1; }
        await copy(s, await destFor(s, dest, paths.length > 1));
      }
      return 0;
    } catch (e) { err(io, `cp: ${e.message}\n`); return 1; }
  };
  B.mv = async (args, io) => {
    const [, paths] = flags(args, 'f');
    const dest = paths.pop();
    try { for (const s of paths) { await copy(s, await destFor(s, dest, paths.length > 1)); await fs.rm(host(s), { recursive: true }); } return 0; } catch (e) { err(io, `mv: ${e.message}\n`); return 1; }
  };
  const nArg = (args, d) => { const i = args.findIndex((a) => a === '-n'); if (i >= 0) return [Number(args[i + 1]), args.filter((_, k) => k !== i && k !== i + 1)]; const m = args.find((a) => /^-\d+$/.test(a)); return m ? [Number(m.slice(1)), args.filter((a) => a !== m)] : [d, args]; };
  B.head = async (args, io) => { const [n, files] = nArg(args, 10); try { out(io, lines(await readIn(io, files)).slice(0, n).map((l) => `${l}\n`).join('')); return 0; } catch (e) { err(io, `head: ${e.message}\n`); return 1; } };
  B.tail = async (args, io) => { const [n, files] = nArg(args, 10); try { out(io, lines(await readIn(io, files)).slice(-n).map((l) => `${l}\n`).join('')); return 0; } catch (e) { err(io, `tail: ${e.message}\n`); return 1; } };
  B.wc = async (args, io) => {
    const [f, files] = flags(args, 'lwc');
    try {
      const t = await readIn(io, files);
      const vals = [];
      const all = !f.l && !f.w && !f.c;
      if (f.l || all) vals.push(lines(t).length);
      if (f.w || all) vals.push(t.split(/\s+/).filter(Boolean).length);
      if (f.c || all) vals.push(t.length);
      out(io, `${vals.join(' ')}${files.length ? ` ${files.join(' ')}` : ''}\n`); return 0;
    } catch (e) { err(io, `wc: ${e.message}\n`); return 1; }
  };
  B.grep = async (args, io) => {
    const [f, rest] = flags(args, 'ivcnEqw');
    const [pattern, ...files] = rest;
    if (pattern == null) { err(io, 'grep: no pattern\n'); return 2; }
    let re;
    try { re = new RegExp(f.w ? `\\b(?:${pattern})\\b` : pattern, f.i ? 'i' : ''); } catch { re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), f.i ? 'i' : ''); }
    try {
      const hits = lines(await readIn(io, files)).map((l, k) => [l, k + 1]).filter(([l]) => re.test(l) !== !!f.v);
      if (!f.q) out(io, f.c ? `${hits.length}\n` : hits.map(([l, k]) => `${f.n ? `${k}:` : ''}${l}\n`).join(''));
      return hits.length ? 0 : 1;
    } catch (e) { err(io, `grep: ${e.message}\n`); return 2; }
  };
  B.sort = async (args, io) => { const [f, files] = flags(args, 'rnu'); const l = lines(await readIn(io, files)); l.sort(f.n ? (a, b) => parseFloat(a) - parseFloat(b) : (a, b) => a.localeCompare(b)); if (f.r) l.reverse(); out(io, (f.u ? [...new Set(l)] : l).map((x) => `${x}\n`).join('')); return 0; };
  B.uniq = async (args, io) => { const [f, files] = flags(args, 'c'); const l = lines(await readIn(io, files)); const res = []; for (const x of l) { if (res.length && res[res.length - 1][0] === x) res[res.length - 1][1]++; else res.push([x, 1]); } out(io, res.map(([x, n]) => `${f.c ? `${String(n).padStart(7)} ` : ''}${x}\n`).join('')); return 0; };
  B.tr = async (args, io) => {
    const [f, rest] = flags(args, 'd');
    const t = await stdinOf(io);
    const range = (s) => s.replace(/(\w)-(\w)/g, (_, a, b) => { let r = ''; for (let c = a.charCodeAt(0); c <= b.charCodeAt(0); c++) r += String.fromCharCode(c); return r; });
    const from = range(rest[0] || '');
    if (f.d) { out(io, [...t].filter((c) => !from.includes(c)).join('')); return 0; }
    const to = range(rest[1] || '');
    out(io, [...t].map((c) => { const k = from.indexOf(c); return k < 0 ? c : to[Math.min(k, to.length - 1)] ?? c; }).join('')); return 0;
  };
  B.read = async (args, io) => {
    const p = args.indexOf('-p');
    const prompt = p >= 0 ? args[p + 1] ?? '' : '';
    const opts = p >= 0 ? args.filter((_, k) => k !== p && k !== p + 1) : args;
    let line;
    let nl = 0;
    if (io.stdin === undefined && input) {
      // typed at the terminal
      line = await input.line(prompt);
      if (line == null) return 1;
    } else {
      const text = io.stdin ?? '';
      nl = text.indexOf('\n');
      line = nl < 0 ? text : text.slice(0, nl);
      io.stdin = nl < 0 ? '' : text.slice(nl + 1);
    }
    const names = opts.filter((a) => !a.startsWith('-'));
    if (!names.length) names.push('REPLY');
    const parts = line.split(/\s+/);
    names.forEach((n, k) => { vars[n] = k === names.length - 1 ? parts.slice(k).join(' ') : parts[k] ?? ''; });
    return line || nl >= 0 ? 0 : 1;
  };
  const testExpr = async (a) => {
    if (a[0] === '!') return !(await testExpr(a.slice(1)));
    const ao = a.findIndex((x) => x === '-a' || x === '&&');
    if (ao > 0) return (await testExpr(a.slice(0, ao))) && testExpr(a.slice(ao + 1));
    const oo = a.findIndex((x) => x === '-o' || x === '||');
    if (oo > 0) return (await testExpr(a.slice(0, oo))) || testExpr(a.slice(oo + 1));
    if (a.length === 1) return a[0] !== '';
    if (a.length === 2) {
      const [op, v] = a;
      if (op === '-z') return v === '';
      if (op === '-n') return v !== '';
      const st = await fs.stat(host(v)).catch(() => null);
      if (op === '-e') return !!st;
      if (op === '-f') return !!st && !st.dir;
      if (op === '-d') return !!st?.dir;
      if (op === '-s') return !!st && !st.dir && (await fs.readFile(host(v))).length > 0;
      return false;
    }
    const [x, op, y] = a;
    const nx = Number(x), ny = Number(y);
    switch (op) {
      case '=': case '==': return x === y || (a.length === 3 && /[*?]/.test(y) && globToRe(y).test(x));
      case '!=': return x !== y;
      case '-eq': return nx === ny;
      case '-ne': return nx !== ny;
      case '-lt': return nx < ny;
      case '-le': return nx <= ny;
      case '-gt': return nx > ny;
      case '-ge': return nx >= ny;
      case '<': return x < y;
      case '>': return x > y;
      default: throw new Error(`unknown test operator ${op}`);
    }
  };
  B.test = async (args, io) => { try { return (await testExpr(args)) ? 0 : 1; } catch (e) { err(io, `test: ${e.message}\n`); return 2; } };
  B['['] = async (args, io) => { if (args[args.length - 1] !== ']') { err(io, '[: missing ]\n'); return 2; } return B.test(args.slice(0, -1), io); };
  B['[['] = async (args, io) => { if (args[args.length - 1] !== ']]') { err(io, '[[: missing ]]\n'); return 2; } return B.test(args.slice(0, -1), io); };
  B.sh = B.bash = B.ash = B.dash = async (args, io) => {
    const c = args.findIndex((a) => /^-[a-z]*c[a-z]*$/.test(a));
    if (c >= 0) {
      // sh -c 'script' [name args…] — $0 is name, $1… the rest
      const saved = { dir, positional, errexit, arg0 };
      if (/e/.test(args[c]) || args.slice(0, c).some((a) => /^-[a-z]*e/.test(a))) errexit = true;
      arg0 = args[c + 2] ?? 'sh';
      positional = args.slice(c + 3);
      try { return await runScript(args[c + 1] || '', io); }
      catch (e) { if (e instanceof ExitError) return e.code; throw e; }
      finally { ({ dir, positional, errexit, arg0 } = saved); }
    }
    const k = args.findIndex((a) => !a.startsWith('-'));
    if (k >= 0) return runFile(args[k], args.slice(k + 1), io);
    if (io.stdin) return runScript(io.stdin, { ...io, stdin: '' }); // echo 'echo hi' | sh
    return 0;
  };
  const isCommand = (name) => !!B[name] || commands.includes(name) || !!funcs[name] || aliases[name] != null;
  B.which = async (args, io) => { let code = 0; for (const a of args) { if (B[a] || commands.includes(a)) out(io, `${B[a] ? '/bin' : '/usr/local/bin'}/${a}\n`); else code = 1; } return code; };
  B.command = async (args, io) => {
    if (args[0] === '-v' || args[0] === '-V') { let code = 0; for (const a of args.slice(1)) { if (isCommand(a)) out(io, `${args[0] === '-V' ? `${a} is ` : ''}${aliases[a] != null ? `alias ${a}='${aliases[a]}'` : B[a] || funcs[a] ? a : `/usr/local/bin/${a}`}\n`); else code = 1; } return code; }
    return args.length ? exec(args, io, { skipFunctions: true }) : 0;
  };
  B.type = async (args, io) => { let code = 0; for (const a of args) { if (aliases[a] != null) out(io, `${a} is aliased to \`${aliases[a]}'\n`); else if (funcs[a]) out(io, `${a} is a function\n`); else if (B[a]) out(io, `${a} is a shell builtin\n`); else if (commands.includes(a)) out(io, `${a} is /usr/local/bin/${a}\n`); else { err(io, `sh: type: ${a}: not found\n`); code = 1; } } return code; };

  // a script file: #!/usr/bin/env node (or python3) runs in that program; anything else is a shell script
  async function runFile(path, args, io) {
    let src;
    try { src = await fs.readFile(host(path)); } catch { err(io, `sh: ${path}: not found\n`); return 127; }
    const bang = src.match(/^#!\s*(\S+)(?:[ \t]+(\S+))?/);
    const interp = bang && (bang[1].endsWith('/env') ? bang[2] : bang[1].split('/').pop());
    if (interp && !/^(ba|da|a|z)?sh$/.test(interp)) return exec([interp, abs(path), ...args], io);
    const saved = { positional, arg0 };
    positional = args;
    arg0 = path;
    try { return await runScript(src, io); }
    catch (e) { if (e instanceof ExitError) return e.code; throw e; }
    finally { ({ positional, arg0 } = saved); }
  }
  B.exec = async (args, io) => { if (!args.length) return 0; throw new ExitError(await exec(args, io)); };
  B.source = B['.'] = async (args, io) => {
    if (!args[0]) return 0;
    let src;
    try { src = await fs.readFile(host(args[0])); } catch { err(io, `sh: .: ${args[0]}: not found\n`); return 1; }
    return runScript(src, io);
  };
  B.eval = async (args, io) => runScript(args.join(' '), io);
  B.shift = async (args) => { positional = positional.slice(Number(args[0]) || 1); return 0; };
  B.readonly = B.declare = B.typeset = async (args) => B.export(args.filter((a) => !a.startsWith('-')));
  B.local = async (args, io) => {
    const frame = frames[frames.length - 1];
    if (!frame) { err(io, 'local: can only be used in a function\n'); return 1; }
    for (const a of args.filter((x) => !x.startsWith('-'))) {
      const eq = a.indexOf('=');
      const name = eq > 0 ? a.slice(0, eq) : a;
      if (!frame.has(name)) frame.set(name, vars[name]);
      vars[name] = eq > 0 ? a.slice(eq + 1) : '';
    }
    return 0;
  };
  B.trap = B.umask = B.ulimit = B.wait = B.sync = B.hash = B.shopt = B.clear = B.tput = B.stty = async () => 0;
  B.alias = async (args, io) => {
    if (!args.length) { out(io, Object.entries(aliases).map(([k, v]) => `alias ${k}='${v}'\n`).join('')); return 0; }
    let code = 0;
    for (const a of args) {
      const eq = a.indexOf('=');
      if (eq > 0) aliases[a.slice(0, eq)] = a.slice(eq + 1);
      else if (aliases[a] != null) out(io, `alias ${a}='${aliases[a]}'\n`);
      else { err(io, `alias: ${a}: not found\n`); code = 1; }
    }
    return code;
  };
  B.unalias = async (args, io) => {
    if (args[0] === '-a') { Object.keys(aliases).forEach((k) => delete aliases[k]); return 0; }
    let code = 0;
    for (const a of args) { if (aliases[a] == null) { err(io, `unalias: ${a}: not found\n`); code = 1; } delete aliases[a]; }
    return code;
  };
  B.return = async (args, io) => {
    if (!frames.length) { err(io, 'return: can only `return\' from a function or sourced script\n'); return 1; }
    throw new ReturnError(args[0] != null ? Number(args[0]) || 0 : status);
  };
  B.unset = async (args) => { for (const a of args) { if (a === '-f') continue; if (args[0] === '-f') delete funcs[a]; else delete vars[a]; } return 0; };
  // wrappers that just run the command after them
  B.tini = B['dumb-init'] = async (args, io) => { let k = 0; while (k < args.length && args[k].startsWith('-')) { if (args[k++] === '--') break; } return args[k] ? exec(args.slice(k), io) : 0; };
  B.gosu = B['su-exec'] = async (args, io) => (args.length > 1 ? exec(args.slice(1), io) : 0);
  B.nohup = B.time = async (args, io) => (args.length ? exec(args, io) : 0);
  B.nice = async (args, io) => { const rest = args[0] === '-n' ? args.slice(2) : /^-\d+$/.test(args[0] || '') ? args.slice(1) : args; return rest.length ? exec(rest, io) : 0; };
  B.timeout = async (args, io) => { const rest = args.filter((a) => !a.startsWith('-')).slice(1); return rest.length ? exec(rest, io) : 0; };

  B.ln = async (args, io) => {
    const [f, paths] = flags(args, 'sfnvTr');
    if (!paths.length) { err(io, 'ln: missing file operand\n'); return 1; }
    const link = paths.length > 1 ? paths.pop() : paths[0].split('/').pop();
    for (const t of paths) {
      const dest = await destFor(t, link, paths.length > 1);
      // a symlink's relative target is relative to the link's folder
      const from = f.s && !t.startsWith('/') ? `${dest.includes('/') ? dest.slice(0, dest.lastIndexOf('/')) || '/' : '.'}/${t}` : t;
      const st = await fs.stat(host(from)).catch(() => null);
      if (!st) { if (f.s) continue; err(io, `ln: failed to access '${t}': No such file or directory\n`); return 1; }
      if (abs(from) === abs(dest)) continue;
      await copy(from, dest); // no links in the sandbox: a copy reads the same
    }
    return 0;
  };
  B.id = async (args, io) => {
    const [f] = flags(args, 'ungGr');
    const u = vars.USER || 'root';
    const n = u === 'root' ? 0 : 1000;
    out(io, f.u || f.g || f.G ? `${f.n ? u : n}\n` : `uid=${n}(${u}) gid=${n}(${u}) groups=${n}(${u})\n`);
    return 0;
  };
  B.uname = async (args, io) => {
    const [f] = flags(args, 'asnrvmpio');
    const parts = { s: 'Linux', n: vars.HOSTNAME, r: '6.6.0', v: '#1 SMP', m: 'x86_64', o: 'GNU/Linux' };
    const pick = f.a ? 'snrvmo' : Object.keys(f).join('').replace(/[pi]/g, 'm') || 's';
    out(io, `${[...'snrvmo'].filter((k) => pick.includes(k)).map((k) => parts[k]).join(' ')}\n`);
    return 0;
  };
  B.nproc = async (_, io) => { out(io, '2\n'); return 0; };
  B.arch = async (_, io) => { out(io, 'x86_64\n'); return 0; };
  B.realpath = async (args, io) => { for (const a of args.filter((x) => !x.startsWith('-'))) out(io, `${abs(a)}\n`); return 0; };
  B.readlink = async (args, io) => { if (!args.some((a) => /^-[a-z]*[fem]/.test(a))) return 1; for (const a of args.filter((x) => !x.startsWith('-'))) out(io, `${abs(a)}\n`); return 0; };
  B.expr = async (args, io) => {
    let v;
    try { v = arith(args.join(' ').replace(/(^|\s)=(\s|$)/g, '$1==$2'), (n) => vars[n] ?? '0', () => {}); } catch { err(io, 'expr: syntax error\n'); return 2; }
    out(io, `${v}\n`);
    return v === 0 ? 1 : 0;
  };
  B.cut = async (args, io) => {
    let delim = '\t', fieldList = null, charList = null;
    const files = [];
    for (let k = 0; k < args.length; k++) {
      const m = args[k].match(/^-([dfcb])(.*)$/);
      if (m) { const v = m[2] !== '' ? m[2] : args[++k] ?? ''; if (m[1] === 'd') delim = v; else if (m[1] === 'f') fieldList = v; else charList = v; }
      else if (args[k].startsWith('--delimiter=')) delim = args[k].slice(12);
      else if (args[k].startsWith('--fields=')) fieldList = args[k].slice(9);
      else files.push(args[k]);
    }
    if (!fieldList && !charList) { err(io, 'cut: you must specify a list of bytes, characters, or fields\n'); return 1; }
    const ranges = String(fieldList || charList).split(',').map((part) => {
      const m = part.match(/^(\d*)(-?)(\d*)$/) || [];
      const a = m[1] ? Number(m[1]) : 1;
      return [a, m[2] ? (m[3] ? Number(m[3]) : Infinity) : a];
    });
    const want = (i) => ranges.some(([a, b]) => i >= a && i <= b);
    try {
      out(io, lines(await readIn(io, files)).map((l) => `${charList ? [...l].filter((_, i) => want(i + 1)).join('') : !l.includes(delim) ? l : l.split(delim).filter((_, i) => want(i + 1)).join(delim)}\n`).join(''));
      return 0;
    } catch (e) { err(io, `cut: ${e.message}\n`); return 1; }
  };
  B.tee = async (args, io) => {
    const [f, files] = flags(args, 'ai');
    const t = await stdinOf(io);
    for (const p of files) {
      if (p.startsWith('/dev/')) continue;
      const prev = f.a ? await fs.readFile(host(p)).catch(() => '') : '';
      await fs.writeFile(host(p), prev + t);
    }
    out(io, t);
    return 0;
  };
  B.find = async (args, io) => {
    const starts = [];
    let k = 0;
    while (k < args.length && !/^[-!(]/.test(args[k])) starts.push(args[k++]);
    if (!starts.length) starts.push('.');
    const tests = [];
    let maxdepth = Infinity, mindepth = 0, del = false, execCmd = null;
    while (k < args.length) {
      const a = args[k++];
      if (a === '-name' || a === '-iname') { const re = new RegExp(globToRe(args[k++] || '').source, a === '-iname' ? 'i' : ''); tests.push((p) => re.test(p.split('/').pop())); }
      else if (a === '-path') { const re = globToRe(args[k++] || ''); tests.push((p) => re.test(p)); }
      else if (a === '-type') { const t = args[k++]; tests.push((_, isDir) => (t === 'd' ? isDir : !isDir)); }
      else if (a === '-maxdepth') maxdepth = Number(args[k++]);
      else if (a === '-mindepth') mindepth = Number(args[k++]);
      else if (a === '-delete') del = true;
      else if (a === '-exec') {
        const end = args.findIndex((x, j) => j >= k && (x === ';' || x === '+'));
        execCmd = args.slice(k, end < 0 ? undefined : end);
        k = end < 0 ? args.length : end + 1;
      } else if (/^-(mtime|mmin|size|user|group|perm|newer|atime|ctime)$/.test(a)) k++; // tests the sandbox can't answer: ignored
    }
    const hits = [];
    let seen = 0;
    const walk = async (p, depth) => {
      if (++seen > 20_000) return true;
      const st = await fs.stat(host(p)).catch(() => null);
      if (!st) return false;
      if (depth >= mindepth && tests.every((t) => t(p, st.dir))) hits.push(p);
      if (st.dir && depth < maxdepth) {
        for (const e of (await fs.readdir(host(p))).sort((a, b) => a.name.localeCompare(b.name))) await walk(`${p.replace(/\/$/, '')}/${e.name}`, depth + 1);
      }
      return true;
    };
    let code = 0;
    for (const s of starts) if (!(await walk(s, 0))) { err(io, `find: '${s}': No such file or directory\n`); code = 1; }
    for (const p of del ? hits.reverse() : hits) {
      if (execCmd) await exec(execCmd.map((x) => x.replaceAll('{}', p)), io);
      else if (del) await fs.rm(host(p)).catch(() => {});
      else out(io, `${p}\n`);
    }
    return code;
  };
  B.xargs = async (args, io) => {
    let k = 0, n = Infinity, rep = null;
    while (k < args.length && args[k].startsWith('-')) {
      const a = args[k++];
      if (a === '-n') n = Number(args[k++]) || 1;
      else if (/^-n\d+$/.test(a)) n = Number(a.slice(2));
      else if (a === '-I') rep = args[k++];
      else if (a.startsWith('-I')) rep = a.slice(2);
    }
    const cmd = args.length > k ? args.slice(k) : ['echo'];
    const text = await stdinOf(io);
    let code = 0;
    if (rep != null) {
      for (const line of lines(text)) { if (line.trim() && (await exec(cmd.map((x) => x.replaceAll(rep, line)), { ...io, stdin: '' }))) code = 123; }
      return code;
    }
    const words = text.split(/\s+/).filter(Boolean);
    const size = n === Infinity ? Math.max(words.length, 1) : n;
    for (let i = 0; i < Math.max(words.length, 1); i += size) { if (await exec([...cmd, ...words.slice(i, i + size)], { ...io, stdin: '' })) code = 123; }
    return code;
  };
  B.sed = async (args, io) => {
    let quiet = false, inPlace = false, ext = false;
    const scripts = [];
    const files = [];
    let fromE = false;
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === '-e' || a === '--expression') { scripts.push(args[++k] ?? ''); fromE = true; }
      else if (a.startsWith('--expression=')) { scripts.push(a.slice(13)); fromE = true; }
      else if (a === '-i' || a.startsWith('-i') || a === '--in-place') inPlace = true;
      else if (/^-[nEr]+$/.test(a)) { if (a.includes('n')) quiet = true; if (/[Er]/.test(a)) ext = true; }
      else if (a === '--quiet' || a === '--silent') quiet = true;
      else if (!fromE && !scripts.length) scripts.push(a);
      else files.push(a);
    }
    let run;
    try { run = sedProgram(scripts, { quiet, ext }); } catch (e) { err(io, `sed: -e expression #1: ${e.message}\n`); return 1; }
    if (inPlace) {
      for (const f of files) {
        let t;
        try { t = await fs.readFile(host(f)); } catch { err(io, `sed: can't read ${f}: No such file or directory\n`); return 2; }
        await fs.writeFile(host(f), run(t));
      }
      return 0;
    }
    try { out(io, run(await readIn(io, files))); return 0; } catch (e) { err(io, `sed: ${e.message}\n`); return 2; }
  };
  B.awk = B.gawk = B.mawk = async (args, io) => {
    let sep = ' ';
    const assigns = {};
    let program = null;
    const files = [];
    const unescape = (s) => s.replace(/\\t/g, '\t').replace(/\\n/g, '\n');
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (program == null && a.startsWith('-F')) sep = unescape(a.length > 2 ? a.slice(2) : args[++k] ?? ' ');
      else if (program == null && a === '-v') { const kv = args[++k] || ''; const eq = kv.indexOf('='); if (eq > 0) assigns[kv.slice(0, eq)] = unescape(kv.slice(eq + 1)); }
      else if (program == null) program = a;
      else files.push(a);
    }
    if (program == null) { err(io, 'usage: awk [-F sep] [-v var=value] \'program\' [file…]\n'); return 2; }
    try {
      const run = awkProgram(program, { fs: sep, assigns });
      const inputs = [];
      if (files.length) for (const f of files) { try { inputs.push({ name: f, text: await fs.readFile(host(f)) }); } catch { err(io, `awk: can't open file ${f}\n`); return 2; } }
      else inputs.push({ name: '', text: await stdinOf(io) });
      const r = run(inputs);
      out(io, r.out);
      return r.code;
    } catch (e) { err(io, `awk: ${e.message}\n`); return 2; }
  };

  // commands added by whoever made the shell (the terminal adds docker, python3, nano…)
  const ctx = {
    fs, vars, abs, host, out, err, stdinOf, signal,
    get cwd() { return dir; },
    set cwd(v) { dir = abs(v); vars.PWD = dir; },
    exec: (argv, io) => exec(argv, io),
    run: (src, io) => runScript(src, io),
    runFile: (path, args, io) => runFile(path, args, io),
    isTty: (io) => !!topWrite && io.write === topWrite,
    has: (name) => isCommand(name),
  };
  for (const [name, fn] of Object.entries(builtins)) B[name] = (args, io) => fn(args, io, ctx);

  const shq = (a) => (/^[\w@%+=:,./-]+$/.test(a) ? a : `'${String(a).replace(/'/g, "'\\''")}'`);
  async function callFunction(name, args, io) {
    if (depth >= 200) throw new Error(`${name}: functions nested more than 200 deep — does it call itself forever?`);
    depth++;
    const savedPositional = positional;
    const frame = new Map();
    frames.push(frame);
    positional = args;
    try { return await runNode(funcs[name], io); }
    catch (e) { if (e instanceof ReturnError) return e.code; throw e; }
    finally {
      depth--;
      frames.pop();
      for (const [k, v] of frame) { if (v === undefined) delete vars[k]; else vars[k] = v; }
      positional = savedPositional;
    }
  }

  async function exec(argv, io, { skipFunctions = false } = {}) {
    const [name, ...args] = argv;
    // an alias is its text with your arguments after it (ll → ls -l …)
    if (!skipFunctions && aliases[name] != null && !expanding.has(name)) {
      expanding.add(name);
      try { return await runScript(`${aliases[name]} ${args.map(shq).join(' ')}`, io); } finally { expanding.delete(name); }
    }
    if (!skipFunctions && funcs[name]) return callFunction(name, args, io);
    // ./start.sh, /entrypoint.sh: a file in the sandbox
    if (name?.includes('/')) {
      const st = await fs.stat(host(name)).catch(() => null);
      if (st && !st.dir) return runFile(name, args, io);
      if (!/^\/(usr\/)?(local\/)?s?bin\/[^/]+$/.test(name)) { err(io, `sh: ${name}: not found\n`); return 127; }
    }
    const cmd = name?.replace(/^\/(usr\/)?(local\/)?s?bin\//, '');
    if (B[cmd]) return B[cmd](args, io);
    // a script you put on the PATH (COPY run.sh /usr/local/bin/)
    if (cmd && !commands.includes(cmd)) {
      for (const d of (vars.PATH || '').split(':').filter(Boolean)) {
        const st = await fs.stat(host(`${d}/${cmd}`)).catch(() => null);
        if (st && !st.dir) return runFile(`${d}/${cmd}`, args, io);
      }
    }
    let text = '';
    const code = await spawn(cmd, args, {
      cwd: host('.'), env: { ...vars }, stdin: io.stdin,
      tty: !!topWrite && io.write === topWrite, // writing straight to the terminal (colours, prompts)
      interactive: io.stdin === undefined && !!input, // reading straight from the keyboard
      onOutput: (s) => { text += s; out(io, s); },
    });
    if (code === 127 && !text) err(io, `sh: ${name}: command not found\n`);
    return code;
  }

  async function runSimple(node, io) {
    const argv = [];
    const noGlob = plain(node.words[0]) === '[[';
    for (const w of node.words) argv.push(...(await expandWord(w, { glob: !noGlob })));
    const assigned = {};
    for (const a of node.assigns) assigned[a.name] = await expandOne(a.value);
    if (!argv.length) { Object.assign(vars, assigned); return 0; }
    // redirects
    let capture = null;
    let target = null;
    let append = false;
    let stdin = io.stdin;
    let errToOut = false;
    let errTarget = null;
    for (const r of node.redir) {
      if (r.op === '2>&1') errToOut = true;
      else if (r.op === '<<') stdin = r.quoted ? r.body : await expandString(r.body);
      else if (r.op === '<') { try { stdin = await fs.readFile(host(await expandOne(r.target))); } catch { err(io, `sh: ${await expandOne(r.target)}: No such file or directory\n`); return 1; } }
      else if (r.op === '2>') errTarget = await expandOne(r.target);
      else { target = await expandOne(r.target); append = r.op === '>>'; capture = ''; }
    }
    const saved = {};
    for (const [k, v] of Object.entries(assigned)) { saved[k] = vars[k]; vars[k] = v; }
    const sub = {
      stdin,
      write: capture != null ? (s) => { capture += s; } : io.write,
      writeErr: errTarget === '/dev/null' ? () => {} : errToOut && capture != null ? (s) => { capture += s; } : io.writeErr || io.write,
    };
    try {
      const code = await exec(argv, sub);
      if (capture != null && target !== '/dev/null') {
        const prev = append ? await fs.readFile(host(target)).catch(() => '') : '';
        await fs.writeFile(host(target), prev + capture);
      }
      return code;
    } finally {
      for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete vars[k]; else vars[k] = v; }
    }
  }

  async function runNode(node, io) {
    await tick();
    switch (node.type) {
      case 'list': return runList(node, io);
      case 'and': { inCondition++; let a; try { a = await runNode(node.left, io); } finally { inCondition--; } status = a; return a === 0 ? runNode(node.right, io) : a; }
      case 'or': { inCondition++; let a; try { a = await runNode(node.left, io); } finally { inCondition--; } status = a; return a !== 0 ? runNode(node.right, io) : a; }
      case 'pipeline': {
        let stdin = io.stdin;
        let code = 0;
        for (let k = 0; k < node.cmds.length; k++) {
          const last = k === node.cmds.length - 1;
          let buf = '';
          code = await runNode(node.cmds[k], { ...io, stdin, write: last ? io.write : (s) => { buf += s; } });
          stdin = buf;
        }
        return node.negate ? (code === 0 ? 1 : 0) : code;
      }
      case 'simple': return runSimple(node, io);
      case 'group': {
        if (!node.subshell) return runList(node.body, io);
        const savedDir = dir; const savedVars = { ...vars };
        try { return await runList(node.body, io); } finally { dir = savedDir; Object.keys(vars).forEach((k) => delete vars[k]); Object.assign(vars, savedVars); }
      }
      case 'funcdef': funcs[node.name] = node.body; return 0;
      case 'case': {
        const value = await expandOne(node.word);
        for (const arm of node.arms) {
          for (const pat of arm.pats) {
            if (globToRe(await expandOne(pat)).test(value)) return runList(arm.body, io);
          }
        }
        return 0;
      }
      case 'if': {
        for (const b of node.branches) {
          if ((await condition(b.cond, io)) === 0) return runList(b.body, io);
        }
        return node.elseBody ? runList(node.elseBody, io) : 0;
      }
      case 'for': {
        let items = [];
        if (node.hasIn) for (const w of node.items) items.push(...(await expandWord(w)));
        let code = 0;
        for (const item of items) {
          await tick();
          vars[node.name] = item;
          try { code = await runList(node.body, io); } catch (e) {
            if (!(e instanceof BreakError)) throw e;
            if (e.n > 1) { e.n -= 1; throw e; }
            if (e.kind === 'break') break;
          }
        }
        return code;
      }
      case 'while': {
        let code = 0;
        for (;;) {
          await tick();
          const c = await condition(node.cond, io);
          if (node.until ? c === 0 : c !== 0) break;
          try { code = await runList(node.body, io); } catch (e) {
            if (!(e instanceof BreakError)) throw e;
            if (e.n > 1) { e.n -= 1; throw e; }
            if (e.kind === 'break') break;
          }
        }
        return code;
      }
      default: return 0;
    }
  }

  async function runList(list, io) {
    let code = 0;
    for (const item of list.items) {
      code = await runNode(item, io);
      status = code;
      if (errexit && code !== 0 && !inCondition && item.type === 'pipeline' && !item.negate) throw new ExitError(code);
    }
    return code;
  }
  async function condition(list, io) { inCondition++; try { return await runList(list, io); } finally { inCondition--; } }

  async function runScript(src, io) {
    let tree;
    try { tree = parse(src); } catch (e) { err(io, `sh: syntax error: ${e.message}\n`); return 2; }
    return runList(tree, io);
  }

  return {
    vars,
    get cwd() { return dir; },
    set cwd(v) { dir = abs(v); vars.PWD = dir; },
    /** Run a script; output (stdout and stderr) goes to onOutput. → exit code */
    async run(src, { onOutput = () => {}, onError, stdin = '', exitOnError = false, tty = false } = {}) {
      steps = 0;
      topWrite = tty ? onOutput : null;
      if (tty && input) stdin = undefined; // a terminal: commands read what you type
      outLen = 0;
      errexit = exitOnError;
      try { return await runScript(src, { stdin, write: onOutput, writeErr: onError || onOutput }); }
      catch (e) {
        if (e instanceof ExitError) return e.code;
        if (e instanceof BreakError) return 0;
        (onError || onOutput)(`sh: ${e.message}\n`);
        return 2;
      }
    },
    /** Run one argv with no shell processing at all — Docker's exec form: ["echo", "$NAME"] prints $NAME literally. */
    async exec(argv, { onOutput = () => {}, stdin = '' } = {}) {
      try { return await exec(argv, { stdin, write: onOutput, writeErr: onOutput }); }
      catch (e) { if (e instanceof ExitError) return e.code; onOutput(`${e.message}\n`); return 2; }
    },
  };
}

/** Is `src` valid shell syntax? → null or the error message */
export function shellSyntaxError(src) {
  try { parse(src); return null; } catch (e) { return e.message; }
}
