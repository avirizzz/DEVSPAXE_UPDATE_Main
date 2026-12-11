import { parseAllDocuments } from 'yaml';
import { analyzeManifests, applyCluster, tickCluster, containerExited, containerEnv, scaleWorkload, deletePod, setImage } from '../kube';
import { makeSandboxShell } from '../sandboxShell';
import { webContainerUnavailableReason } from '../webcontainer';

// `kubectl` in the terminal, against one small cluster that lives in this
// page (the same model as the Kubernetes block: pods go Pending →
// ContainerCreating → Running, Deployments replace deleted pods, rolling
// updates, CrashLoopBackOff). Each pod's container really runs its command
// in the browser sandbox, so `kubectl logs` shows real output.

const TICK_MS = 700;
const K = { docs: new Map(), analysis: null, cluster: null, timer: null, logs: {}, execs: new Map(), created: {} };

const stopExecs = (podId) => { for (const [k, ctrl] of K.execs) if (!podId || k.startsWith(`${podId}#`)) { ctrl.abort(); K.execs.delete(k); } };

function startExecs() {
  if (!K.cluster || !K.analysis) return;
  for (const w of Object.values(K.cluster.workloads)) {
    for (const p of w.pods) {
      if (p.phase === 'Terminating') { stopExecs(p.id); continue; }
      const key = `${p.id}#${p.runs}`;
      if (!p.needsExec || K.execs.has(key)) continue;
      const ctrl = new AbortController();
      K.execs.set(key, ctrl);
      const append = (t) => { K.logs[p.id] = `${K.logs[p.id] || ''}${t}`.slice(-50_000); };
      if (p.runs > 1) K.logs[p.id] = ''; // logs are per container run; --previous isn't kept
      const { env, argv } = containerEnv(K.analysis, w.name, p.id);
      (async () => {
        const why = webContainerUnavailableReason();
        if (why) { append(`(${why})\n`); return; }
        let code;
        try {
          const { shell, stop } = await makeSandboxShell({ root: `k8s/${p.id}`, cwd: '/', env, hostname: p.id, signal: ctrl.signal });
          ctrl.signal.addEventListener('abort', stop);
          code = await shell.exec(argv, { onOutput: append });
        } catch (e) { append(`${e.message}\n`); code = 1; }
        K.execs.delete(key);
        if (!ctrl.signal.aborted && K.cluster) K.cluster = containerExited(K.cluster, w.name, p.id, code);
      })();
    }
  }
}

function ensureLoop() {
  if (K.timer || !K.cluster) return;
  K.timer = setInterval(() => {
    if (!K.cluster) { clearInterval(K.timer); K.timer = null; return; }
    K.cluster = tickCluster(K.cluster);
    startExecs();
  }, TICK_MS);
}

const age = (ticks) => { const s = Math.round(ticks * (TICK_MS / 1000)); return s < 120 ? `${s}s` : `${Math.round(s / 60)}m`; };
const sinceAge = (t) => { const s = Math.round((Date.now() - t) / 1000); return s < 120 ? `${s}s` : `${Math.round(s / 60)}m`; };
const table = (rows) => {
  if (rows.length < 2) return 'No resources found in default namespace.\n';
  const widths = rows[0].map((_, i) => Math.max(...rows.map((r) => String(r[i]).length)) + 3);
  return `${rows.map((r) => r.map((v, i) => (i === r.length - 1 ? String(v) : String(v).padEnd(widths[i]))).join('').trimEnd()).join('\n')}\n`;
};
const KIND = {
  po: 'Pod', pod: 'Pod', pods: 'Pod', deploy: 'Deployment', deployment: 'Deployment', deployments: 'Deployment',
  svc: 'Service', service: 'Service', services: 'Service', cm: 'ConfigMap', configmap: 'ConfigMap', configmaps: 'ConfigMap',
  secret: 'Secret', secrets: 'Secret', job: 'Job', jobs: 'Job', rs: 'ReplicaSet', replicaset: 'ReplicaSet', replicasets: 'ReplicaSet',
  ns: 'Namespace', namespace: 'Namespace', namespaces: 'Namespace', no: 'Node', node: 'Node', nodes: 'Node', ev: 'Event', events: 'Event',
  ing: 'Ingress', ingress: 'Ingress', ingresses: 'Ingress', statefulset: 'StatefulSet', sts: 'StatefulSet', daemonset: 'DaemonSet', ds: 'DaemonSet',
};
const LOWER = { Deployment: 'deployment.apps', StatefulSet: 'statefulset.apps', DaemonSet: 'daemonset.apps', ReplicaSet: 'replicaset.apps', Job: 'job.batch', Ingress: 'ingress.networking.k8s.io' };
const typeName = (kind) => LOWER[kind] || kind.toLowerCase();

