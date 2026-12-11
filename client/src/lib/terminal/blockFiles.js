import { SAMPLE_PROJECT } from '../pipelineRun';
import { HOME } from './termFs';
import { runnableCode } from '../codeLanguage';

// A note's block as files in the terminal (~/notes/<note>/…), the command
// that runs it, and which file stands for which part of the block — so a
// file saved in the terminal's editor goes back into the note.

const EXT = { python: 'py', javascript: 'js', typescript: 'ts', cpp: 'cpp', 'c++': 'cpp', c: 'c', java: 'java', go: 'go', rust: 'rs', ruby: 'rb', php: 'php', bash: 'sh', shell: 'sh', sh: 'sh', html: 'html', css: 'css', sql: 'sql', json: 'json', yaml: 'yaml', markdown: 'md', kotlin: 'kt', swift: 'swift', csharp: 'cs' };
export const slug = (s, fallback) => (String(s || '').toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || fallback);
const q = (s) => (/^[\w./~-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`);

export const noteDir = (title) => `${HOME}/notes/${slug(title, 'untitled')}`;

/** → { files: { absPath: text }, links: { absPath: { blockId, field } }, cwd, command, label } | null */
export function blockFiles(block, { noteTitle = '', index = 1 } = {}) {
  const dir = noteDir(noteTitle);
  const c = block.content || {};
  const files = {};
  const links = {};
  const put = (path, text, field) => { files[path] = text ?? ''; if (field) links[path] = { blockId: block.id, field }; };

  if (block.type === 'code') {
    const lang = (block.language || 'javascript').toLowerCase();
    // A challenge block's file is the whole program: its hidden harness around the student's code.
    const code = runnableCode(c, lang, c.text || '');
    let name = `${slug(c.title, `block-${index}`)}.${EXT[lang] || 'txt'}`;
    if (lang === 'java') name = `${(code.match(/public\s+(?:final\s+)?class\s+(\w+)/) || code.match(/class\s+(\w+)/) || [])[1] || 'Main'}.java`;
    const path = `${dir}/${name}`;
    put(path, code, 'text');
    const base = name.replace(/\.[^.]+$/, '');
    const stdin = c.stdin ? ` < ${q(`${base}.input.txt`)}` : '';
    if (c.stdin) put(`${dir}/${base}.input.txt`, c.stdin, 'stdin');
    const command = {
      python: `python3 ${q(name)}${stdin}`,
      javascript: `node ${q(name)}${stdin}`,
      typescript: `npx -y tsx ${q(name)}${stdin}`,
      cpp: `g++ ${q(name)} -o ${q(base)} && ./${q(base)}${stdin}`,
      'c++': `g++ ${q(name)} -o ${q(base)} && ./${q(base)}${stdin}`,
      c: `gcc ${q(name)} -o ${q(base)} && ./${q(base)}${stdin}`,
      java: `javac ${q(name)} && java ${base}${stdin}`,
      bash: `sh ${q(name)}`, shell: `sh ${q(name)}`, sh: `sh ${q(name)}`,
    }[lang] || `cat ${q(name)}`;
    return { files, links, cwd: dir, command, label: name };
  }
  if (block.type === 'docker') {
    const name = slug(c.title, `docker-${index}`);
    const d = `${dir}/${name}`;
    put(`${d}/Dockerfile`, c.dockerfile ?? 'FROM alpine:3.20\nCMD ["echo", "Hello from a container!"]\n', 'dockerfile');
    if (c.dockerignore) put(`${d}/.dockerignore`, c.dockerignore, 'dockerignore');
    for (const [f, text] of Object.entries(c.files || {})) put(`${d}/${f}`, text, `files.${f}`);
    return { files, links, cwd: d, command: `docker build -t ${name} . && docker run --rm ${name}`, label: `${name}/Dockerfile` };
  }
  if (block.type === 'kubernetes') {
    const name = `${slug(c.title, `k8s-${index}`)}.yaml`;
    put(`${dir}/${name}`, c.yaml ?? '', 'yaml');
    return { files, links, cwd: dir, command: `kubectl apply -f ${name} && sleep 3 && kubectl get pods`, label: name };
  }
  if (block.type === 'pipeline') {
    const name = slug(c.title, `pipeline-${index}`);
    const d = `${dir}/${name}`;
    put(`${d}/.github/workflows/ci.yml`, c.yaml ?? '', 'yaml');
    for (const [f, text] of Object.entries(c.files || SAMPLE_PROJECT)) put(`${d}/${f}`, text, c.files ? `files.${f}` : null);
    return { files, links, cwd: d, command: 'act', label: `${name}/.github/workflows/ci.yml` };
  }
  if (block.type === 'dataset' && c.csv) {
    const name = c.name || `data-${index}.csv`;
    put(`${dir}/${name}`, c.csv, 'csv');
    return { files, links, cwd: dir, command: `head -n 5 ${q(name)}`, label: name };
  }
  return null;
}

export const RUNNABLE_TYPES = new Set(['code', 'docker', 'kubernetes', 'pipeline', 'dataset']);

const tilde = (p) => (p === HOME ? '~' : p.startsWith(`${HOME}/`) ? `~${p.slice(HOME.length)}` : p);

/** How to run a file, or null */
export function runCommandFor(path) {
  const name = path.split('/').pop();
  const dir = path.slice(0, path.lastIndexOf('/'));
  const base = name.replace(/\.[^.]+$/, '');
  const cd = `cd ${q(tilde(dir))} && `;
  if (name === 'Dockerfile') { const tag = (dir.split('/').pop() || 'app').toLowerCase().replace(/[^a-z0-9-]+/g, '-'); return `${cd}docker build -t ${tag} . && docker run --rm ${tag}`; }
  if (/\.py$/.test(name)) return `${cd}python3 ${q(name)}`;
  if (/\.(js|mjs|cjs)$/.test(name)) return `${cd}node ${q(name)}`;
  if (/\.sh$/.test(name)) return `${cd}sh ${q(name)}`;
  if (/\.c$/.test(name)) return `${cd}gcc ${q(name)} -o ${q(base)} && ./${q(base)}`;
  if (/\.(cpp|cc|cxx)$/.test(name)) return `${cd}g++ ${q(name)} -o ${q(base)} && ./${q(base)}`;
  if (/\.java$/.test(name)) return `${cd}javac ${q(name)} && java ${base}`;
  if (/\.ya?ml$/.test(name)) return dir.endsWith('/.github/workflows') ? `cd ${q(tilde(dir.replace(/\/\.github\/workflows$/, '')))} && act` : `${cd}kubectl apply -f ${q(name)}`;
  return null;
}
