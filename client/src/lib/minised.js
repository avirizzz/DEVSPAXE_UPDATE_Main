// A small sed for the sandbox shell: s/old/new/g (any delimiter, \1 groups,
// &, i/p flags), d, p, q, =, y/abc/xyz/, a/i/c text, line numbers, $,
// /regex/ and ranges (2,4 or /start/,/end/), ! to invert, -n, -E, -i.
// No hold space (h/H/g/G/x) or multi-line commands (N/D/P).

const POSIX = { space: '\\s', digit: '\\d', alpha: 'a-zA-Z', alnum: 'a-zA-Z0-9', upper: 'A-Z', lower: 'a-z', punct: '!-\\/:-@\\[-`{-~', xdigit: '0-9A-Fa-f', blank: ' \\t' };

function toRegExp(src, { ext, flags = '' }) {
  const s = src.replace(/\[:(\w+):\]/g, (m, k) => POSIX[k] ?? m);
  let js = '';
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (ch === '\\' && k + 1 < s.length) {
      const n = s[++k];
      if (!ext && '(){}+?|'.includes(n)) js += n; // BRE: \( \) \{ \} \+ \? \| are the special ones
      else if (n === 'n') js += '\\n';
      else if (n === 't') js += '\\t';
      else js += `\\${n}`;
    } else if (!ext && '(){}+?|'.includes(ch)) js += `\\${ch}`; // BRE: plain ( ) { } + ? | are literal
    else js += ch;
  }
  return new RegExp(js, flags);
}

function toReplacement(s) {
  let r = '';
  for (let k = 0; k < s.length; k++) {
    const ch = s[k];
    if (ch === '\\' && k + 1 < s.length) {
      const n = s[++k];
      r += /\d/.test(n) ? `$${n}` : n === 'n' ? '\n' : n === 't' ? '\t' : n === '$' ? '$$' : n;
    } else if (ch === '&') r += '$&';
    else if (ch === '$') r += '$$';
    else r += ch;
  }
  return r;
}

function parse(src, ext) {
  const cmds = [];
  let i = 0;
  const delimited = (d) => {
    let body = '';
    while (i < src.length && src[i] !== d) {
      if (src[i] === '\\' && src[i + 1] === d) { body += d === '/' ? '\\/' : d; i += 2; }
      else if (src[i] === '\\') { body += src[i] + (src[i + 1] ?? ''); i += 2; }
      else body += src[i++];
    }
    if (src[i] !== d) throw new Error(`unterminated \`${src.slice(0, 20)}'`);
    i++;
    return body;
  };
  const address = () => {
    if (src[i] === '$') { i++; return { last: true }; }
    const n = src.slice(i).match(/^\d+/);
    if (n) { i += n[0].length; return { line: Number(n[0]) }; }
    if (src[i] === '/' || src[i] === '\\') {
      const d = src[i] === '/' ? '/' : src[++i];
      i++;
      return { re: toRegExp(delimited(d), { ext }) };
    }
    return null;
  };
  while (i < src.length) {
    while (/[\s;]/.test(src[i] || '')) i++;
    if (i >= src.length) break;
    const a1 = address();
    let a2 = null;
    if (a1 && src[i] === ',') { i++; a2 = address(); if (!a2) throw new Error('unexpected `,\''); }
    while (src[i] === ' ') i++;
    let neg = false;
    if (src[i] === '!') { neg = true; i++; while (src[i] === ' ') i++; }
    const c = src[i++];
    const cmd = { a1, a2, neg, c };
    if (c === 's' || c === 'y') {
      const d = src[i++];
      const from = delimited(d);
      const to = delimited(d);
      if (c === 's') {
        let fl = '';
        while (i < src.length && /[gipI0-9]/.test(src[i])) fl += src[i++];
        cmd.re = toRegExp(from, { ext, flags: `${fl.includes('g') ? 'g' : ''}${/[iI]/.test(fl) ? 'i' : ''}` });
        cmd.rep = toReplacement(to);
        cmd.print = fl.includes('p');
      } else {
        if ([...from].length !== [...to].length) throw new Error('strings for `y\' command are different lengths');
        cmd.from = [...from];
        cmd.to = [...to];
      }
    } else if (c === 'a' || c === 'i' || c === 'c') {
      if (src[i] === '\\') i++;
      if (src[i] === '\n') i++;
      let t = '';
      while (i < src.length && src[i] !== '\n') t += src[i++];
      cmd.text = t.replace(/^\s+/, '');
    } else if (!'dpq='.includes(c || '')) {
      throw new Error(c ? `unknown command: \`${c}'` : 'missing command');
    }
    cmds.push(cmd);
  }
  return cmds;
}

/** Compile sed scripts. → (text) => output */
export function sedProgram(scripts, { quiet = false, ext = false } = {}) {
  const cmds = parse(scripts.join('\n'), ext);
  return (text) => {
    const lines = text.split('\n');
    const endsWithNewline = lines[lines.length - 1] === '';
    if (endsWithNewline) lines.pop();
    const active = new Map();
    let out = '';
    const hit = (a, line, n, last) => (a.last ? last : a.line != null ? n === a.line : a.re.test(line));
    const selected = (cmd, line, n, last) => {
      if (!cmd.a1) return true;
      if (!cmd.a2) return hit(cmd.a1, line, n, last);
      if (active.get(cmd)) {
        if (cmd.a2.line != null ? n >= cmd.a2.line : hit(cmd.a2, line, n, last)) active.set(cmd, false);
        return true;
      }
      if (hit(cmd.a1, line, n, last)) {
        if (!(cmd.a2.line != null && n >= cmd.a2.line)) active.set(cmd, true);
        return true;
      }
      return false;
    };
    for (let n = 1; n <= lines.length; n++) {
      let line = lines[n - 1];
      const last = n === lines.length;
      let del = false;
      let quit = false;
      const before = [];
      const after = [];
      for (const cmd of cmds) {
        if (selected(cmd, line, n, last) === cmd.neg) continue;
        if (cmd.c === 's') {
          const matched = line.search(cmd.re) >= 0;
          if (matched) { line = line.replace(cmd.re, cmd.rep); if (cmd.print) out += `${line}\n`; }
        } else if (cmd.c === 'y') line = [...line].map((ch) => { const k = cmd.from.indexOf(ch); return k < 0 ? ch : cmd.to[k]; }).join('');
        else if (cmd.c === 'd') { del = true; break; }
        else if (cmd.c === 'p') out += `${line}\n`;
        else if (cmd.c === '=') out += `${n}\n`;
        else if (cmd.c === 'q') { quit = true; break; }
        else if (cmd.c === 'a') after.push(cmd.text);
        else if (cmd.c === 'i') before.push(cmd.text);
        else if (cmd.c === 'c') { before.push(cmd.text); del = true; break; }
      }
      out += before.map((t) => `${t}\n`).join('');
      if (!del && !quiet) out += `${line}\n`;
      out += after.map((t) => `${t}\n`).join('');
      if (quit) break;
    }
    return endsWithNewline || !out ? out : out.replace(/\n$/, '');
  };
}