// "deployment/web" or "deployment web"
function target(args) {
  const words = args.filter((a) => !a.startsWith('-'));
  if (words[0]?.includes('/')) { const [k, n] = words[0].split('/'); return { kind: KIND[k.toLowerCase()] || k, name: n, rest: words.slice(1) }; }
  return { kind: KIND[(words[0] || '').toLowerCase()] || null, name: words[1], rest: words.slice(2) };
}
const flag = (args, ...names) => { for (let i = 0; i < args.length; i++) { for (const n of names) { if (args[i] === n) return args[i + 1]; if (args[i].startsWith(`${n}=`)) return args[i].slice(n.length + 1); } } return undefined; };

function podRows(pods, wide) {
  const head = ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE', ...(wide ? ['IP', 'NODE'] : [])];
  return [head, ...pods.map((p, i) => [p.id, `${p.ready ? 1 : 0}/1`, p.phase, String(p.restarts), age(p.age), ...(wide ? [`10.244.0.${10 + i}`, 'devspaxe-node'] : [])])];
}
const allPods = () => (K.cluster ? Object.values(K.cluster.workloads).flatMap((w) => w.pods.map((p) => ({ ...p, workload: w.name }))) : []);
const findPod = (id) => { for (const w of Object.values(K.cluster?.workloads || {})) { const p = w.pods.find((x) => x.id === id); if (p) return { w, p }; } return null; };

