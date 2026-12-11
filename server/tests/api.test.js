// The execution API, with Supabase sign-in stubbed: compile-only checks,
// C, program arguments, and interactive runs (POST /api/run) that read
// input while they run. Parts needing a compiler or a JDK are skipped when
// this machine doesn't have one (toolchain.js decides, as the server does).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const net = require('node:net');
const path = require('node:path');
const toolchain = require('../toolchain');

let child;
let API;
const H = { 'Content-Type': 'application/json', Authorization: 'Bearer test' };
const hasCpp = !!toolchain.tool('cpp');
const hasJava = !!toolchain.tool('java');

before(async () => {
  const port = await new Promise((resolve) => { const s = net.createServer(); s.listen(0, () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  API = `http://localhost:${port}/api`;
  child = spawn(process.execPath, ['-e', `
    const Module = require('module');
    const load = Module._load;
    Module._load = function (req, ...rest) {
      if (req === '@supabase/supabase-js') return { createClient: () => ({ auth: { getUser: async () => ({ data: { user: { id: 'test-user' } }, error: null }) } }) };
      return load.call(this, req, ...rest);
    };
    require(${JSON.stringify(path.join(__dirname, '..', 'index.js'))});
  `], { cwd: path.join(__dirname, '..'), env: { ...process.env, PORT: String(port), SUPABASE_URL: 'http://stub', SUPABASE_ANON_KEY: 'stub' }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(`${API}/health`)).ok) return; } catch { /* starting */ }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
after(() => child?.kill());

const execute = (body) => fetch(`${API}/execute`, { method: 'POST', headers: H, body: JSON.stringify(body) }).then((r) => r.json());

// an interactive run: answer each prompt (output ending in ": " or "? ") with the next input
async function interactive(body, inputs = [], { kill = false } = {}) {
  const res = await fetch(`${API}/run`, { method: 'POST', headers: H, body: JSON.stringify(body) });
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  const r = { out: '', err: '', code: null, prompts: 0 };
  let id = null;
  const queue = [...inputs];
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    for (let i = buf.indexOf('\n'); i >= 0; i = buf.indexOf('\n')) {
      const ev = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (ev.type === 'started') { id = ev.id; if (kill) setTimeout(() => fetch(`${API}/run/${id}/kill`, { method: 'POST', headers: H }), 300); }
      else if (ev.type === 'out') {
        r.out += ev.data;
        if (queue.length && /[:?] $/.test(r.out)) {
          r.prompts += 1;
          do {
            const line = queue.shift();
            await fetch(`${API}/run/${id}/input`, { method: 'POST', headers: H, body: JSON.stringify(line === null ? { eof: true } : { data: `${line}\n` }) });
          } while (queue[0] === null);
        }
      } else if (ev.type === 'err') r.err += ev.data;
      else if (ev.type === 'exit') r.code = ev.code;
    }
  }
  return r;
}

test('C runs with arguments', { skip: !hasCpp && 'no C compiler here' }, async () => {
  const r = await execute({ language: 'c', code: '#include <stdio.h>\nint main(int c, char **v) { printf("%d %s\\n", c, v[1]); }\n', args: ['hello'] });
  assert.equal(r.output, '2 hello\n');
});

test('compileOnly reports C++ errors without running', { skip: !hasCpp && 'no C++ compiler here' }, async () => {
  const r = await execute({ language: 'cpp', code: 'int main() { return x; }\n', compileOnly: true });
  assert.notEqual(r.exitCode, 0);
  assert.match(r.error, /error/);
});

test('javac checks a named Java file', { skip: !hasJava && 'no JDK here' }, async () => {
  const r = await execute({ language: 'java', code: 'public class Hello { public static void main(String[] a) {} }\n', compileOnly: true, filename: 'Hello.java' });
  assert.equal(r.exitCode, 0, r.error);
});

test('interactive C: the prompt arrives before the input is needed', { skip: !hasCpp && 'no C compiler here' }, async () => {
  const r = await interactive({ language: 'c', code: '#include <stdio.h>\nint main(void){ int a, b; printf("First: "); scanf("%d", &a); printf("Second: "); scanf("%d", &b); printf("sum %d\\n", a + b); return 3; }\n' }, ['20', '22']);
  assert.equal(r.prompts, 2);
  assert.match(r.out, /First: Second: sum 42/);
  assert.equal(r.code, 3);
});

test('interactive C++ getline and end of input', { skip: !hasCpp && 'no C++ compiler here' }, async () => {
  const r = await interactive({ language: 'cpp', code: '#include <iostream>\n#include <string>\nint main(){ std::string s; int n = 0; std::cout << "lines: "; while (std::getline(std::cin, s)) n++; std::cout << n << " lines" << std::endl; }\n' }, ['a\nb', null]);
  assert.match(r.out, /2 lines/);
});

test('interactive Java Scanner with arguments', { skip: !hasJava && 'no JDK here' }, async () => {
  const r = await interactive({ language: 'java', filename: 'Ask.java', args: ['x'], code: 'import java.util.Scanner;\npublic class Ask { public static void main(String[] a){ Scanner s = new Scanner(System.in); System.out.print("Age: "); int n = s.nextInt(); System.out.println("next " + (n + 1) + " " + a.length); } }\n' }, ['41']);
  assert.match(r.out, /Age: next 42 1/);
});

test('a running program can be stopped', { skip: !hasCpp && 'no C compiler here' }, async () => {
  const t0 = Date.now();
  const r = await interactive({ language: 'c', code: 'int main(void){ for(;;){} }\n' }, [], { kill: true });
  assert.ok(Date.now() - t0 < 10_000);
  assert.notEqual(r.code, 0);
});

test('compile errors come back from an interactive run', { skip: !hasCpp && 'no C++ compiler here' }, async () => {
  const r = await interactive({ language: 'cpp', code: 'int main() { return y; }\n' });
  assert.notEqual(r.code, 0);
  assert.match(r.err, /error/);
});

test("input for a run that isn't yours is refused", async () => {
  const res = await fetch(`${API}/run/not-a-run/input`, { method: 'POST', headers: H, body: '{"data":"x"}' });
  assert.equal(res.status, 404);
});
