import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronRight, File, Folder, FolderOpen, Play, Upload, FilePlus, FolderPlus, RefreshCw, Download, Trash2 } from 'lucide-react';
import { HOME } from '../../lib/terminal/termFs';
import { runCommandFor } from '../../lib/terminal/blockFiles';

// The Files side of the terminal (like WebVM's and Killercoda's side panels):
// your home folder as a tree. Click a file to open it in the editor, ▶ to run
// it in the terminal, drop files from your computer to upload them.

const SKIP = new Set(['node_modules', '.npm', '.cache', '__pycache__']);
// dotfiles stay out of the way, except the ones people write themselves
const shown = (name) => !SKIP.has(name) && (!name.startsWith('.') || /^\.(github|dockerignore|gitignore|env|bashrc|profile)$/.test(name));
const tilde = (p) => (p === HOME ? '~' : p.startsWith(`${HOME}/`) ? `~${p.slice(HOME.length)}` : p);

function Node({ entry, depth, tfs, tick, cwd, onOpen, onRun, onDelete, onDownload, open, toggle }) {
  const [children, setChildren] = useState(null);
  const isOpen = open.has(entry.path);
  useEffect(() => {
    if (!entry.dir || !isOpen) return;
    let cancelled = false;
    tfs.fs.readdir(tfs.host(entry.path)).then((list) => {
      if (!cancelled) setChildren(list.filter((e) => shown(e.name)).sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1)).map((e) => ({ ...e, path: `${entry.path}/${e.name}` })));
    }).catch(() => { if (!cancelled) setChildren([]); });
    return () => { cancelled = true; };
  }, [entry, isOpen, tfs, tick]);
  const run = !entry.dir && runCommandFor(entry.path);
  const here = entry.dir && cwd === entry.path;
  return (
    <li role="treeitem" aria-expanded={entry.dir ? isOpen : undefined} aria-selected={false}>
      <div className={`group flex h-6 items-center pr-1 text-[12px] hover:bg-surface-sunk ${here ? 'text-accent' : 'text-ink-soft'}`} style={{ paddingLeft: 6 + depth * 12 }}>
        <button type="button" onClick={() => (entry.dir ? toggle(entry.path) : onOpen(entry.path))} title={tilde(entry.path)}
          className="flex min-w-0 flex-1 items-center gap-1 text-left">
          {entry.dir ? <ChevronRight size={11} aria-hidden="true" className={`shrink-0 text-ink-muted transition-transform ${isOpen ? 'rotate-90' : ''}`} /> : <span className="w-[11px] shrink-0" />}
          {entry.dir ? (isOpen ? <FolderOpen size={12} aria-hidden="true" className="shrink-0 text-accent" /> : <Folder size={12} aria-hidden="true" className="shrink-0 text-accent" />) : <File size={12} aria-hidden="true" className="shrink-0 text-ink-muted" />}
          <span className="mono truncate">{entry.name}</span>
        </button>
        <span className="hidden shrink-0 items-center group-hover:flex group-focus-within:flex">
          {run && <button type="button" onClick={() => onRun(run)} aria-label={`Run ${entry.name}`} title={`Run: ${run.replace(/^cd [^&]+&& /, '')}`} className="p-0.5 text-ink-muted hover:text-accent"><Play size={11} aria-hidden="true" /></button>}
          {!entry.dir && <button type="button" onClick={() => onDownload(entry.path)} aria-label={`Download ${entry.name}`} title="Download" className="p-0.5 text-ink-muted hover:text-ink"><Download size={11} aria-hidden="true" /></button>}
          <button type="button" onClick={() => onDelete(entry)} aria-label={`Delete ${entry.name}`} title="Delete" className="p-0.5 text-ink-muted hover:text-danger"><Trash2 size={11} aria-hidden="true" /></button>
        </span>
      </div>
      {entry.dir && isOpen && children && (
        <ul role="group">
          {children.map((c) => <Node key={c.path} entry={c} depth={depth + 1} tfs={tfs} tick={tick} cwd={cwd} onOpen={onOpen} onRun={onRun} onDelete={onDelete} onDownload={onDownload} open={open} toggle={toggle} />)}
          {!children.length && <li className="mono h-6 text-[11px] italic text-ink-muted" style={{ paddingLeft: 30 + depth * 12 }}>empty</li>}
        </ul>
      )}
    </li>
  );
}

