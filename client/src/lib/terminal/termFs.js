import { getWebContainer, webContainerUnavailableReason } from '../webcontainer';

// The terminal's disk. With the browser's Node sandbox (WebContainer) it is a
// folder there ("term" plays "/"), so node, npm and docker see the same files
// as the shell. Without it (Safari, or a page that isn't cross-origin
// isolated) it lives in memory and only the shell and Python can use it.
// /home/student is saved in this browser (IndexedDB) between visits.

export const ROOT = 'term';
export const HOME = '/home/student';
export const USER = 'student';
export const HOSTNAME = 'devspaxe';

const SKIP_DIRS = new Set(['node_modules', '.npm', '.cache', '__pycache__', '.venv']);
const MAX_SAVED_FILE = 1_000_000;
const MAX_SAVED_TOTAL = 20_000_000;

const enc = new TextEncoder();
const dec = new TextDecoder();
const clean = (p) => String(p).replace(/^\/+/, '').replace(/\/+$/, '') || '.';
const parentOf = (p) => { const c = clean(p); const i = c.lastIndexOf('/'); return i < 0 ? '.' : c.slice(0, i); };

// ── backends: paths are host paths ("term/home/student/x") ──

function sandboxBackend(wc) {
  return {
    kind: 'sandbox',
    wc,
    readFile: (p) => wc.fs.readFile(clean(p), 'utf-8'),
    readBytes: (p) => wc.fs.readFile(clean(p)),
    writeFile: async (p, data) => { const d = parentOf(p); if (d !== '.') await wc.fs.mkdir(d, { recursive: true }); await wc.fs.writeFile(clean(p), data); },
    mkdir: (p) => wc.fs.mkdir(clean(p), { recursive: true }),
    readdir: async (p) => (await wc.fs.readdir(clean(p), { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })),
    rm: (p) => wc.fs.rm(clean(p), { recursive: true, force: true }),
    stat: async (p) => {
      try { await wc.fs.readdir(clean(p)); return { dir: true }; } catch { /* not a folder */ }
      try { const b = await wc.fs.readFile(clean(p)); return { dir: false, size: b.length }; } catch { return null; }
    },
  };
}

function memoryBackend() {
  const nodes = new Map([['.', { dir: true }]]); // clean path → { dir } | { data: Uint8Array }
  const ensureDir = (p) => {
    const c = clean(p);
    if (c === '.') return;
    const parts = c.split('/');
    for (let i = 1; i <= parts.length; i++) {
      const k = parts.slice(0, i).join('/');
      const n = nodes.get(k);
      if (!n) nodes.set(k, { dir: true });
      else if (!n.dir) throw new Error(`${k}: Not a directory`);
    }
  };
  const get = (p) => nodes.get(clean(p));
  return {
    kind: 'memory',
    readFile: async (p) => { const n = get(p); if (!n || n.dir) throw new Error('ENOENT'); return dec.decode(n.data); },
    readBytes: async (p) => { const n = get(p); if (!n || n.dir) throw new Error('ENOENT'); return n.data; },
    writeFile: async (p, data) => { ensureDir(parentOf(p)); nodes.set(clean(p), { data: typeof data === 'string' ? enc.encode(data) : data }); },
    mkdir: async (p) => ensureDir(p),
    readdir: async (p) => {
      const c = clean(p);
      const n = nodes.get(c);
      if (!n?.dir) throw new Error('ENOTDIR');
      const prefix = c === '.' ? '' : `${c}/`;
      const out = [];
      for (const [k, v] of nodes) if (k !== c && k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) out.push({ name: k.slice(prefix.length), dir: !!v.dir });
      return out;
    },
    rm: async (p) => { const c = clean(p); for (const k of [...nodes.keys()]) if (k === c || k.startsWith(`${c}/`)) nodes.delete(k); },
    stat: async (p) => { const n = get(p); return n ? { dir: !!n.dir, size: n.data?.length ?? 0 } : null; },
  };
}

// ── saving /home/student in this browser ──

const DB = 'devspaxe-terminal';
function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('files');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(key) {
  const db = await idb();
  return new Promise((resolve) => { const r = db.transaction('files').objectStore('files').get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => resolve(null); });
}
async function idbPut(key, value) {
  const db = await idb();
  return new Promise((resolve) => { const t = db.transaction('files', 'readwrite'); t.objectStore('files').put(value, key); t.oncomplete = resolve; t.onerror = resolve; });
}

