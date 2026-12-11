// A small awk for the sandbox shell — enough for what people actually type:
// awk '{print $2}', -F, NR/NF, patterns and /regex/, BEGIN/END, sums and
// counts in arrays, if/while/for, printf, length/substr/split/gsub/toupper…
// Not here: getline, user functions, output redirection.

const NUMERIC = /^\s*[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?\s*$/;
const FUNCS = new Set(['length', 'substr', 'index', 'split', 'toupper', 'tolower', 'int', 'sqrt', 'exp', 'log', 'sin', 'cos', 'atan2', 'rand', 'srand', 'sprintf', 'sub', 'gsub', 'match']);
const KEYWORDS = new Set(['BEGIN', 'END', 'print', 'printf', 'if', 'else', 'while', 'for', 'in', 'next', 'exit', 'delete', 'break', 'continue', 'getline', 'function', 'do', 'return']);
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '^=']);

const num = (v) => (typeof v === 'number' ? v : v == null ? 0 : parseFloat(v) || 0);
const str = (v) => (v == null ? '' : typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(Number(v.toPrecision(6)))) : String(v));
const isNum = (v) => v == null || typeof v === 'number' || NUMERIC.test(v);
const truthy = (v) => (v == null ? false : typeof v === 'number' ? v !== 0 : v !== '' && !(NUMERIC.test(v) && Number(v) === 0));

function lex(src) {
  const toks = [];
  let i = 0;
  const operand = () => {
    const t = toks[toks.length - 1];
    return !!t && (t.t === 'num' || t.t === 'str' || t.t === 'name' || (t.t === 'op' && (t.v === ')' || t.v === ']')));
  };
  while (i < src.length) {
    const c = src[i];
    if (c === '\\' && src[i + 1] === '\n') { i += 2; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { i++; continue; }
    if (c === '#') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '\n' || c === ';') { toks.push({ t: 'nl', v: c }); i++; continue; }
    if (/\d/.test(c) || (c === '.' && /\d/.test(src[i + 1] || ''))) {
      const m = src.slice(i).match(/^(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?/);
      toks.push({ t: 'num', v: Number(m[0]) }); i += m[0].length; continue;
    }
    if (c === '"') {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '"') {
        if (src[i] === '\\') { const n = src[i + 1]; s += n === 'n' ? '\n' : n === 't' ? '\t' : n === '"' || n === '\\' || n === '/' ? n : `\\${n}`; i += 2; } else s += src[i++];
      }
      i++;
      toks.push({ t: 'str', v: s }); continue;
    }
    if (c === '/' && !operand()) {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '/') { if (src[i] === '\\' && src[i + 1] === '/') { s += '/'; i += 2; } else s += src[i++]; }
      i++;
      toks.push({ t: 're', v: s }); continue;
    }
    const w = src.slice(i).match(/^[A-Za-z_]\w*/);
    if (w) {
      toks.push({ t: FUNCS.has(w[0]) ? 'func' : KEYWORDS.has(w[0]) ? 'kw' : 'name', v: w[0] });
      i += w[0].length; continue;
    }
    const op = src.slice(i).match(/^(\+\+|--|\+=|-=|\*=|\/=|%=|\^=|==|!=|<=|>=|&&|\|\||!~|[-+*/%^!<>=~?:,(){}[\]$|])/);
    if (!op) throw new Error(`syntax error near "${src.slice(i, i + 12)}"`);
    toks.push({ t: 'op', v: op[0] });
    i += op[0].length;
  }
  return toks;
}