export function makeKubectlCommand(api) {
  async function readManifests(ctx, file) {
    if (file === '-') return ctx.stdinOf(ctx.io);
    const abs = ctx.abs(file);
    const st = await ctx.fs.stat(ctx.host(abs)).catch(() => null);
    if (!st) throw new Error(`error: the path "${file}" does not exist`);
    if (!st.dir) return ctx.fs.readFile(ctx.host(abs));
    const parts = [];
    for (const e of (await ctx.fs.readdir(ctx.host(abs))).sort((a, b) => a.name.localeCompare(b.name))) {
      if (!e.dir && /\.(ya?ml|json)$/.test(e.name)) parts.push(await ctx.fs.readFile(ctx.host(`${abs}/${e.name}`)));
    }
    return parts.join('\n---\n');
  }

  async function apply(text, io, ctx, { verb = 'apply' } = {}) {
    const incoming = [];
    for (const doc of parseAllDocuments(text)) {
      const o = doc.errors.length ? null : doc.toJS();
      if (!o) { if (doc.errors.length) { ctx.err(io, `error: error parsing YAML: ${String(doc.errors[0].message).split('\n')[0]}\n`); return 1; } continue; }
      incoming.push({ key: `${o.kind}/${o.metadata?.name}`, kind: o.kind, name: o.metadata?.name, text: doc.toString() });
    }
    if (!incoming.length) { ctx.err(io, 'error: no objects passed to apply\n'); return 1; }
    const next = new Map(K.docs);
    for (const d of incoming) next.set(d.key, d.text);
    const analysis = analyzeManifests([...next.values()].join('\n---\n'));
    const errors = analysis.problems.filter((p) => p.level === 'error');
    if (errors.length) {
      for (const e of errors) ctx.err(io, `error: ${e.message.replace(/`/g, '"')}\n`);
      return 1;
    }
    const before = K.docs;
    const fresh = applyCluster(analysis);
    if (K.cluster) {
      // what didn't change keeps running; a new image rolls out; new replicas scale
      for (const [name, w] of Object.entries(fresh.workloads)) {
        const old = K.cluster.workloads[name];
        const key = `${w.kind}/${name}`;
        if (!old || old.kind !== w.kind) continue;
        if (before.get(key) === next.get(key)) { fresh.workloads[name] = old; continue; }
        let c = { ...K.cluster, workloads: { [name]: old } };
        if (old.images[old.rev] !== w.images[0] && w.kind !== 'Pod') c = setImage(c, name, w.images[0]);
        if (old.desired !== w.desired) c = scaleWorkload(c, name, w.desired);
        fresh.workloads[name] = c.workloads[name];
      }
      for (const name of Object.keys(K.cluster.workloads)) if (!fresh.workloads[name]) for (const p of K.cluster.workloads[name].pods) stopExecs(p.id);
      fresh.t = K.cluster.t;
      fresh.events = [...K.cluster.events, ...fresh.events.filter((e) => !K.cluster.events.some((x) => x.text === e.text))].slice(-60);
    }
    K.cluster = fresh;
    K.analysis = analysis;
    K.docs = next;
    for (const d of incoming) {
      const was = before.get(d.key);
      if (!K.created[d.key]) K.created[d.key] = Date.now();
      ctx.out(io, `${typeName(d.kind)}/${d.name} ${verb === 'create' ? 'created' : was == null ? 'created' : was === d.text ? 'unchanged' : 'configured'}\n`);
    }
    ensureLoop();
    return 0;
  }

  function remove(kind, name, io, ctx) {
    if (!K.cluster) { ctx.err(io, `Error from server (NotFound): ${kind ? `${typeName(kind)}s` : 'resource'} "${name}" not found\n`); return 1; }
    if (kind === 'Pod') {
      const hit = findPod(name);
      if (!hit) { ctx.err(io, `Error from server (NotFound): pods "${name}" not found\n`); return 1; }
      K.cluster = deletePod(K.cluster, hit.w.name, name);
      if (hit.w.kind === 'Pod') K.docs.delete(`Pod/${name}`);
      ctx.out(io, `pod "${name}" deleted\n`);
      return 0;
    }
    const key = `${kind}/${name}`;
    if (!K.docs.has(key)) { ctx.err(io, `Error from server (NotFound): ${typeName(kind)}s "${name}" not found\n`); return 1; }
    K.docs.delete(key);
    const w = K.cluster.workloads[name];
    if (w) { for (const p of w.pods) stopExecs(p.id); const c = { ...K.cluster, workloads: { ...K.cluster.workloads } }; delete c.workloads[name]; K.cluster = c; }
    if (kind === 'Service') { const c = { ...K.cluster, services: { ...K.cluster.services } }; delete c.services[name]; K.cluster = c; }
    K.analysis = analyzeManifests([...K.docs.values()].join('\n---\n'));
    ctx.out(io, `${typeName(kind)} "${name}" deleted\n`);
    return 0;
  }

  function get(args, io, ctx) {
    const what = (args.find((a) => !a.startsWith('-')) || '').toLowerCase();
    const wide = flag(args, '-o', '--output') === 'wide';
    const kinds = what === 'all' ? ['Pod', 'Service', 'Deployment'] : what.split(',').map((w) => KIND[w] || (w.includes('/') ? KIND[w.split('/')[0]] : null));
    if (!what) { ctx.err(io, 'You must specify the type of resource to get. Use "kubectl api-resources" for a complete list of supported resources.\n'); return 1; }
    let out = '';
    const named = args.filter((a) => !a.startsWith('-'))[1] || (what.includes('/') ? what.split('/')[1] : null);
    for (const kind of kinds) {
      if (!kind) { ctx.err(io, `error: the server doesn't have a resource type "${what}"\n`); return 1; }
      const prefix = what === 'all' ? `${typeName(kind)}/` : '';
      if (kind === 'Pod') {
        const pods = allPods().filter((p) => !named || p.id === named);
        if (pods.length || what !== 'all') out += table(podRows(pods, wide).map((r, i) => (i ? [prefix + r[0], ...r.slice(1)] : r)));
      } else if (kind === 'Deployment' || kind === 'StatefulSet' || kind === 'DaemonSet') {
        const ws = Object.values(K.cluster?.workloads || {}).filter((w) => w.kind === kind && (!named || w.name === named));
        if (ws.length || what !== 'all') out += table([['NAME', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'AGE'], ...ws.map((w) => { const ready = w.pods.filter((p) => p.ready).length; return [prefix + w.name, `${ready}/${w.desired}`, String(w.pods.filter((p) => p.rev === w.rev && p.phase !== 'Terminating').length), String(ready), sinceAge(K.created[`${kind}/${w.name}`] || Date.now())]; })]);
      } else if (kind === 'Service') {
        const svcs = [{ name: 'kubernetes', type: 'ClusterIP', ports: [{ port: 443 }] }, ...Object.values(K.cluster?.services || {})].filter((s) => !named || s.name === named);
        out += table([['NAME', 'TYPE', 'CLUSTER-IP', 'EXTERNAL-IP', 'PORT(S)', 'AGE'], ...svcs.map((s, i) => [prefix + s.name, s.type || 'ClusterIP', `10.96.${i === 0 ? '0.1' : `${10 + i}.${(i * 37) % 250}`}`, s.type === 'LoadBalancer' ? '<pending>' : '<none>', (s.ports || []).map((p) => `${p.port}${s.type === 'NodePort' ? `:${p.nodePort || 30000 + i}` : ''}/TCP`).join(','), sinceAge(K.created[`Service/${s.name}`] || (Date.now() - 600_000))])]);
      } else if (kind === 'Node') {
        out += table([['NAME', 'STATUS', 'ROLES', 'AGE', 'VERSION'], ['devspaxe-node', 'Ready', 'control-plane', '10m', 'v1.31.0']]);
      } else if (kind === 'Namespace') {
        out += table([['NAME', 'STATUS', 'AGE'], ['default', 'Active', '10m'], ['kube-system', 'Active', '10m']]);
      } else if (kind === 'Event') {
        out += table([['LAST SEEN', 'MESSAGE'], ...(K.cluster?.events || []).slice(-30).map((e) => [age(Math.max(0, K.cluster.t - e.t)), e.text])]);
      } else {
        const objs = (K.analysis?.objects || []).filter((o) => o.kind === kind && (!named || o.name === named));
        out += table([['NAME', kind === 'ConfigMap' || kind === 'Secret' ? 'DATA' : 'STATUS', 'AGE'], ...objs.map((o) => [prefix + o.name, kind === 'ConfigMap' || kind === 'Secret' ? String(o.keys?.length || 0) : 'Active', sinceAge(K.created[`${kind}/${o.name}`] || Date.now())])]);
      }
      if (what === 'all') out += '\n';
    }
    if (named && !out.split('\n').slice(1).some((l) => l.trim())) { ctx.err(io, `Error from server (NotFound): ${what} "${named}" not found\n`); return 1; }
    ctx.out(io, out.replace(/\n\n$/, '\n'));
    return 0;
  }

  async function watchPods(io, ctx) {
    const rows = () => podRows(allPods(), false).slice(1).map((r) => r.join('|'));
    ctx.out(io, table(podRows(allPods(), false)));
    let seen = new Set(rows());
    while (!api.aborted) {
      await new Promise((r) => setTimeout(r, TICK_MS));
      const now = rows();
      for (const r of now) if (!seen.has(r)) { const [name, ready, status, restarts, a] = r.split('|'); ctx.out(io, `${name.padEnd(28)} ${ready.padEnd(7)} ${status.padEnd(18)} ${restarts.padEnd(10)} ${a}\n`); }
      seen = new Set(now);
    }
    return 0;
  }

  function describe(args, io, ctx) {
    const { kind, name } = target(args);
    if (kind === 'Pod') {
      const hit = findPod(name);
      if (!hit) { ctx.err(io, `Error from server (NotFound): pods "${name}" not found\n`); return 1; }
      const { w, p } = hit;
      const c = w.containers?.[0] || {};
      const { env } = containerEnv(K.analysis, w.name, p.id);
      ctx.out(io, [
        `Name:             ${p.id}`, 'Namespace:        default', 'Node:             devspaxe-node/10.0.0.2',
        `Labels:           ${Object.entries(w.podLabels || {}).map(([k, v]) => `${k}=${v}`).join(',') || '<none>'}`,
        `Status:           ${p.phase}`, `Controlled By:    ${w.kind === 'Pod' ? '<none>' : `ReplicaSet/${w.name}-${w.hashes?.[p.rev] || ''}`}`,
        'Containers:', `  ${c.name || 'main'}:`, `    Image:          ${p.image}`, `    Command:        ${[...(c.command || []), ...(c.args || [])].join(' ') || '<image default>'}`,
        `    State:          ${p.phase === 'Running' ? 'Running' : p.phase === 'Completed' ? 'Terminated (Completed)' : p.phase === 'Error' ? `Terminated (Error, exit code ${p.exitCode})` : 'Waiting'}`,
        `    Ready:          ${p.ready}`, `    Restart Count:  ${p.restarts}`,
        `    Environment:    ${Object.entries(env).filter(([k]) => !/^KUBERNETES_|^HOSTNAME$/.test(k)).map(([k, v]) => `\n      ${k}: ${v}`).join('') || '<none>'}`,
        'Events:', ...(K.cluster.events.filter((e) => e.text.includes(p.id)).slice(-10).map((e) => `  ${age(Math.max(0, K.cluster.t - e.t)).padEnd(6)} ${e.text}`)),
      ].join('\n') + '\n');
      return 0;
    }
    const w = K.cluster?.workloads?.[name];
    if (w && (!kind || w.kind === kind)) {
      ctx.out(io, [`Name:               ${w.name}`, 'Namespace:          default', `Replicas:           ${w.desired} desired | ${w.pods.filter((p) => p.rev === w.rev).length} updated | ${w.pods.filter((p) => p.ready).length} available`, `StrategyType:       RollingUpdate (maxSurge 1, maxUnavailable 0)`, `Pod Template:\n  Labels: ${Object.entries(w.podLabels || {}).map(([k, v]) => `${k}=${v}`).join(',')}\n  Image:  ${w.images[w.rev]}`, 'Events:', ...K.cluster.events.filter((e) => e.text.includes(w.name)).slice(-10).map((e) => `  ${e.text}`)].join('\n') + '\n');
      return 0;
    }
    const s = K.cluster?.services?.[name];
    if (s) {
      const eps = Object.values(K.cluster.workloads).filter((x) => s.selector && Object.entries(s.selector).every(([k, v]) => x.podLabels?.[k] === v)).flatMap((x) => x.pods.filter((p) => p.ready).map((p, i) => `10.244.0.${10 + i}`));
      ctx.out(io, `Name:              ${s.name}\nType:              ${s.type}\nSelector:          ${Object.entries(s.selector || {}).map(([k, v]) => `${k}=${v}`).join(',')}\nPort:              ${(s.ports || []).map((p) => `${p.port}/TCP → ${p.targetPort}`).join(', ')}\nEndpoints:         ${eps.join(',') || '<none>  (no ready pods match the selector)'}\n`);
      return 0;
    }
    ctx.err(io, `Error from server (NotFound): ${kind ? `${typeName(kind)}s` : 'resource'} "${name}" not found\n`);
    return 1;
  }

  async function logs(args, io, ctx) {
    const follow = args.includes('-f') || args.includes('--follow');
    const words = args.filter((a) => !a.startsWith('-'));
    let id = words[0] || '';
    if (id.includes('/')) { const [k, n] = id.split('/'); const w = KIND[k] !== 'Pod' ? K.cluster?.workloads?.[n] : null; id = w ? w.pods.find((p) => p.phase !== 'Terminating')?.id || '' : n; }
    const hit = findPod(id);
    if (!hit) { ctx.err(io, `error: pods "${id}" not found\n`); return 1; }
    if (/Pending|ContainerCreating/.test(hit.p.phase) && !follow) { ctx.err(io, `Error from server (BadRequest): container "${hit.w.containers?.[0]?.name || 'main'}" in pod "${id}" is waiting to start: ContainerCreating\n`); return 1; }
    let shown = 0;
    const print = () => { const t = K.logs[id] || ''; if (t.length > shown) { ctx.out(io, t.slice(shown)); shown = t.length; } else if (t.length < shown) shown = 0; };
    print();
    if (!follow) return 0;
    while (!api.aborted) {
      await new Promise((r) => setTimeout(r, 200));
      print();
      const now = findPod(id);
      if (!now || /Completed|Error/.test(now.p.phase)) { print(); break; }
    }
    return 0;
  }

  async function execInPod(args, io, ctx) {
    const dash = args.indexOf('--');
    const before = dash < 0 ? args : args.slice(0, dash);
    const cmd = dash < 0 ? before.filter((a) => !a.startsWith('-')).slice(1) : args.slice(dash + 1);
    const id = before.filter((a) => !a.startsWith('-'))[0];
    const hit = findPod(id || '');
    if (!hit) { ctx.err(io, `Error from server (NotFound): pods "${id}" not found\n`); return 1; }
    if (hit.p.phase !== 'Running') { ctx.err(io, `error: cannot exec into a container in a completed pod; current phase is ${hit.p.phase}\n`); return 1; }
    const { env } = containerEnv(K.analysis, hit.w.name, hit.p.id);
    const interactive = before.some((a) => /^-[it]+$/.test(a));
    if (interactive && cmd.length === 1 && /^(\/bin\/)?(sh|bash|ash)$/.test(cmd[0])) return api.containerShell(`k8s/${id}`, { env, hostname: id });
    const { shell, stop } = await makeSandboxShell({ root: `k8s/${id}`, cwd: '/', env, hostname: id, signal: api.signal });
    try { return await shell.exec(cmd, { onOutput: (t) => ctx.out(io, t) }); } finally { stop(); }
  }

  async function rolloutStatus(name, io, ctx) {
    const w0 = K.cluster?.workloads?.[name];
    if (!w0) { ctx.err(io, `Error from server (NotFound): deployments.apps "${name}" not found\n`); return 1; }
    let last = '';
    for (let i = 0; i < 80 && !api.aborted; i++) {
      const w = K.cluster.workloads[name];
      const updated = w.pods.filter((p) => p.rev === w.rev && p.ready).length;
      const old = w.pods.filter((p) => p.rev !== w.rev && p.phase !== 'Terminating').length;
      if (updated >= w.desired && !old) { ctx.out(io, `deployment "${name}" successfully rolled out\n`); return 0; }
      const msg = old ? `Waiting for deployment "${name}" rollout to finish: ${old} old replicas are pending termination...` : `Waiting for deployment "${name}" rollout to finish: ${updated} of ${w.desired} updated replicas are available...`;
      if (msg !== last) { ctx.out(io, `${msg}\n`); last = msg; }
      await new Promise((r) => setTimeout(r, TICK_MS));
    }
    if (!api.aborted) ctx.err(io, `error: deployment "${name}" exceeded its progress deadline — see kubectl describe deployment ${name}\n`);
    return 1;
  }

  const HELP = `kubectl controls a small Kubernetes cluster that runs in this page.

 apply -f FILE|DIR       create or update objects from YAML
 get pods|deploy|svc|all  list (-o wide, -w to watch pods)
 describe pod|deploy|svc NAME
 logs POD [-f]           a pod's output (deploy/NAME works too)
 exec POD -- CMD         run a command in a pod (-it POD -- sh: a shell)
 delete pod NAME | -f FILE | deploy NAME
 scale deploy NAME --replicas=N
 set image deploy/NAME CONTAINER=IMAGE   then: rollout status deploy/NAME
 run NAME --image=IMG [-- CMD…]   create deployment NAME --image=IMG
 expose deploy NAME --port=80
`;

  return async function kubectl(args, io, ctx) {
    const c = { ...ctx, io };
    const [verb, ...rest] = args;
    try {
      switch (verb) {
        case undefined: case 'help': case '--help': case '-h': ctx.out(io, HELP); return 0;
        case 'version': ctx.out(io, 'Client Version: v1.31.0\nServer Version: v1.31.0 (DEVSPAXE — a cluster in your browser)\n'); return 0;
        case 'cluster-info': ctx.out(io, 'Kubernetes control plane is running at https://127.0.0.1:6443 (in this page)\n'); return 0;
        case 'config': ctx.out(io, rest[0] === 'current-context' ? 'devspaxe\n' : 'contexts: devspaxe (the cluster in this page)\n'); return 0;
        case 'api-resources': ctx.out(io, 'NAME          SHORTNAMES   KIND\npods          po           Pod\ndeployments   deploy       Deployment\nservices      svc          Service\nconfigmaps    cm           ConfigMap\nsecrets                    Secret\njobs                       Job\nnodes         no           Node\nevents        ev           Event\n'); return 0;
        case 'apply': case 'create': {
          const file = flag(rest, '-f', '--filename');
          if (verb === 'create' && !file && rest[0] === 'deployment') {
            const name = rest[1];
            const image = flag(rest, '--image') || 'nginx:1.27';
            const replicas = Number(flag(rest, '--replicas') || 1);
            return apply(`apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: ${name}\n  labels:\n    app: ${name}\nspec:\n  replicas: ${replicas}\n  selector:\n    matchLabels:\n      app: ${name}\n  template:\n    metadata:\n      labels:\n        app: ${name}\n    spec:\n      containers:\n        - name: ${image.split('/').pop().split(':')[0]}\n          image: ${image}\n`, io, c, { verb });
          }
          if (!file) { ctx.err(io, `error: must specify one of -f and -k\n`); return 1; }
          return apply(await readManifests(c, file), io, c, { verb });
        }
        case 'run': {
          const name = rest.find((a) => !a.startsWith('-'));
          const image = flag(rest, '--image');
          if (!name || !image) { ctx.err(io, 'error: kubectl run NAME --image=IMAGE [-- COMMAND args…]\n'); return 1; }
          const dash = rest.indexOf('--');
          const cmd = dash < 0 ? [] : rest.slice(dash + 1);
          const restart = flag(rest, '--restart') || 'Always';
          return apply(`apiVersion: v1\nkind: Pod\nmetadata:\n  name: ${name}\n  labels:\n    run: ${name}\nspec:\n  restartPolicy: ${restart}\n  containers:\n    - name: ${name}\n      image: ${image}\n${cmd.length ? `      command: ${JSON.stringify(cmd)}\n` : ''}`, io, c);
        }
        case 'expose': {
          const { name } = target(rest);
          const w = K.cluster?.workloads?.[name];
          if (!w) { ctx.err(io, `Error from server (NotFound): deployments.apps "${name}" not found\n`); return 1; }
          const port = Number(flag(rest, '--port') || 80);
          const type = flag(rest, '--type') || 'ClusterIP';
          return apply(`apiVersion: v1\nkind: Service\nmetadata:\n  name: ${name}\nspec:\n  type: ${type}\n  selector:\n${Object.entries(w.podLabels).map(([k, v]) => `    ${k}: ${v}`).join('\n')}\n  ports:\n    - port: ${port}\n      targetPort: ${Number(flag(rest, '--target-port') || port)}\n`, io, c);
        }
        case 'get': return rest.includes('-w') || rest.includes('--watch') ? watchPods(io, c) : get(rest, io, c);
        case 'describe': return describe(rest, io, c);
        case 'logs': return logs(rest, io, c);
        case 'exec': return execInPod(rest, io, c);
        case 'delete': {
          const file = flag(rest, '-f', '--filename');
          if (file) {
            let code = 0;
            for (const doc of parseAllDocuments(await readManifests(c, file))) { const o = doc.toJS(); if (o?.kind) code = remove(o.kind, o.metadata?.name, io, c) || code; }
            return code;
          }
          if (rest[0] === 'all' && rest.includes('--all')) { for (const key of [...K.docs.keys()]) { const [k, n] = key.split('/'); remove(k, n, io, c); } return 0; }
          const { kind, name } = target(rest);
          if (!kind || !name) { ctx.err(io, 'error: resource(s) were provided, but no name was specified\n'); return 1; }
          return remove(kind, name, io, c);
        }
        case 'scale': {
          const { name } = target(rest);
          const n = Number(flag(rest, '--replicas'));
          if (!K.cluster?.workloads?.[name] || !Number.isFinite(n)) { ctx.err(io, `error: kubectl scale deploy NAME --replicas=N\n`); return 1; }
          K.cluster = scaleWorkload(K.cluster, name, n);
          ctx.out(io, `deployment.apps/${name} scaled\n`);
          return 0;
        }
        case 'set': {
          if (rest[0] !== 'image') { ctx.err(io, 'error: only `kubectl set image` is supported here\n'); return 1; }
          const { name, rest: more } = target(rest.slice(1));
          const assign = more.find((a) => a.includes('='));
          if (!K.cluster?.workloads?.[name] || !assign) { ctx.err(io, 'error: kubectl set image deployment/NAME CONTAINER=IMAGE\n'); return 1; }
          K.cluster = setImage(K.cluster, name, assign.split('=')[1]);
          ctx.out(io, `deployment.apps/${name} image updated\n`);
          return 0;
        }
        case 'rollout': {
          const { name } = target(rest.slice(1));
          if (rest[0] === 'status') return rolloutStatus(name, io, c);
          if (rest[0] === 'restart') { const w = K.cluster?.workloads?.[name]; if (!w) { ctx.err(io, `Error from server (NotFound): deployments.apps "${name}" not found\n`); return 1; } K.cluster = setImage(K.cluster, name, `${w.images[w.rev]}`.replace(/(@restart\d+)?$/, `@restart${Date.now() % 1000}`)); ctx.out(io, `deployment.apps/${name} restarted\n`); return 0; }
          ctx.err(io, 'error: kubectl rollout status|restart deployment/NAME\n');
          return 1;
        }
        case 'top': ctx.out(io, table([['NAME', 'CPU(cores)', 'MEMORY(bytes)'], ...allPods().filter((p) => p.phase === 'Running').map((p, i) => [p.id, `${2 + (i * 3) % 9}m`, `${12 + (i * 7) % 40}Mi`])])); return 0;
        case 'port-forward': ctx.err(io, 'port-forward: the cluster lives in this page, so there’s no port on your machine to forward to. Use kubectl logs / exec to look inside.\n'); return 1;
        default: ctx.err(io, `error: unknown command "${verb}" for "kubectl"\nRun 'kubectl help' for usage.\n`); return 1;
      }
    } catch (e) {
      ctx.err(io, `${e.message}\n`);
      return 1;
    }
  };
}

export const kubeState = () => K;
