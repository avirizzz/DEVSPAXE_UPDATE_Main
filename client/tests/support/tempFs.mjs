// A real temporary folder, seen through the interfaces the terminal code uses:
// `fs` for the shell (minish) and `tfs` (the terminal's disk) for git.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export async function tempFs() {
  const base = await fsp.mkdtemp(path.join(os.tmpdir(), 'devspaxe-test-'));
  const real = (p) => path.join(base, String(p).replace(/^term(?=\/|$)/, ''));
  const fs = {
    readFile: (p) => fsp.readFile(real(p), 'utf8'),
    readBytes: async (p) => new Uint8Array(await fsp.readFile(real(p))),
    writeFile: async (p, data) => { await fsp.mkdir(path.dirname(real(p)), { recursive: true }); await fsp.writeFile(real(p), data); },
    mkdir: (p) => fsp.mkdir(real(p), { recursive: true }),
    readdir: async (p) => (await fsp.readdir(real(p), { withFileTypes: true })).map((e) => ({ name: e.name, dir: e.isDirectory() })),
    rm: (p) => fsp.rm(real(p), { recursive: true, force: true }),
    stat: async (p) => { try { const s = await fsp.stat(real(p)); return { dir: s.isDirectory(), size: s.size }; } catch { return null; } },
  };
  return {
    base,
    fs,
    tfs: { fs, host: (p) => `term${p}`, save() {}, kind: 'memory' },
    cleanup: () => fsp.rm(base, { recursive: true, force: true }),
  };
}
