import { HOME } from './termFs';
import { unifiedHunks, ansiPaint } from './textDiff';

// `git` in the terminal: isomorphic-git (git in JavaScript) working on the
// terminal's own files, so init / add / commit / log / status / diff /
// branch / checkout / merge … really happen, in a real .git folder.
// What needs a server — clone, push, pull, fetch — can't from a browser tab.
//
// isomorphic-git decides whether a file changed from its size and modified
// time. The terminal's files don't keep times, so the "time" given here is a
// hash of the contents: any edit changes it.

let lib = null;
async function loadGit() {
  if (!lib) {
    if (typeof globalThis.Buffer === 'undefined') {
      const { Buffer } = await import('buffer');
      globalThis.Buffer = Buffer;
    }
    lib = await import('isomorphic-git');
  }
  return lib;
}

const enoent = (p) => Object.assign(new Error(`ENOENT: no such file or directory, '${p}'`), { code: 'ENOENT' });
const fnv = (bytes) => { let h = 2166136261; for (let i = 0; i < bytes.length; i++) { h ^= bytes[i]; h = Math.imul(h, 16777619); } return h >>> 0; };

function makeStat(dir, size, hash) {
  const seconds = dir ? 1 : (hash % 2_000_000_000) + 1;
  const ms = seconds * 1000;
  return {
    type: dir ? 'dir' : 'file', mode: dir ? 0o40755 : 0o100644, size, ino: 0, uid: 1000, gid: 1000, dev: 1,
    mtimeMs: ms, ctimeMs: ms, mtime: new Date(ms), ctime: new Date(ms),
    isFile: () => !dir, isDirectory: () => dir, isSymbolicLink: () => false,
  };
}

/** The terminal's files as the fs isomorphic-git expects (absolute terminal paths). */
export function gitFs(tfs) {
  const host = (p) => tfs.host(p);
  const stat = async (p) => {
    try { await tfs.fs.readdir(host(p)); return makeStat(true, 0, 0); } catch { /* not a folder */ }
    let bytes;
    try { bytes = await tfs.fs.readBytes(host(p)); } catch { throw enoent(p); }
    return makeStat(false, bytes.length, fnv(bytes));
  };
  return {
    promises: {
      readFile: async (p, opts) => {
        let bytes;
        try { bytes = await tfs.fs.readBytes(host(p)); } catch { throw enoent(p); }
        const enc = typeof opts === 'string' ? opts : opts?.encoding;
        return enc === 'utf8' || enc === 'utf-8' ? new TextDecoder().decode(bytes) : bytes;
      },
      writeFile: (p, data) => tfs.fs.writeFile(host(p), typeof data === 'string' ? data : new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data)),
      unlink: async (p) => { if (!(await tfs.fs.stat(host(p)).catch(() => null))) throw enoent(p); await tfs.fs.rm(host(p)); },
      readdir: async (p) => { try { return (await tfs.fs.readdir(host(p))).map((e) => e.name); } catch { throw enoent(p); } },
      mkdir: (p) => tfs.fs.mkdir(host(p)),
      rmdir: (p) => tfs.fs.rm(host(p)),
      stat,
      lstat: stat,
      readlink: async (p) => { throw enoent(p); },
      symlink: async () => {},
      chmod: async () => {},
    },
  };
}

// ~/.gitconfig, the [user] part (isomorphic-git only reads a repo's own config)
async function globalConfig(tfs) {
  try {
    const text = await tfs.fs.readFile(tfs.host(`${HOME}/.gitconfig`));
    const cfg = {};
    let section = '';
    for (const line of text.split('\n')) {
      const sec = line.match(/^\s*\[([\w.-]+)\]/);
      if (sec) { section = sec[1]; continue; }
      const kv = line.match(/^\s*([\w.-]+)\s*=\s*(.*?)\s*$/);
      if (kv && section) cfg[`${section}.${kv[1]}`] = kv[2].replace(/^"|"$/g, '');
    }
    return cfg;
  } catch { return {}; }
}
async function setGlobalConfig(tfs, key, value) {
  const cfg = await globalConfig(tfs);
  cfg[key] = value;
  const sections = {};
  for (const [k, v] of Object.entries(cfg)) { const i = k.lastIndexOf('.'); (sections[k.slice(0, i)] ||= []).push(`\t${k.slice(i + 1)} = ${v}`); }
  await tfs.fs.writeFile(tfs.host(`${HOME}/.gitconfig`), Object.entries(sections).map(([s, lines]) => `[${s}]\n${lines.join('\n')}\n`).join(''));
}

