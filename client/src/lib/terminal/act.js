import { analyzePipeline } from '../pipeline';
import { runPipelineForReal } from '../pipelineRun';

// `act` — runs the GitHub Actions workflows in .github/workflows here, the
// way the real `act` does on a laptop: each job in a fresh workspace with
// your files checked out, `run:` steps executed for real (pipelineRun.js).

const SKIP = new Set(['node_modules', '.git', '__pycache__', '.venv']);

export function makeActCommand(api) {
  return async function act(args, io, ctx) {
    const tty = ctx.isTty(io);
    const c = (code, s) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
    let event = 'push';
    let jobFilter = null;
    let file = null;
    let list = false;
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === '-j' || a === '--job') jobFilter = args[++k];
      else if (a === '-W' || a === '--workflows') file = args[++k];
      else if (a === '-l' || a === '--list') list = true;
      else if (a === '--help' || a === '-h') { ctx.out(io, 'act [event] [-j job] [-W workflow.yml] [-l]\nRuns .github/workflows/*.yml from this folder — every run: step for real, in your browser.\n'); return 0; }
      else if (!a.startsWith('-')) event = a;
    }
    const wfDir = `${ctx.cwd}/.github/workflows`;
    const paths = [];
    if (file) paths.push(ctx.abs(file));
    else {
      try { for (const e of await ctx.fs.readdir(ctx.host(wfDir))) if (!e.dir && /\.ya?ml$/.test(e.name)) paths.push(`${wfDir}/${e.name}`); } catch { /* none */ }
    }
    if (!paths.length) { ctx.err(io, `Error: no workflows found in ${wfDir.replace(ctx.vars.HOME, '~')}\n(put one in .github/workflows/ci.yml — or point at it: act -W path/to/ci.yml)\n`); return 1; }

    // the project: everything here except the usual heavy folders
    const files = {};
    const walk = async (abs, rel) => {
      let entries;
      try { entries = await ctx.fs.readdir(ctx.host(abs)); } catch { return; }
      for (const e of entries) {
        if (Object.keys(files).length > 300) return;
        if (e.dir) { if (!SKIP.has(e.name)) await walk(`${abs}/${e.name}`, `${rel}${e.name}/`); continue; }
        try { files[`${rel}${e.name}`] = await ctx.fs.readFile(ctx.host(`${abs}/${e.name}`)); } catch { /* unreadable */ }
      }
    };
    await walk(ctx.cwd, '');

    let failed = false;
    for (const p of paths) {
      let text;
      try { text = await ctx.fs.readFile(ctx.host(p)); } catch { ctx.err(io, `Error: open ${p}: no such file or directory\n`); return 1; }
      const analysis = analyzePipeline(text);
      const errors = analysis.problems.filter((x) => x.level === 'error');
      if (errors.length) {
        for (const e of errors) ctx.err(io, `${p.split('/').pop()}:${e.line ?? ''}: ${e.message.replace(/`/g, '')}\n`);
        failed = true;
        continue;
      }
      const wfName = analysis.workflow?.name || p.split('/').pop();
      if (list) {
        const on = analysis.workflow?.on;
        const events = (typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on || { push: 1 })).join(',');
        const rows = analysis.levels.flatMap((lvl, i) => lvl.map((id) => `${i}      ${id}  ${analysis.jobs.find((j) => j.id === id)?.name}  ${wfName}  ${events}`));
        ctx.out(io, `Stage  Job ID  Job name  Workflow name  Events\n${rows.join('\n')}\n`);
        continue;
      }
      if (jobFilter) {
        analysis.levels = analysis.levels.map((l) => l.filter((id) => id === jobFilter)).filter((l) => l.length);
        if (!analysis.levels.length) { ctx.err(io, `Error: could not find any stages to run. View the valid jobs with \`act --list\`.\n`); return 1; }
        analysis.jobs = analysis.jobs.map((j) => (j.id === jobFilter ? { ...j, needs: [] } : j));
      }

      // print as the run moves on: new lines and status changes
      const seen = new Map(); // key → { status, steps: [{ status, lines }] }
      const tag = (r) => c('36', `[${wfName}/${r.name}]`);
      const report = (state) => {
        if (!state.runs) return;
        for (const r of state.jobs) {
          const prev = seen.get(r.key) || { status: 'queued', steps: r.steps.map(() => ({ status: 'queued', lines: 0 })) };
          if (prev.status === 'queued' && r.status !== 'queued') {
            if (r.status === 'skipped') ctx.out(io, `${tag(r)} ${c('2', `⏭  Skipped — ${r.reason || 'condition not met'}`)}\n`);
            else ctx.out(io, `${tag(r)} 🚀  Start image=${analysis.jobs.find((j) => j.id === r.jobId)?.runsOn || 'ubuntu-latest'} (your browser)\n`);
          }
          r.steps.forEach((s, i) => {
            const ps = prev.steps[i] || { status: 'queued', lines: 0 };
            if (ps.status === 'queued' && s.status === 'running') ctx.out(io, `${tag(r)}   ⭐ Run ${s.name}\n`);
            for (const line of s.lines.slice(ps.lines)) ctx.out(io, `${tag(r)}   | ${line}\n`);
            if (ps.status !== s.status && (s.status === 'success' || s.status === 'failure' || (s.status === 'skipped' && ps.status === 'running'))) {
              ctx.out(io, `${tag(r)}   ${s.status === 'success' ? c('32', '✅  Success') : s.status === 'failure' ? c('31', '❌  Failure') : c('2', '⏭  Skipped')} - ${s.name}\n`);
            }
            prev.steps[i] = { status: s.status, lines: s.lines.length };
          });
          if (prev.status !== r.status && (r.status === 'success' || r.status === 'failure')) {
            ctx.out(io, `${tag(r)} ${r.status === 'success' ? c('32', '🏁  Job succeeded') : c('31', '🏁  Job failed')}\n`);
            if (r.status === 'failure') failed = true;
          }
          prev.status = r.status;
          seen.set(r.key, prev);
        }
      };
      let why = '';
      await runPipelineForReal(analysis, {
        event, branch: 'main', files, signal: api.signal,
        onUpdate: (state) => { if (!state.runs) why = state.why; report(state); },
      });
      if (why) ctx.err(io, `${wfName}: ${why.replace(/`/g, '')}\n`);
    }
    return failed ? 1 : 0;
  };
}