export default function TerminalFiles({ tfs, tick, cwd, onOpen, onRun, onChanged, promptAsync, confirmAsync }) {
  const [opened, setOpened] = useState(() => new Set([HOME]));
  const [closed, setClosed] = useState(() => new Set());
  const [dropping, setDropping] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const uploadRef = useRef(null);
  const root = useMemo(() => ({ name: '~', path: HOME, dir: true }), []);
  const target = cwd?.startsWith(HOME) ? cwd : HOME; // new files go where the terminal is
  // the folder the terminal is in stays unfolded (unless you fold it)
  const open = useMemo(() => {
    const set = new Set(opened);
    if (cwd?.startsWith(HOME)) { let p = HOME; for (const seg of cwd.slice(HOME.length).split('/').filter(Boolean)) { p = `${p}/${seg}`; set.add(p); } }
    for (const p of closed) set.delete(p);
    return set;
  }, [opened, closed, cwd]);

  const toggle = useCallback((p) => {
    const isOpen = open.has(p);
    setOpened((o) => { const n = new Set(o); if (isOpen) n.delete(p); else n.add(p); return n; });
    setClosed((c) => { const n = new Set(c); if (isOpen) n.add(p); else n.delete(p); return n; });
  }, [open]);
  const changed = () => { setRefresh((r) => r + 1); onChanged?.(); tfs.save(); };

  const upload = async (files) => {
    for (const f of files) await tfs.fs.writeFile(tfs.host(`${target}/${f.name}`), new Uint8Array(await f.arrayBuffer()));
    changed();
  };
  const create = async (dir) => {
    const name = (await promptAsync(dir ? 'New folder' : 'New file', `In ${tilde(target)}`, ''))?.trim().replace(/^\/+/, '');
    if (!name) return;
    const p = `${target}/${name}`;
    if (dir) await tfs.fs.mkdir(tfs.host(p)); else { await tfs.fs.writeFile(tfs.host(p), ''); onOpen(p); }
    changed();
  };
  const remove = async (entry) => {
    if (!(await confirmAsync(`Delete ${entry.name}?`, `${tilde(entry.path)}${entry.dir ? ' and everything in it' : ''} — there’s no undo.`))) return;
    await tfs.fs.rm(tfs.host(entry.path));
    changed();
  };
  const download = async (p) => {
    const bytes = await tfs.fs.readBytes(tfs.host(p));
    const url = URL.createObjectURL(new Blob([bytes]));
    const a = document.createElement('a');
    a.href = url;
    a.download = p.split('/').pop();
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const tool = 'flex h-6 w-6 items-center justify-center text-ink-muted hover:bg-surface-sunk hover:text-ink';
  return (
    <div
      className={`flex h-full flex-col ${dropping ? 'bg-accent-wash' : ''}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDropping(true); } }}
      onDragLeave={() => setDropping(false)}
      onDrop={(e) => { e.preventDefault(); setDropping(false); if (e.dataTransfer.files.length) upload([...e.dataTransfer.files]); }}
    >
      <div className="flex h-8 shrink-0 items-center gap-0.5 border-b border-divider pl-3 pr-1">
        <span className="label mr-auto">Files</span>
        <button type="button" onClick={() => create(false)} aria-label="New file" title={`New file in ${tilde(target)}`} className={tool}><FilePlus size={13} aria-hidden="true" /></button>
        <button type="button" onClick={() => create(true)} aria-label="New folder" title={`New folder in ${tilde(target)}`} className={tool}><FolderPlus size={13} aria-hidden="true" /></button>
        <button type="button" onClick={() => uploadRef.current?.click()} aria-label="Upload files" title={`Upload into ${tilde(target)} (or drop files here)`} className={tool}><Upload size={13} aria-hidden="true" /></button>
        <button type="button" onClick={() => setRefresh((r) => r + 1)} aria-label="Refresh" title="Refresh" className={tool}><RefreshCw size={12} aria-hidden="true" /></button>
        <input ref={uploadRef} type="file" multiple className="hidden" onChange={(e) => { upload([...e.target.files]); e.target.value = ''; }} />
      </div>
      <ul role="tree" aria-label="Your files" className="min-h-0 flex-1 overflow-auto py-1">
        <Node entry={root} depth={0} tfs={tfs} tick={`${tick}-${refresh}`} cwd={cwd} onOpen={onOpen} onRun={onRun} onDelete={remove} onDownload={download} open={open} toggle={toggle} />
      </ul>
      <p className="label shrink-0 border-t border-divider px-3 py-1.5 !text-[10px] normal-case tracking-normal">{dropping ? 'Drop to upload' : 'Saved in this browser'}</p>
    </div>
  );
}