const short = (oid) => oid.slice(0, 7);
const rel = (root, abs) => (abs === root ? '.' : abs.startsWith(`${root}/`) ? abs.slice(root.length + 1) : null);

export function makeGitCommand(api) {
  const { tfs } = api;

  return async function git(args, io, ctx) {
    const tty = ctx.isTty(io);
    const c = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
    const paint = ansiPaint(tty);
    const out = (s) => ctx.out(io, s);
    const err = (s) => ctx.err(io, s);
    const [cmd, ...rest] = args;

    if (!cmd || cmd === 'help' || cmd === '--help') {
      out(`usage: git <command>\n\n${[
        ['init', 'Create an empty repository here'], ['status', 'What changed'], ['add', 'Stage files (git add . for all)'], ['commit -m', 'Record the staged changes'],
        ['log', 'History (--oneline)'], ['diff', 'Changes not staged yet (--staged: staged ones)'], ['show', 'One commit and its changes'],
        ['branch', 'List / create / delete (-d) branches'], ['checkout / switch', 'Move to a branch (-b / -c: a new one)'], ['merge', 'Join a branch into this one'],
        ['restore', 'Undo changes to a file (--staged: unstage)'], ['reset', 'Unstage (--hard: drop all changes)'], ['rm / mv', 'Remove / rename tracked files'],
        ['tag', 'Name a commit'], ['config', 'user.name / user.email (--global)'],
      ].map(([a, b]) => `   ${a.padEnd(18)} ${b}`).join('\n')}\n\nNot here: clone, push, pull, fetch, remote — a browser tab can't reach a git server.\n`);
      return 0;
    }
    if (cmd === '--version' || cmd === 'version') { out('git version 2.47 (isomorphic-git, in your browser)\n'); return 0; }
    if (/^(clone|push|pull|fetch|remote)$/.test(cmd)) {
      err(`git ${cmd}: a browser tab can't talk to a git server (GitHub, GitLab…), so ${cmd} isn't available here. Everything local works: init, add, commit, log, branch, merge…\n`);
      return 1;
    }
    if (cmd === 'stash') { err('git stash isn’t available here yet — commit your work on a branch instead (git switch -c wip && git commit -am wip)\n'); return 1; }

    const g = await loadGit();
    const fs = gitFs(tfs);
    const cache = {};

    if (cmd === 'config') {
      const global = rest.includes('--global');
      const list = rest.includes('--list') || rest.includes('-l');
      const words = rest.filter((a) => !a.startsWith('--') && a !== '-l');
      let dir = null;
      try { dir = await g.findRoot({ fs, filepath: ctx.cwd }); } catch { /* not in a repo */ }
      if (list) {
        const cfg = await globalConfig(tfs);
        out(Object.entries(cfg).map(([k, v]) => `${k}=${v}\n`).join(''));
        if (dir) for (const k of ['user.name', 'user.email', 'init.defaultbranch']) { const v = await g.getConfig({ fs, dir, path: k }); if (v != null) out(`${k}=${v}\n`); }
        return 0;
      }
      const [key, ...value] = words;
      if (!key) { err('usage: git config [--global] <name> [<value>]\n'); return 1; }
      if (value.length) {
        if (global || !dir) await setGlobalConfig(tfs, key, value.join(' '));
        else await g.setConfig({ fs, dir, path: key, value: value.join(' ') });
        tfs.save();
        return 0;
      }
      const v = (dir && !global ? await g.getConfig({ fs, dir, path: key }) : null) ?? (await globalConfig(tfs))[key];
      if (v == null) return 1;
      out(`${v}\n`);
      return 0;
    }

    if (cmd === 'init') {
      const target = ctx.abs(rest.find((a) => !a.startsWith('-')) || '.');
      const existed = !!(await tfs.fs.stat(tfs.host(`${target}/.git`)).catch(() => null));
      await tfs.fs.mkdir(tfs.host(target));
      await g.init({ fs, dir: target, defaultBranch: 'main' });
      out(`${existed ? 'Reinitialized existing' : 'Initialized empty'} Git repository in ${target}/.git/\n`);
      tfs.save();
      return 0;
    }

    let dir;
    try { dir = await g.findRoot({ fs, filepath: ctx.cwd }); } catch {
      err('fatal: not a git repository (or any of the parent directories): .git\n(start one here with: git init)\n');
      return 128;
    }
    const branch = await g.currentBranch({ fs, dir, fullname: false }).catch(() => null);
    const headOid = await g.resolveRef({ fs, dir, ref: 'HEAD' }).catch(() => null);
    const author = async () => {
      const gl = await globalConfig(tfs);
      const name = (await g.getConfig({ fs, dir, path: 'user.name' })) || gl['user.name'];
      const email = (await g.getConfig({ fs, dir, path: 'user.email' })) || gl['user.email'];
      if (!name || !email) err(c('2', '(no user.name / user.email set — committing as student. Set yours: git config --global user.name "Your Name")\n'));
      return { name: name || 'student', email: email || 'student@devspaxe.local' };
    };
    const pathsArg = (list) => list.map((p) => rel(dir, ctx.abs(p))).filter((p) => p != null);
    const matrix = () => g.statusMatrix({ fs, dir, cache });
    const under = (file, path) => path === '.' || file === path || file.startsWith(`${path}/`);
    const done = (code = 0) => { tfs.save(); return code; };

    switch (cmd) {
      case 'status': {
        const rows = await matrix();
        const staged = [];
        const unstaged = [];
        const untracked = [];
        for (const [f, H, W, S] of rows) {
          if (H === 0 && S !== 0) staged.push(['new file', f]);
          else if (H === 1 && S === 0) staged.push(['deleted', f]);
          else if (H === 1 && (S === 2 || S === 3)) staged.push(['modified', f]);
          if (W === 0 && S !== 0) unstaged.push(['deleted', f]);
          else if (S === 0 && W === 2) untracked.push(f);
          else if (S !== 0 && ((W === 2 && S !== 2) || (W === 1 && S === 3))) unstaged.push(['modified', f]);
        }
        if (rest.includes('-s') || rest.includes('--short')) {
          const map = new Map();
          for (const [k, f] of staged) map.set(f, [k[0].toUpperCase().replace('N', 'A'), ' ']);
          for (const [k, f] of unstaged) map.set(f, [(map.get(f) || [' '])[0], k[0].toUpperCase()]);
          for (const f of untracked) map.set(f, ['?', '?']);
          out([...map].sort().map(([f, [x, y]]) => `${c('32', x)}${c('31', y)} ${f}\n`).join(''));
          return 0;
        }
        let s = `On branch ${branch || '(detached HEAD)'}\n`;
        if (!headOid) s += '\nNo commits yet\n';
        if (staged.length) s += `\nChanges to be committed:\n  (use "git restore --staged <file>..." to unstage)\n${staged.map(([k, f]) => `\t${c('32', `${`${k}:`.padEnd(12)}${f}`)}`).join('\n')}\n`;
        if (unstaged.length) s += `\nChanges not staged for commit:\n  (use "git add <file>..." to update what will be committed)\n  (use "git restore <file>..." to discard changes in working directory)\n${unstaged.map(([k, f]) => `\t${c('31', `${`${k}:`.padEnd(12)}${f}`)}`).join('\n')}\n`;
        if (untracked.length) s += `\nUntracked files:\n  (use "git add <file>..." to include in what will be committed)\n${untracked.map((f) => `\t${c('31', f)}`).join('\n')}\n`;
        if (!staged.length && !unstaged.length && !untracked.length) s += headOid ? 'nothing to commit, working tree clean\n' : '\nnothing to commit (create/copy files and use "git add" to track)\n';
        else if (!staged.length) s += `\nno changes added to commit (use "git add" and/or "git commit -a")\n`;
        out(s);
        return 0;
      }
      case 'add': {
        const all = rest.some((a) => a === '.' || a === '-A' || a === '--all');
        const paths = all ? ['.'] : pathsArg(rest.filter((a) => !a.startsWith('-')));
        if (!paths.length) { err('Nothing specified, nothing added.\nMaybe you wanted to say \'git add .\'?\n'); return 0; }
        const rows = await matrix();
        for (const p of paths) {
          const hits = rows.filter(([f]) => under(f, p));
          if (!hits.length) { err(`fatal: pathspec '${p}' did not match any files\n`); return 128; }
          for (const [f, , W, S] of hits) {
            if (W === 0 && S !== 0) await g.remove({ fs, dir, filepath: f, cache });
            else if (W !== 0 && W !== S) await g.add({ fs, dir, filepath: f, cache });
          }
        }
        return done();
      }
      case 'rm': {
        const cached = rest.includes('--cached');
        const recursive = rest.includes('-r');
        const rows = await matrix();
        for (const p of pathsArg(rest.filter((a) => !a.startsWith('-')))) {
          const hits = rows.filter(([f, H, , S]) => (H || S) && under(f, p));
          if (!hits.length) { err(`fatal: pathspec '${p}' did not match any files\n`); return 128; }
          if (hits.length > 1 && !recursive && p !== '.') { err(`fatal: not removing '${p}' recursively without -r\n`); return 128; }
          for (const [f] of hits) {
            await g.remove({ fs, dir, filepath: f, cache });
            if (!cached) await tfs.fs.rm(tfs.host(`${dir}/${f}`)).catch(() => {});
            out(`rm '${f}'\n`);
          }
        }
        return done();
      }
      case 'mv': {
        const [from, to] = pathsArg(rest.filter((a) => !a.startsWith('-')));
        if (!from || !to) { err('usage: git mv <source> <destination>\n'); return 1; }
        const text = await tfs.fs.readBytes(tfs.host(`${dir}/${from}`)).catch(() => null);
        if (!text) { err(`fatal: bad source, source=${from}, destination=${to}\n`); return 128; }
        await tfs.fs.writeFile(tfs.host(`${dir}/${to}`), text);
        await tfs.fs.rm(tfs.host(`${dir}/${from}`));
        await g.remove({ fs, dir, filepath: from, cache });
        await g.add({ fs, dir, filepath: to, cache });
        return done();
      }
      case 'commit': {
        const msgs = [];
        let all = false;
        for (let k = 0; k < rest.length; k++) {
          const a = rest[k];
          if (a === '-m' || a === '--message') msgs.push(rest[++k] ?? '');
          else if (/^-[a-z]*m$/.test(a) && a.includes('a')) { all = true; msgs.push(rest[++k] ?? ''); }
          else if (a === '-a' || a === '--all') all = true;
          else if (a.startsWith('--message=')) msgs.push(a.slice(10));
        }
        if (all) {
          for (const [f, H, W, S] of await matrix()) {
            if (H === 1 && W === 0 && S !== 0) await g.remove({ fs, dir, filepath: f, cache });
            else if (H === 1 && W === 2 && S !== 2) await g.add({ fs, dir, filepath: f, cache });
          }
        }
        const rows = await matrix();
        const staged = rows.filter(([, H, , S]) => (H === 0 && S !== 0) || (H === 1 && S !== 1));
        if (!staged.length) {
          out(`On branch ${branch}\n${rows.some(([, H, W]) => W !== H) ? 'Changes not staged for commit — use "git add" first (or git commit -am "message")\n' : 'nothing to commit, working tree clean\n'}`);
          return 1;
        }
        if (!msgs.length) { err('Aborting commit: write a message with -m — git commit -m "what you changed"\n'); return 1; }
        const message = msgs.join('\n\n');
        const oid = await g.commit({ fs, dir, message, author: await author(), cache });
        const added = staged.filter(([, H]) => H === 0).length;
        const removed = staged.filter(([, , , S]) => S === 0).length;
        out(`[${branch}${headOid ? '' : ' (root-commit)'} ${short(oid)}] ${message.split('\n')[0]}\n ${staged.length} file${staged.length === 1 ? '' : 's'} changed${added ? `, ${added} created` : ''}${removed ? `, ${removed} deleted` : ''}\n`);
        return done();
      }
      case 'log': {
        if (!headOid) { err(`fatal: your current branch '${branch}' does not have any commits yet\n`); return 128; }
        const oneline = rest.includes('--oneline');
        const ni = rest.findIndex((a) => a === '-n' || /^-\d+$/.test(a));
        const depth = ni >= 0 ? Number(rest[ni] === '-n' ? rest[ni + 1] : rest[ni].slice(1)) : undefined;
        const ref = rest.find((a, i) => !a.startsWith('-') && !(ni >= 0 && i === ni + 1)) || 'HEAD';
        const commits = await g.log({ fs, dir, ref, depth, cache });
        const branches = await g.listBranches({ fs, dir });
        const tips = {};
        for (const b of branches) { const o = await g.resolveRef({ fs, dir, ref: b }); (tips[o] ||= []).push(b); }
        const tags = await g.listTags({ fs, dir });
        for (const t of tags) { const o = await g.resolveRef({ fs, dir, ref: t }).catch(() => null); if (o) (tips[o] ||= []).push(`tag: ${t}`); }
        const deco = (oid) => {
          const names = tips[oid] || [];
          if (!names.length && oid !== headOid) return '';
          const list = oid === headOid ? [c('1;36', `HEAD -> ${branch}`), ...names.filter((n) => n !== branch).map((n) => c(n.startsWith('tag') ? '1;33' : '1;32', n))] : names.map((n) => c(n.startsWith('tag') ? '1;33' : '1;32', n));
          return ` ${c('33', '(')}${list.join(c('33', ', '))}${c('33', ')')}`;
        };
        out(commits.map(({ oid, commit: k }) => (oneline
          ? `${c('33', short(oid))}${deco(oid)} ${k.message.split('\n')[0]}\n`
          : `${c('33', `commit ${oid}`)}${deco(oid)}\n${k.parent.length > 1 ? `Merge: ${k.parent.map(short).join(' ')}\n` : ''}Author: ${k.author.name} <${k.author.email}>\nDate:   ${new Date(k.author.timestamp * 1000).toString().replace(/ \(.*\)$/, '')}\n\n${k.message.trimEnd().split('\n').map((l) => `    ${l}`).join('\n')}\n\n`)).join('').replace(/\n\n$/, '\n'));
        return 0;
      }
      case 'diff':
      case 'show': {
        let trees;
        let header = '';
        if (cmd === 'show') {
          const ref = rest.find((a) => !a.startsWith('-')) || 'HEAD';
          let oid;
          try { oid = await g.resolveRef({ fs, dir, ref }); } catch { try { oid = await g.expandOid({ fs, dir, oid: ref }); } catch { err(`fatal: bad revision '${ref}'\n`); return 128; } }
          const { commit: k } = await g.readCommit({ fs, dir, oid });
          header = `${c('33', `commit ${oid}`)}\nAuthor: ${k.author.name} <${k.author.email}>\nDate:   ${new Date(k.author.timestamp * 1000).toString().replace(/ \(.*\)$/, '')}\n\n${k.message.trimEnd().split('\n').map((l) => `    ${l}`).join('\n')}\n\n`;
          trees = [k.parent[0] ? g.TREE({ ref: k.parent[0] }) : null, g.TREE({ ref: oid })];
        } else if (rest.includes('--staged') || rest.includes('--cached')) {
          trees = [headOid ? g.TREE({ ref: 'HEAD' }) : null, g.STAGE()];
        } else trees = [g.STAGE(), g.WORKDIR()];
        const only = pathsArg(rest.filter((a) => !a.startsWith('-') && cmd === 'diff'));
        const files = [];
        // with nothing to compare against (no commits yet, a first commit), everything is new
        const hasA = !!trees[0];
        await g.walk({
          fs, dir, cache,
          trees: hasA ? trees : [trees[1]],
          map: async (filepath, entries) => {
            const [A, B] = hasA ? entries : [null, entries[0]];
            if (filepath === '.') return undefined;
            if (filepath === '.git' || filepath.startsWith('.git/')) return null;
            const at = A ? await A.type() : null;
            const bt = B ? await B.type() : null;
            if (at === 'tree' || bt === 'tree') return undefined;
            if (only.length && !only.some((p) => under(filepath, p))) return null;
            if (cmd === 'diff' && hasA && !A) return null; // untracked: git diff doesn't show those
            if (!hasA && !B) return null;
            const ao = A ? await A.oid() : null;
            const bo = B ? await B.oid() : null;
            if (ao === bo) return null;
            // staged entries know their blob id but not the text: read it by id
            const text = async (E, oid) => new TextDecoder().decode((await E.content()) || (await g.readBlob({ fs, dir, oid, cache })).blob);
            files.push({ filepath, a: A ? await text(A, ao) : null, b: B ? await text(B, bo) : null });
            return null;
          },
        });
        let s = header;
        for (const f of files.sort((x, y) => x.filepath.localeCompare(y.filepath))) {
          const status = f.a == null ? 'new file mode 100644\n' : f.b == null ? 'deleted file mode 100644\n' : '';
          s += `${paint('h', `diff --git a/${f.filepath} b/${f.filepath}`)}\n${status ? paint('h', status.trimEnd()) + '\n' : ''}${paint('h', `--- ${f.a == null ? '/dev/null' : `a/${f.filepath}`}`)}\n${paint('h', `+++ ${f.b == null ? '/dev/null' : `b/${f.filepath}`}`)}\n`;
          s += unifiedHunks(f.a ?? '', f.b ?? '', { paint });
        }
        out(s);
        return 0;
      }
      case 'branch': {
        const del = rest.findIndex((a) => a === '-d' || a === '-D' || a === '--delete');
        if (del >= 0) {
          const name = rest[del + 1];
          if (name === branch) { err(`error: Cannot delete branch '${name}' checked out at '${dir}'\n`); return 1; }
          try { const o = await g.resolveRef({ fs, dir, ref: name }); await g.deleteBranch({ fs, dir, ref: name }); out(`Deleted branch ${name} (was ${short(o)}).\n`); } catch { err(`error: branch '${name}' not found.\n`); return 1; }
          return done();
        }
        const name = rest.find((a) => !a.startsWith('-'));
        if (name) {
          if (!headOid) { err(`fatal: Not a valid object name: '${branch}'. (make a first commit, then branch)\n`); return 128; }
          try { await g.branch({ fs, dir, ref: name }); } catch (e) { err(`fatal: ${/exists/i.test(e.message) ? `a branch named '${name}' already exists` : e.message}\n`); return 128; }
          return done();
        }
        const list = await g.listBranches({ fs, dir });
        out(list.map((b) => (b === branch ? `* ${c('32', b)}\n` : `  ${b}\n`)).join('') || (branch ? `* ${c('32', branch)}\n` : ''));
        return 0;
      }
      case 'checkout':
      case 'switch':
      case 'restore': {
        const dash = rest.indexOf('--');
        const staged = rest.includes('--staged');
        if (cmd === 'restore' || dash >= 0) {
          const files = pathsArg((dash >= 0 ? rest.slice(dash + 1) : rest).filter((a) => !a.startsWith('-')));
          if (!files.length) { err(`fatal: you must specify path(s) to restore\n`); return 128; }
          if (staged) { for (const f of files) await g.resetIndex({ fs, dir, filepath: f, cache }); return done(); }
          if (!headOid) { err('error: nothing to restore from yet — there are no commits\n'); return 1; }
          await g.checkout({ fs, dir, ref: branch || 'HEAD', filepaths: files, force: true, cache });
          return done();
        }
        const create = rest.findIndex((a) => a === '-b' || a === '-c' || a === '--create' || a === '-B');
        const name = create >= 0 ? rest[create + 1] : rest.find((a) => !a.startsWith('-'));
        if (!name) { err(`usage: git ${cmd} ${cmd === 'switch' ? '[-c] <branch>' : '[-b] <branch>'}\n`); return 1; }
        if (create >= 0) {
          if (!headOid) { await g.writeRef?.({ fs, dir, ref: 'HEAD', value: `refs/heads/${name}`, symbolic: true, force: true }); out(`Switched to a new branch '${name}'\n`); return done(); }
          try { await g.branch({ fs, dir, ref: name, checkout: true }); } catch (e) { err(`fatal: ${/exists/i.test(e.message) ? `a branch named '${name}' already exists` : e.message}\n`); return 128; }
          out(`Switched to a new branch '${name}'\n`);
          return done();
        }
        const branches = await g.listBranches({ fs, dir });
        if (!branches.includes(name)) {
          // `git checkout file` — the old way of restoring a file
          if (cmd === 'checkout' && (await tfs.fs.stat(tfs.host(ctx.abs(name))).catch(() => null)) && headOid) { await g.checkout({ fs, dir, ref: branch, filepaths: pathsArg([name]), force: true, cache }); return done(); }
          err(`error: pathspec '${name}' did not match any file(s) known to git${cmd === 'switch' ? `\nhint: to create it: git switch -c ${name}` : ''}\n`);
          return 1;
        }
        if (name === branch) { out(`Already on '${name}'\n`); return 0; }
        const dirty = (await matrix()).some(([, H, W, S]) => H === 1 && (W !== 1 || S !== 1));
        if (dirty && !rest.includes('-f') && !rest.includes('--force')) {
          err('error: Your local changes would be overwritten by checkout.\nPlease commit your changes or restore them before you switch branches.\n');
          return 1;
        }
        await g.checkout({ fs, dir, ref: name, cache, force: rest.includes('-f') || rest.includes('--force') });
        out(`Switched to branch '${name}'\n`);
        return done();
      }
      case 'merge': {
        const theirs = rest.find((a) => !a.startsWith('-'));
        if (!theirs) { err('usage: git merge <branch>\n'); return 1; }
        try {
          const r = await g.merge({ fs, dir, ours: branch, theirs, author: await author(), message: `Merge branch '${theirs}'`, cache });
          if (r.alreadyMerged) { out('Already up to date.\n'); return 0; }
          await g.checkout({ fs, dir, ref: branch, force: true, cache });
          out(r.fastForward ? `Updating ${short(headOid)}..${short(r.oid)}\nFast-forward\n` : `Merge made by the 'ort' strategy. ${c('2', `(${short(r.oid)})`)}\n`);
          return done();
        } catch (e) {
          if (e.code === 'MergeConflictError' || /conflict/i.test(e.message)) {
            const files = e.data?.filepaths || [];
            err(`${files.map((f) => `CONFLICT (content): Merge conflict in ${f}\n`).join('')}Automatic merge failed — both branches changed the same lines${files.length ? ` in ${files.join(', ')}` : ''}.\nIn this terminal, fix it by hand: edit the file on ${branch}, commit, then merge again.\n`);
            return 1;
          }
          err(`merge: ${e.message}\n`);
          return 1;
        }
      }
      case 'reset': {
        const hard = rest.includes('--hard');
        const files = pathsArg(rest.filter((a) => !a.startsWith('-') && a !== 'HEAD'));
        if (hard) {
          if (!headOid) { err('fatal: no commits to reset to\n'); return 128; }
          await g.checkout({ fs, dir, ref: branch, force: true, cache });
          for (const [f, H, , S] of await matrix()) if (H === 0 && S !== 0) await g.remove({ fs, dir, filepath: f, cache });
          const { commit: k } = await g.readCommit({ fs, dir, oid: headOid });
          out(`HEAD is now at ${short(headOid)} ${k.message.split('\n')[0]}\n`);
          return done();
        }
        const rows = await matrix();
        const targets = files.length ? rows.filter(([f]) => files.some((p) => under(f, p))) : rows.filter(([, H, , S]) => (H === 0 && S !== 0) || (H === 1 && S !== 1));
        for (const [f] of targets) await g.resetIndex({ fs, dir, filepath: f, cache });
        if (targets.length && !files.length) out(`Unstaged changes after reset:\n${targets.map(([f]) => `M\t${f}\n`).join('')}`);
        return done();
      }
      case 'tag': {
        const name = rest.find((a) => !a.startsWith('-'));
        if (!name) { out((await g.listTags({ fs, dir })).map((t) => `${t}\n`).join('')); return 0; }
        if (rest.includes('-d')) { await g.deleteTag({ fs, dir, ref: name }); out(`Deleted tag '${name}'\n`); return done(); }
        try { await g.tag({ fs, dir, ref: name }); } catch (e) { err(`fatal: ${/exists/i.test(e.message) ? `tag '${name}' already exists` : e.message}\n`); return 128; }
        return done();
      }
      case 'rev-parse': {
        if (rest.includes('--show-toplevel')) { out(`${dir}\n`); return 0; }
        if (rest.includes('--abbrev-ref')) { out(`${branch}\n`); return 0; }
        try { out(`${await g.resolveRef({ fs, dir, ref: rest.find((a) => !a.startsWith('-')) || 'HEAD' })}\n`); return 0; } catch { err('fatal: ambiguous argument\n'); return 128; }
      }
      default:
        err(`git: '${cmd}' is not a git command here. See 'git help'.\n`);
        return 1;
    }
  };
}