function parse(toks) {
  let p = 0;
  let noGt = 0; // inside print, ">" means "into a file", not "greater than"
  const is = (v) => toks[p] && toks[p].t !== 'str' && toks[p].v === v;
  const eat = (v) => { if (!is(v)) throw new Error(`syntax error: expected "${v}" near ${toks[p] ? `"${toks[p].v}"` : 'the end'}`); return toks[p++]; };
  const skipNl = () => { while (toks[p]?.t === 'nl') p++; };
  const atEnd = () => p >= toks.length || toks[p].t === 'nl' || is('}') || is('>') || is('|');

  function block() {
    eat('{');
    const list = [];
    skipNl();
    while (!is('}')) {
      if (p >= toks.length) throw new Error('syntax error: missing }');
      list.push(stmt());
      skipNl();
    }
    p++;
    return { t: 'block', list };
  }
  const body = () => { skipNl(); return is('{') ? block() : stmt(); };

  function exprList() {
    // print ("a", "b") — a parenthesised list
    if (is('(')) {
      const save = p;
      try {
        p++;
        const list = [expr()];
        while (is(',')) { p++; list.push(expr()); }
        eat(')');
        if (atEnd()) return list;
      } catch { /* not a list */ }
      p = save;
    }
    const list = [expr()];
    while (is(',')) { p++; skipNl(); list.push(expr()); }
    return list;
  }

  function stmt() {
    const k = toks[p];
    if (is('{')) return block();
    if (k.t === 'kw') {
      switch (k.v) {
        case 'print':
        case 'printf': {
          p++;
          let args = [];
          if (!atEnd()) { noGt++; try { args = exprList(); } finally { noGt--; } }
          if (is('>') || is('|')) { p++; if (is('>')) p++; expr(); } // output to a file/command: ignored, printed instead
          return { t: k.v, args };
        }
        case 'if': {
          p++; eat('('); const c = expr(); eat(')');
          const a = body();
          const save = p;
          skipNl();
          if (toks[p]?.v === 'else' && toks[p].t === 'kw') { p++; return { t: 'if', c, a, b: body() }; }
          p = save;
          return { t: 'if', c, a };
        }
        case 'while': { p++; eat('('); const c = expr(); eat(')'); return { t: 'while', c, body: body() }; }
        case 'for': {
          p++; eat('(');
          if (toks[p]?.t === 'name' && toks[p + 1]?.v === 'in') {
            const v = toks[p].v; p += 2;
            const arr = toks[p++].v;
            eat(')');
            return { t: 'forin', v, arr, body: body() };
          }
          const init = is(';') ? null : expr(); eat(';');
          const cond = is(';') ? null : expr(); eat(';');
          const step = is(')') ? null : expr(); eat(')');
          return { t: 'for', init, cond, step, body: body() };
        }
        case 'next': p++; return { t: 'next' };
        case 'exit': p++; return { t: 'exit', e: atEnd() ? null : expr() };
        case 'break': case 'continue': p++; return { t: k.v };
        case 'delete': {
          p++;
          const n = toks[p++].v;
          let idx = null;
          if (is('[')) { p++; idx = expr(); eat(']'); }
          return { t: 'delete', n, idx };
        }
        default: throw new Error(`"${k.v}" isn't supported in this awk`);
      }
    }
    return { t: 'expr', e: expr() };
  }

  const lvalue = (e) => e.t === 'var' || e.t === 'idx' || e.t === 'field';
  function expr() {
    const left = ternary();
    if (toks[p]?.t === 'op' && ASSIGN.has(toks[p].v) && lvalue(left)) {
      const op = toks[p++].v;
      return { t: 'assign', op, left, right: expr() };
    }
    return left;
  }
  function ternary() {
    const c = or();
    if (!is('?')) return c;
    p++;
    const a = expr(); eat(':');
    return { t: 'cond', c, a, b: expr() };
  }
  function or() { let a = and(); while (is('||')) { p++; skipNl(); a = { t: 'or', a, b: and() }; } return a; }
  function and() { let a = inExpr(); while (is('&&')) { p++; skipNl(); a = { t: 'and', a, b: inExpr() }; } return a; }
  function inExpr() {
    let a = match();
    while (toks[p]?.t === 'kw' && toks[p].v === 'in') { p++; a = { t: 'in', key: a, arr: toks[p++].v }; }
    return a;
  }
  function match() {
    let a = relational();
    while (is('~') || is('!~')) { const op = toks[p++].v; a = { t: 'match', op, a, b: relational() }; }
    return a;
  }
  function relational() {
    const a = concat();
    const t = toks[p];
    if (t?.t === 'op' && ['<', '<=', '>', '>=', '==', '!='].includes(t.v) && !(t.v === '>' && noGt)) {
      p++;
      return { t: 'cmp', op: t.v, a, b: concat() };
    }
    return a;
  }
  const startsOperand = () => {
    const t = toks[p];
    if (!t) return false;
    if (t.t === 'num' || t.t === 'str' || t.t === 'name' || t.t === 'func') return true;
    return t.t === 'op' && (t.v === '$' || t.v === '(' || t.v === '!' || t.v === '++' || t.v === '--');
  };
  function concat() {
    let a = additive();
    while (startsOperand() && !(toks[p].v === '!' && toks[p + 1]?.v === '=')) a = { t: 'cat', a, b: additive() };
    return a;
  }
  function additive() { let a = mult(); while (is('+') || is('-')) { const op = toks[p++].v; a = { t: 'bin', op, a, b: mult() }; } return a; }
  function mult() { let a = unary(); while (is('*') || is('/') || is('%')) { const op = toks[p++].v; a = { t: 'bin', op, a, b: unary() }; } return a; }
  function unary() {
    if (is('!')) { p++; return { t: 'not', e: unary() }; }
    if (is('-')) { p++; return { t: 'neg', e: unary() }; }
    if (is('+')) { p++; return { t: 'plus', e: unary() }; }
    return power();
  }
  function power() {
    const a = postfix();
    if (is('^')) { p++; return { t: 'bin', op: '^', a, b: unary() }; }
    return a;
  }
  function postfix() {
    const e = primary();
    if ((is('++') || is('--')) && lvalue(e)) return { t: 'post', op: toks[p++].v, e };
    return e;
  }
  function primary() {
    const t = toks[p];
    if (!t) throw new Error('syntax error: unexpected end of program');
    if (t.t === 'num' || t.t === 'str' || t.t === 're') { p++; return { t: t.t, v: t.v }; }
    if (is('$')) { p++; return { t: 'field', e: primary() }; }
    if (is('(')) { p++; const e = expr(); eat(')'); return { t: 'group', e }; }
    if (is('++') || is('--')) { const op = toks[p++].v; return { t: 'pre', op, e: primary() }; }
    if (t.t === 'func') {
      p++;
      const args = [];
      if (is('(')) {
        p++;
        if (!is(')')) { args.push(expr()); while (is(',')) { p++; args.push(expr()); } }
        eat(')');
      } else if (t.v !== 'length') throw new Error(`${t.v} needs ( )`);
      return { t: 'call', n: t.v, args };
    }
    if (t.t === 'name') {
      p++;
      if (is('(')) throw new Error(`${t.v}() — user-defined functions aren't supported in this awk`);
      if (is('[')) {
        p++;
        const i = [expr()];
        while (is(',')) { p++; i.push(expr()); }
        eat(']');
        return { t: 'idx', n: t.v, i };
      }
      return { t: 'var', n: t.v };
    }
    throw new Error(`syntax error near "${t.v}"`);
  }

  const items = [];
  skipNl();
  while (p < toks.length) {
    let kind = 'main';
    let pattern = null;
    if (toks[p].t === 'kw' && (toks[p].v === 'BEGIN' || toks[p].v === 'END')) kind = toks[p++].v;
    else if (!is('{')) {
      pattern = expr();
      if (is(',')) { p++; pattern = { range: [pattern, expr()] }; }
    }
    const action = is('{') ? block() : null;
    if (kind !== 'main' && !action) throw new Error(`${kind} needs { … }`);
    items.push({ kind, pattern, action });
    skipNl();
  }
  return items;
}

