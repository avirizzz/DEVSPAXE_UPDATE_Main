// `git` in the terminal (lib/terminal/git.js): isomorphic-git on the terminal's files.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { makeGitCommand } from '../../src/lib/terminal/git.js';
import { tempFs } from '../support/tempFs.mjs';

let t;
let git;
let cwd = '/home/student/proj';
const norm = (p) => { const parts = []; for (const s of p.split('/')) { if (!s || s === '.') continue; if (s === '..') parts.pop(); else parts.push(s); } return `/${parts.join('/')}`; };
const run = async (...args) => {
  let o = '';
  const ctx = { isTty: () => false, out: (_, s) => { o += s; }, err: (_, s) => { o += s; }, abs: (p) => norm(p.startsWith('/') ? p : `${cwd}/${p}`), get cwd() { return cwd; } };
  const code = await git(args, {}, ctx);
  return { o, code };
};
const write = (f, text) => t.fs.writeFile(`term${cwd}/${f}`, text);
const read = (f) => t.fs.readFile(`term${cwd}/${f}`);

before(async () => {
  t = await tempFs();
  git = makeGitCommand({ tfs: t.tfs });
  await t.fs.mkdir(`term${cwd}`);
});
after(() => t.cleanup());

test('outside a repository', async () => {
  const r = await run('status');
  assert.equal(r.code, 128);
  assert.match(r.o, /not a git repository/);
});

test('init, add, commit, log', async () => {
  assert.match((await run('init')).o, /Initialized empty Git repository in \/home\/student\/proj\/\.git/);
  await write('hello.txt', 'one\ntwo\nthree\n');
  await write('src/app.js', 'console.log(1)\n');
  assert.match((await run('status')).o, /Untracked files:[\s\S]*hello\.txt/);
  await run('add', '.');
  assert.match((await run('status')).o, /new file:\s+hello\.txt/);
  assert.match((await run('commit', '-m', 'first')).o, /\[main \(root-commit\) [0-9a-f]{7}\] first\n 2 files changed/);
  assert.match((await run('status')).o, /working tree clean/);
});

test('a same-size edit is noticed, diffed and staged', async () => {
  await write('hello.txt', 'one\nTWO\nthree\n');
  assert.match((await run('status')).o, /modified:\s+hello\.txt/);
  assert.match((await run('diff')).o, /@@ -1,3 \+1,3 @@\n one\n-two\n\+TWO\n three/);
  await run('add', 'hello.txt');
  assert.equal((await run('diff')).o, '');
  assert.match((await run('diff', '--staged')).o, /-two\n\+TWO/);
  await run('commit', '-m', 'shout');
  assert.match((await run('log', '--oneline')).o, /^[0-9a-f]{7} \(HEAD -> main\) shout\n[0-9a-f]{7} first\n$/);
});

test('branches: switch, commit, merge', async () => {
  await run('config', '--global', 'user.name', 'Ada Lovelace');
  await run('config', '--global', 'user.email', 'ada@example.com');
  assert.match((await run('switch', '-c', 'feature')).o, /Switched to a new branch 'feature'/);
  await write('feature.txt', 'new\n');
  await run('add', '.');
  await run('commit', '-m', 'feature');
  assert.equal((await run('branch')).o, '* feature\n  main\n');
  await run('checkout', 'main');
  assert.equal(await t.fs.stat(`term${cwd}/feature.txt`), null);
  assert.match((await run('merge', 'feature')).o, /Fast-forward/);
  assert.equal(await read('feature.txt'), 'new\n');
  assert.match((await run('log', '-n', '1')).o, /Author: Ada Lovelace <ada@example\.com>/);
});

test('restore, reset, rm, tag, show', async () => {
  await write('hello.txt', 'oops\n');
  await run('restore', 'hello.txt');
  assert.equal(await read('hello.txt'), 'one\nTWO\nthree\n');
  await write('hello.txt', 'staged\n');
  await run('add', 'hello.txt');
  await run('restore', '--staged', 'hello.txt');
  assert.doesNotMatch((await run('status')).o, /Changes to be committed/);
  await run('commit', '-am', 'via -am');
  await run('rm', 'feature.txt');
  assert.match((await run('commit', '-m', 'remove')).o, /1 deleted/);
  await run('tag', 'v1.0');
  assert.equal((await run('tag')).o, 'v1.0\n');
  assert.match((await run('show')).o, /deleted file mode[\s\S]*-new/);
});

test('.gitignore, conflicts and what a browser cannot do', async () => {
  await write('.gitignore', 'secret.txt\n');
  await write('secret.txt', 'x');
  assert.doesNotMatch((await run('status')).o, /secret\.txt/);
  const push = await run('push');
  assert.equal(push.code, 1);
  await run('switch', '-c', 'b2');
  await write('hello.txt', 'from b2\n');
  await run('commit', '-am', 'b2');
  await run('checkout', 'main');
  await write('hello.txt', 'from main\n');
  await run('commit', '-am', 'main');
  const merge = await run('merge', 'b2');
  assert.equal(merge.code, 1);
  assert.match(merge.o, /CONFLICT|Automatic merge failed/);
});
