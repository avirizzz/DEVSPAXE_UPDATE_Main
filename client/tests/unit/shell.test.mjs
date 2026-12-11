// The shell behind the terminal, Docker RUN lines, pipeline steps and pods (lib/minish.js).
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createShell, shellSyntaxError } from '../../src/lib/minish.js';
import { tempFs } from '../support/tempFs.mjs';

let t;
before(async () => { t = await tempFs(); });
after(() => t.cleanup());

const spawn = async (cmd, args, { onOutput }) => { if (cmd === 'node') { onOutput(`[node ${args.join(' ')}]\n`); return 0; } return 127; };
const newShell = (opts = {}) => createShell({ fs: t.fs, spawn, root: '', cwd: '/', commands: ['node'], ...opts });
async function run(shell, src) {
  let out = '';
  const code = await shell.run(src, { onOutput: (s) => { out += s; } });
  return { out, code };
}
const check = (src, expected) => test(src.split('\n')[0].slice(0, 70), async () => {
  const r = await run(newShell(), src);
  if (typeof expected === 'function') assert.ok(expected(r.out, r.code), `got ${JSON.stringify(r.out)} (exit ${r.code})`);
  else assert.equal(r.out, expected);
});

describe('basics', () => {
  check('echo "Hello, world"', 'Hello, world\n');
  check('NAME=Ada; echo "Hello $NAME"; echo \'not $NAME\'', 'Hello Ada\nnot $NAME\n');
  check('for i in 1 2 3; do echo "loop $i"; done', 'loop 1\nloop 2\nloop 3\n');
  check('i=0; while [ $i -lt 3 ]; do echo "w$i"; i=$((i+1)); done', 'w0\nw1\nw2\n');
  check('n=7; if [ $((n % 2)) -eq 0 ]; then echo even; elif [ $n -gt 5 ]; then echo big; else echo odd; fi', 'big\n');
  check('for f in apple banana cherry; do echo $f; done | grep an | wc -l', '1\n');
  check('total=0; for n in $(seq 1 10); do total=$((total + n)); done; echo "sum=$total"', 'sum=55\n');
  check('printf "%-6s|%3d\\n" name 42', 'name  | 42\n');
  check('false && echo no || echo fallback', 'fallback\n');
  check('cat <<EOF\nx\nEOF', 'x\n');
  check('[[ "abc" == a* ]] && echo glob', 'glob\n');
  check('exit 3; echo never', (o, c) => o === '' && c === 3);
  check('echo ~ ~/x', '/root /root/x\n');
  check('cd /; mkdir -p a/b; cd a/b; cd -; pwd', '/\n/\n');
  check('nonsense-cmd', (o, c) => c === 127 && /not found/.test(o));
  check('while true; do :; done', (o, c) => c !== 0 && /steps/.test(o));
  check('node app.js', '[node app.js]\n');
});

describe('text tools', () => {
  check("echo a,b,c | cut -d, -f2", 'b\n');
  check("echo hello world | sed 's/o/0/g'", 'hell0 w0rld\n');
  check("printf '1\\n2\\n3\\n4\\n' | sed -n '2,3p'", '2\n3\n');
  check("printf 'a 1\\nb 2\\nc 3\\n' | awk '{ s += $2 } END { print \"sum:\", s }'", 'sum: 6\n');
  check("printf 'a\\nb\\na\\n' | awk '{c[$1]++} END {for (k in c) print k, c[k]}'", 'a 2\nb 1\n');
  check("echo 'a b c' | xargs -n1 echo item", 'item a\nitem b\nitem c\n');
  check('expr 5 \\* 3', '15\n');
  check('mkdir -p f/g; touch f/a.txt f/g/b.txt; find f -name "*.txt"', 'f/a.txt\nf/g/b.txt\n');
  check('id -un && uname', 'root\nLinux\n');
  check('ls -1 f', 'a.txt\ng\n');
});

describe('scripts', () => {
  check("printf '#!/bin/sh\\necho \"$# first=$1\"\\nfor a in \"$@\"; do echo \"[$a]\"; done\\n' > s.sh; ./s.sh 'x y' z", '2 first=x y\n[x y]\n[z]\n');
  check("printf '#!/bin/sh\\necho start\\nexec \"$@\"\\necho never\\n' > e.sh; /e.sh echo via-exec", 'start\nvia-exec\n');
  check("sh -c 'echo $0 $1' me you", 'me you\n');
  check("printf 'X=42\\n' > env.sh; . ./env.sh; echo $X", '42\n');
});

describe('functions, case and aliases', () => {
  let shell = null; // one shell for the whole block: functions defined early are used later
  const step = (src, expected) => test(src.split('\n')[0].slice(0, 70), async () => {
    shell ||= newShell();
    const r = await run(shell, src);
    if (typeof expected === 'function') assert.ok(expected(r.out, r.code), `got ${JSON.stringify(r.out)} (exit ${r.code})`);
    else assert.equal(r.out, expected);
  });
  step('greet() { echo "hi $1, $# args"; }\ngreet Ada Lovelace', 'hi Ada, 2 args\n');
  step('greet Grace', 'hi Grace, 1 args\n');
  step('function add { echo $(( $1 + $2 )); }; add 2 40', '42\n');
  step('x=outer; f() { local x=inner; echo $x; }; f; echo $x', 'inner\nouter\n');
  step('f() { return 7; echo never; }; f; echo "status $?"', 'status 7\n');
  step('fact() { if [ $1 -le 1 ]; then echo 1; else echo $(( $1 * $(fact $(( $1 - 1 ))) )); fi; }; fact 5', '120\n');
  step('loop() { for i in "$@"; do echo "[$i]"; done; }; loop a "b c"', '[a]\n[b c]\n');
  step('alias greetall="echo hello"; greetall world', 'hello world\n');
  step('type greet; type greetall; type cd', "greet is a function\ngreetall is aliased to `echo hello'\ncd is a shell builtin\n");
  step('unset -f greet; greet x', (o, c) => c === 127);
  step('for f in a.py b.sh c.txt; do case "$f" in *.py) echo py;; *.sh) echo sh;; *) echo other;; esac; done', 'py\nsh\nother\n');
  step('return 1', (o, c) => c === 1 && /only/.test(o));
  step('f() { f; }; f', (o, c) => c !== 0 && /nested more than 200/.test(o));
});

describe('typing at a terminal', () => {
  test('read and cat take what is typed', async () => {
    const lines = ['Ada', 'one', 'two', null];
    const shell = newShell({ input: { line: async () => lines.shift(), all: async () => { let s = ''; for (let l = lines.shift(); l != null; l = lines.shift()) s += `${l}\n`; return s; } } });
    let out = '';
    await shell.run('read -p "Name? " n; echo "hi $n"; cat', { onOutput: (s) => { out += s; }, tty: true });
    assert.equal(out, 'hi Ada\none\ntwo\n');
  });
});

test('syntax errors name what is missing', () => {
  assert.match(shellSyntaxError('for i in 1 2; do'), /done/);
  assert.match(shellSyntaxError('if true; then'), /fi/);
  assert.match(shellSyntaxError('case x in'), /esac/);
  assert.equal(shellSyntaxError('echo ok'), null);
});