/** printf / sprintf formatting */
export function awkFormat(fmt, args) {
  let k = 0;
  return fmt.replace(/%([-+ 0#]*)(\d+|\*)?(?:\.(\d+))?([sdicfeEgGxXou%])/g, (_, fl, w, pr, c) => {
    if (c === '%') return '%';
    if (w === '*') w = String(num(args[k++]));
    const v = args[k++];
    let s;
    const n = num(v);
    switch (c) {
      case 'd': case 'i': case 'u': s = String(Math.trunc(n)); break;
      case 'o': s = Math.trunc(n).toString(8); break;
      case 'x': s = Math.trunc(n).toString(16); break;
      case 'X': s = Math.trunc(n).toString(16).toUpperCase(); break;
      case 'c': s = typeof v === 'number' ? String.fromCharCode(v) : str(v)[0] ?? ''; break;
      case 'f': s = n.toFixed(pr != null ? Number(pr) : 6); break;
      case 'e': case 'E': s = n.toExponential(pr != null ? Number(pr) : 6); if (c === 'E') s = s.toUpperCase(); break;
      case 'g': case 'G': s = String(Number(n.toPrecision(pr ? Number(pr) : 6))); break;
      default: s = str(v); if (pr != null) s = s.slice(0, Number(pr));
    }
    if (fl.includes('+') && /[dif]/.test(c) && n >= 0) s = `+${s}`;
    if (w) s = fl.includes('-') ? s.padEnd(Number(w)) : fl.includes('0') && c !== 's' ? s.padStart(Number(w), '0') : s.padStart(Number(w));
    return s;
  });
}

class Next {}
class Exit { constructor(code) { this.code = code; } }
class Break {}
class Continue {}

/**
 * Compile an awk program. → run(inputs: [{ name, text }]) → { out, code }
 * fs: the -F separator, assigns: -v name=value.
 */
export function awkProgram(src, { fs = ' ', assigns = {} } = {}) {
  const items = parse(lex(src));
  return (inputs) => {
    const V = { NR: 0, NF: 0, FNR: 0, FS: fs, OFS: ' ', ORS: '\n', SUBSEP: '\x1c', FILENAME: '', RSTART: 0, RLENGTH: -1, ...assigns };
    const A = {};
    const reCache = new Map();
    const re = (s, flags = '') => { const key = `${flags}/${s}`; if (!reCache.has(key)) reCache.set(key, new RegExp(s, flags)); return reCache.get(key); };
    let fields = [''];
    let out = '';
    let steps = 0;

    const split = (rec, sep = V.FS) => {
      if (rec === '') return [];
      if (sep === ' ') return rec.trim().split(/[ \t\n]+/).filter(Boolean);
      if (sep.length === 1 && sep !== '\\') return rec.split(sep);
      return rec.split(re(sep));
    };
    const setRecord = (rec) => { fields = [rec, ...split(rec)]; V.NF = fields.length - 1; };
    const getField = (i) => {
      if (i < 0) throw new Error(`trying to access field ${i}`);
      return i === 0 ? fields[0] : fields[i] ?? '';
    };
    const setField = (i, v) => {
      if (i === 0) { setRecord(str(v)); return; }
      while (fields.length <= i) fields.push('');
      fields[i] = str(v);
      V.NF = fields.length - 1;
      fields[0] = fields.slice(1).join(V.OFS);
    };
    const key = (e) => e.i.map((x) => str(ev(x))).join(V.SUBSEP);
    const get = (e) => (e.t === 'var' ? V[e.n] : e.t === 'idx' ? (A[e.n] ||= {})[key(e)] : getField(Math.trunc(num(ev(e.e)))));
    const set = (e, v) => {
      if (e.t === 'var') V[e.n] = v;
      else if (e.t === 'idx') (A[e.n] ||= {})[key(e)] = v;
      else setField(Math.trunc(num(ev(e.e))), v);
    };
    const regexOf = (node) => (node.t === 're' ? re(node.v) : re(str(ev(node))));
    const arith = (op, a, b) => {
      switch (op) {
        case '+': return a + b;
        case '-': return a - b;
        case '*': return a * b;
        case '/': if (b === 0) throw new Error('division by zero'); return a / b;
        case '%': if (b === 0) throw new Error('division by zero in %'); return a % b;
        default: return a ** b;
      }
    };

    function call(e) {
      const a = (k) => ev(e.args[k]);
      switch (e.n) {
        case 'length': {
          if (!e.args.length) return fields[0].length;
          const x = e.args[0];
          if (x.t === 'var' && A[x.n]) return Object.keys(A[x.n]).length;
          return str(a(0)).length;
        }
        case 'substr': {
          const s = str(a(0));
          const m = Math.round(num(a(1)));
          const end = e.args.length > 2 ? m + Math.round(num(a(2))) : s.length + 1;
          const from = Math.max(m, 1);
          return end <= from ? '' : s.slice(from - 1, end - 1);
        }
        case 'index': return str(a(0)).indexOf(str(a(1))) + 1;
        case 'split': {
          const target = e.args[1];
          if (!target || target.t !== 'var') throw new Error('split needs an array name');
          const sep = e.args[2] ? (e.args[2].t === 're' ? e.args[2].v : str(a(2))) : V.FS;
          const parts = split(str(a(0)), sep);
          A[target.n] = Object.fromEntries(parts.map((x, k) => [k + 1, x]));
          return parts.length;
        }
        case 'toupper': return str(a(0)).toUpperCase();
        case 'tolower': return str(a(0)).toLowerCase();
        case 'int': return Math.trunc(num(a(0)));
        case 'sqrt': return Math.sqrt(num(a(0)));
        case 'exp': return Math.exp(num(a(0)));
        case 'log': return Math.log(num(a(0)));
        case 'sin': return Math.sin(num(a(0)));
        case 'cos': return Math.cos(num(a(0)));
        case 'atan2': return Math.atan2(num(a(0)), num(a(1)));
        case 'rand': return Math.random();
        case 'srand': return 0;
        case 'sprintf': return awkFormat(str(a(0)), e.args.slice(1).map(ev));
        case 'sub':
        case 'gsub': {
          const target = e.args[2] || { t: 'field', e: { t: 'num', v: 0 } };
          const rx = e.args[0].t === 're' ? re(e.args[0].v, e.n === 'gsub' ? 'g' : '') : re(str(a(0)), e.n === 'gsub' ? 'g' : '');
          const rep = str(a(1));
          let count = 0;
          const res = str(get(target)).replace(rx, (m) => { count++; return rep.replace(/\\&|&/g, (x) => (x === '&' ? m : '&')); });
          if (count) set(target, res);
          return count;
        }
        case 'match': {
          const m = regexOf(e.args[1]).exec(str(a(0)));
          V.RSTART = m ? m.index + 1 : 0;
          V.RLENGTH = m ? m[0].length : -1;
          return V.RSTART;
        }
        default: return '';
      }
    }

    function ev(e) {
      switch (e.t) {
        case 'num': case 'str': return e.v;
        case 're': return re(e.v).test(fields[0]) ? 1 : 0;
        case 'group': return ev(e.e);
        case 'field': return getField(Math.trunc(num(ev(e.e))));
        case 'var': return V[e.n];
        case 'idx': return (A[e.n] ||= {})[key(e)];
        case 'in': return Object.prototype.hasOwnProperty.call(A[e.arr] || {}, str(ev(e.key))) ? 1 : 0;
        case 'cat': return str(ev(e.a)) + str(ev(e.b));
        case 'bin': return arith(e.op, num(ev(e.a)), num(ev(e.b)));
        case 'neg': return -num(ev(e.e));
        case 'plus': return num(ev(e.e));
        case 'not': return truthy(ev(e.e)) ? 0 : 1;
        case 'and': return truthy(ev(e.a)) && truthy(ev(e.b)) ? 1 : 0;
        case 'or': return truthy(ev(e.a)) || truthy(ev(e.b)) ? 1 : 0;
        case 'cmp': {
          const a = ev(e.a);
          const b = ev(e.b);
          const numeric = isNum(a) && isNum(b);
          const x = numeric ? num(a) : str(a);
          const y = numeric ? num(b) : str(b);
          switch (e.op) {
            case '<': return +(x < y);
            case '<=': return +(x <= y);
            case '>': return +(x > y);
            case '>=': return +(x >= y);
            case '==': return +(x === y);
            default: return +(x !== y);
          }
        }
        case 'match': { const hit = regexOf(e.b).test(str(ev(e.a))); return +(e.op === '~' ? hit : !hit); }
        case 'cond': return truthy(ev(e.c)) ? ev(e.a) : ev(e.b);
        case 'assign': {
          const v = e.op === '=' ? ev(e.right) : arith(e.op[0], num(get(e.left)), num(ev(e.right)));
          set(e.left, v);
          return v;
        }
        case 'pre': { const v = num(get(e.e)) + (e.op === '++' ? 1 : -1); set(e.e, v); return v; }
        case 'post': { const old = num(get(e.e)); set(e.e, old + (e.op === '++' ? 1 : -1)); return old; }
        case 'call': return call(e);
        default: return '';
      }
    }

    const loopBody = (s) => {
      try { run(s); } catch (x) {
        if (x instanceof Break) return false;
        if (!(x instanceof Continue)) throw x;
      }
      return true;
    };
    function run(s) {
      if (++steps > 200_000) throw new Error('stopped after 200,000 steps — is there an endless loop?');
      switch (s.t) {
        case 'block': for (const x of s.list) run(x); return;
        case 'print': out += (s.args.length ? s.args.map((a) => str(ev(a))).join(V.OFS) : fields[0]) + V.ORS; return;
        case 'printf': if (s.args.length) out += awkFormat(str(ev(s.args[0])), s.args.slice(1).map(ev)); return;
        case 'if': if (truthy(ev(s.c))) run(s.a); else if (s.b) run(s.b); return;
        case 'while': while (truthy(ev(s.c))) { if (!loopBody(s.body)) break; } return;
        case 'for':
          if (s.init) ev(s.init);
          for (; s.cond ? truthy(ev(s.cond)) : true; s.step && ev(s.step)) { if (!loopBody(s.body)) break; }
          return;
        case 'forin':
          for (const k of Object.keys(A[s.arr] || {})) { V[s.v] = k; if (!loopBody(s.body)) break; }
          return;
        case 'next': throw new Next();
        case 'exit': throw new Exit(s.e ? num(ev(s.e)) : 0);
        case 'break': throw new Break();
        case 'continue': throw new Continue();
        case 'delete': if (s.idx) delete (A[s.n] || {})[str(ev(s.idx))]; else A[s.n] = {}; return;
        default: ev(s.e);
      }
    }

    const begins = items.filter((x) => x.kind === 'BEGIN');
    const mains = items.filter((x) => x.kind === 'main');
    const ends = items.filter((x) => x.kind === 'END');
    const inRange = new Map();
    let code = 0;
    try {
      for (const b of begins) run(b.action);
      if (mains.length || ends.length) {
        for (const input of inputs) {
          V.FILENAME = input.name;
          V.FNR = 0;
          const recs = input.text.split('\n');
          if (recs[recs.length - 1] === '') recs.pop();
          for (const rec of recs) {
            V.NR++;
            V.FNR++;
            setRecord(rec);
            try {
              for (const m of mains) {
                let hit = true;
                if (m.pattern?.range) {
                  const [from, to] = m.pattern.range;
                  if (inRange.get(m)) { if (truthy(ev(to))) inRange.set(m, false); }
                  else if (truthy(ev(from))) { if (!truthy(ev(to))) inRange.set(m, true); }
                  else hit = false;
                } else if (m.pattern) hit = truthy(ev(m.pattern));
                if (hit) { if (m.action) run(m.action); else out += fields[0] + V.ORS; }
              }
            } catch (x) { if (!(x instanceof Next)) throw x; }
          }
        }
      }
      for (const e of ends) run(e.action);
    } catch (x) {
      if (!(x instanceof Exit)) throw x;
      code = x.code;
    }
    return { out, code };
  };
}