// A few files to try things on — not lessons, just something to run.
const EXAMPLES = {
  '.bashrc': '# Runs whenever a terminal starts. Your aliases and functions go here.\nalias la=\'ls -a\'\n\n# a function: mkcd new-folder  → makes it and goes in\nmkcd() { mkdir -p "$1" && cd "$1"; }\n',
  'examples/hello.py': 'name = input("What\'s your name? ")\nprint(f"Hello, {name}!")\nfor i in range(3):\n    print("loop", i)\n',
  'examples/hello.js': "const os = require('os');\nconsole.log(`Hello from Node ${process.version} on ${os.platform()}`);\n",
  'examples/hello.c': '#include <stdio.h>\n\nint main(void) {\n    int n;\n    printf("A number: ");\n    if (scanf("%d", &n) == 1) printf("%d squared is %d\\n", n, n * n);\n    return 0;\n}\n',
  'examples/hello.cpp': '#include <iostream>\n#include <vector>\n\nint main() {\n    std::vector<int> v{3, 1, 2};\n    for (int x : v) std::cout << x * 10 << "\\n";\n}\n',
  'examples/Hello.java': 'public class Hello {\n    public static void main(String[] args) {\n        System.out.println("Hello from Java!");\n    }\n}\n',
  'examples/loop.sh': '#!/bin/sh\nfor i in 1 2 3; do\n  echo "step $i"\ndone\n',
  'examples/docker/Dockerfile': 'FROM alpine:3.20\nWORKDIR /app\nCOPY hello.txt .\nRUN echo "building..." && ls\nCMD ["cat", "hello.txt"]\n',
  'examples/docker/hello.txt': 'Hello from inside a container!\n',
  'examples/k8s/pod.yaml': 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: hello\nspec:\n  restartPolicy: Never\n  containers:\n    - name: hello\n      image: busybox:1.36\n      command: ["sh", "-c", "for i in 1 2 3; do echo hello $i; sleep 1; done"]\n',
  'examples/ci/.github/workflows/ci.yml': 'name: CI\non: push\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: node --version\n      - run: node test.js\n',
  'examples/compose/compose.yaml': 'services:\n  web:\n    build: ./web\n    environment:\n      GREETING: Hello from the web service\n    depends_on:\n      - worker\n  worker:\n    image: alpine:3.20\n    command: sh -c \'for i in 1 2 3; do echo "working on job $i"; sleep 1; done\'\n',
  'examples/compose/web/Dockerfile': 'FROM node:22-alpine\nWORKDIR /app\nCOPY server.js .\nCMD ["node", "server.js"]\n',
  'examples/compose/web/server.js': "console.log(process.env.GREETING);\nlet n = 0;\nconst t = setInterval(() => { console.log('tick', ++n); if (n === 3) clearInterval(t); }, 700);\n",
  'examples/ci/test.js': "const assert = require('assert');\nassert.strictEqual(1 + 1, 2);\nconsole.log('all tests passed');\n",
};

let shared = null;

/**
 * The one terminal disk for the page (every tab shares it, like one machine).
 * → { kind, fs (host paths), host(absPath), save(), reason }
 */
export function getTermFs() {
  if (!shared) shared = boot();
  return shared;
}

async function boot() {
  const reason = webContainerUnavailableReason();
  let backend;
  if (!reason) {
    try { backend = sandboxBackend(await getWebContainer()); } catch { backend = memoryBackend(); }
  } else backend = memoryBackend();
  const host = (abs) => `${ROOT}${abs === '/' ? '' : abs}`;

  // the machine
  for (const d of ['tmp', 'etc', 'usr/local/bin', 'var/log', `home/${USER}`, 'root']) await backend.mkdir(`${ROOT}/${d}`);
  await backend.writeFile(`${ROOT}/etc/os-release`, 'NAME="DEVSPAXE Linux"\nID=devspaxe\nPRETTY_NAME="DEVSPAXE Linux (in your browser)"\nHOME_URL="https://devspaxe.app"\n');
  await backend.writeFile(`${ROOT}/etc/hostname`, `${HOSTNAME}\n`);
  await backend.writeFile(`${ROOT}/etc/passwd`, `root:x:0:0:root:/root:/bin/sh\n${USER}:x:1000:1000:${USER}:${HOME}:/bin/sh\n`);

  // your files from last time, or the examples
  let saved = null;
  try { saved = await idbGet('home'); } catch { /* storage blocked */ }
  if (saved?.snapshot && backend.kind === 'sandbox') {
    // one call puts the whole folder back (file by file took seconds once git had written its objects)
    try { await backend.wc.mount(saved.snapshot, { mountPoint: host(HOME).replace(/^\/+/, '') }); } catch { saved = null; }
  } else if (saved?.files) {
    for (const [p, data] of Object.entries(saved.files)) await backend.writeFile(host(p), data);
  }
  if (!saved) {
    for (const [p, text] of Object.entries(EXAMPLES)) await backend.writeFile(host(`${HOME}/${p}`), text);
  }

  let timer = null;
  let saving = false;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (saving) { save(); return; }
      saving = true;
      try { await saveNow(); } finally { saving = false; }
    }, 2000);
  };
  const saveNow = async () => {
    if (backend.kind === 'sandbox') {
      try {
        const snapshot = await backend.wc.export(host(HOME).replace(/^\/+/, ''), { format: 'binary', excludes: [...SKIP_DIRS].map((d) => `**/${d}/**`) });
        if (snapshot.byteLength <= MAX_SAVED_TOTAL * 2) await idbPut('home', { version: 2, snapshot });
        return;
      } catch { /* fall back to the slow way */ }
    }
    const files = {};
    let total = 0;
    const walk = async (abs) => {
      let entries;
      try { entries = await backend.readdir(host(abs)); } catch { return; }
      for (const e of entries) {
        const p = `${abs}/${e.name}`;
        if (e.dir) { if (!SKIP_DIRS.has(e.name)) await walk(p); continue; }
        if (total > MAX_SAVED_TOTAL) return;
        try {
          const data = await backend.readBytes(host(p));
          if (data.length > MAX_SAVED_FILE) continue;
          files[p] = data;
          total += data.length;
        } catch { /* gone */ }
      }
    };
    await walk(HOME);
    try { await idbPut('home', { version: 1, files }); } catch { /* storage full or blocked */ }
  };
  const reset = async () => {
    await backend.rm(host(HOME));
    await backend.mkdir(host(HOME));
    for (const [p, text] of Object.entries(EXAMPLES)) await backend.writeFile(host(`${HOME}/${p}`), text);
    save();
  };

  return { kind: backend.kind, fs: backend, host, save, reset, reason: backend.kind === 'memory' ? (reason || 'The Node sandbox didn’t start.') : null };
}
