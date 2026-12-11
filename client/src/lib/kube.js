import { parseAllDocuments, LineCounter } from 'yaml';

// Kubernetes manifests for the Kubernetes block: check them the way the API
// server (and a careful reviewer) would, see how the objects connect
// (Ingress → Service → Pods ← Deployment, ConfigMaps feeding in), and run
// them on a pretend cluster — scale, kill pods, roll out a new image, send
// traffic — to watch what Kubernetes does about it.

const API_VERSION = {
  Pod: 'v1', Service: 'v1', ConfigMap: 'v1', Secret: 'v1', Namespace: 'v1', PersistentVolumeClaim: 'v1', ServiceAccount: 'v1',
  Deployment: 'apps/v1', StatefulSet: 'apps/v1', DaemonSet: 'apps/v1', ReplicaSet: 'apps/v1',
  Job: 'batch/v1', CronJob: 'batch/v1', Ingress: 'networking.k8s.io/v1', HorizontalPodAutoscaler: 'autoscaling/v2', NetworkPolicy: 'networking.k8s.io/v1',
};
const WORKLOADS = new Set(['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job', 'CronJob', 'Pod']);
const DNS = /^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$/;

const matches = (selector, labels) => !!selector && Object.keys(selector).length > 0 && Object.entries(selector).every(([k, v]) => labels?.[k] === v);
const tagOf = (image) => { const last = String(image || '').split('@')[0].split('/').pop(); return last.includes(':') ? last.split(':').pop() : null; };

function podTemplate(kind, spec) {
  if (kind === 'Pod') return { labels: null, spec };
  if (kind === 'CronJob') return { labels: spec?.jobTemplate?.spec?.template?.metadata?.labels || {}, spec: spec?.jobTemplate?.spec?.template?.spec };
  return { labels: spec?.template?.metadata?.labels || {}, spec: spec?.template?.spec };
}

/**
 * A lone container (or a list of them, or a pod's spec) is fine: it gets the
 * minimum Pod around it, so `- name: hello / image: busybox / command: […]`
 * can run and show its logs.
 * → { text, offset, kind: null | 'container' | 'containers' | 'podspec', wrapper }
 */
export function wrapKubeSnippet(text) {
  const src = String(text || '');
  let parsed = null;
  try { const docs = parseAllDocuments(src); if (docs.length === 1 && !docs[0].errors.length) parsed = docs[0].toJS(); } catch { /* reported by analyze */ }
  const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const lines = src.replace(/\n+$/, '').split('\n');
  const indent = (n, first) => `${lines.map((l, i) => (i === 0 && first != null ? first : ' '.repeat(n)) + l).join('\n')}\n`;
  const POD = 'apiVersion: v1\nkind: Pod\nmetadata:\n  name: demo\n  labels:\n    app: demo\nspec:\n';
  const wrap = (prefix, body, kind) => ({ text: prefix + body, offset: prefix.split('\n').length - 1, kind, wrapper: prefix });
  if (Array.isArray(parsed) && parsed.length && parsed.every((c) => isObj(c) && 'image' in c)) return wrap(`${POD}  restartPolicy: Never\n  containers:\n`, indent(4), 'containers');
  if (isObj(parsed) && !('kind' in parsed)) {
    if ('image' in parsed) return wrap(`${POD}  restartPolicy: Never\n  containers:\n`, indent(6, '    - '), 'container');
    if ('containers' in parsed) return wrap(POD, indent(2), 'podspec');
  }
  return { text: src, offset: 0, kind: null, wrapper: '' };
}

const atobSafe = (v) => { try { return decodeURIComponent(escape(atob(String(v)))); } catch { return String(v); } };

/** → { problems: [{ level, line, message }], objects: [...] }  (snippet: quieter about production concerns) */
export function analyzeManifests(text, { snippet = false } = {}) {
  const problems = [];
  const add = (level, line, message) => problems.push({ level, line, message });
  const lc = new LineCounter();
  const docs = parseAllDocuments(String(text || ''), { lineCounter: lc, prettyErrors: true });
  const objects = [];

  for (const doc of Array.isArray(docs) ? docs : [docs]) {
    const lineOf = (...path) => {
      for (let p = path; p.length; p = p.slice(0, -1)) { const n = doc.getIn(p, true); if (n?.range) return lc.linePos(n.range[0]).line; }
      return doc.contents?.range ? lc.linePos(doc.contents.range[0]).line : 1;
    };
    for (const e of doc.errors) add('error', e.linePos?.[0]?.line ?? null, e.code === 'BAD_INDENT' ? 'The indentation is off here — line it up with its neighbours (spaces, not tabs).' : e.code === 'TAB_AS_INDENT' ? 'YAML doesn’t allow tabs — use spaces.' : String(e.message).split('\n')[0]);
    if (doc.errors.length) continue;
    const o = doc.toJS();
    if (o == null) continue;
    const line = lineOf();
    if (typeof o !== 'object' || Array.isArray(o)) { add('error', line, 'Each document (between ---) should be one Kubernetes object.'); continue; }
    const { kind, apiVersion, metadata = {}, spec = {} } = o;
    if (!kind) { add('error', line, 'Missing `kind:` — what is this? Deployment, Service, ConfigMap…'); continue; }
    if (!apiVersion) add('error', line, `Missing \`apiVersion:\` — a ${kind} uses \`apiVersion: ${API_VERSION[kind] || 'v1'}\`.`);
    else if (API_VERSION[kind] && apiVersion !== API_VERSION[kind]) add('error', lineOf('apiVersion'), `A ${kind} lives in \`${API_VERSION[kind]}\`, not \`${apiVersion}\`.`);
    if (!API_VERSION[kind]) add('warning', lineOf('kind'), `\`${kind}\` isn’t a built-in kind${/^(deployment|service|pod|configmap|secret|ingress)$/i.test(kind) ? ` — kinds are case-sensitive: ${kind[0].toUpperCase()}${kind.slice(1)}` : ''}.`);
    const name = metadata.name;
    if (!name) add('error', lineOf('metadata'), `Missing \`metadata.name\` — every ${kind} needs a name.`);
    else if (!DNS.test(String(name)) || String(name).length > 253) add('error', lineOf('metadata', 'name'), `\`${name}\` isn’t a valid name — lowercase letters, numbers and - only (no _ or capitals).`);
    const obj = { kind, name: String(name || ''), line, labels: metadata.labels || {}, raw: o, lineOf };

    if (WORKLOADS.has(kind)) {
      const tpl = podTemplate(kind, spec);
      obj.podLabels = kind === 'Pod' ? metadata.labels || {} : tpl.labels;
      obj.selector = kind === 'Pod' ? null : spec.selector?.matchLabels || null;
      obj.replicas = kind === 'Deployment' || kind === 'StatefulSet' || kind === 'ReplicaSet' ? (spec.replicas ?? 1) : kind === 'DaemonSet' ? 3 : 1;
      obj.containers = (tpl.spec?.containers || []).map((c, ci) => ({ ...c, name: c.name || (snippet ? `main${ci || ''}` : c.name), ports: c.ports || [] }));
      obj.restartPolicy = tpl.spec?.restartPolicy || (kind === 'Job' || kind === 'CronJob' ? 'Never' : 'Always');
      obj.volumes = tpl.spec?.volumes || [];
      if (kind !== 'Pod' && kind !== 'Job' && kind !== 'CronJob') {
        if (!obj.selector) add('error', lineOf('spec'), `A ${kind} needs \`spec.selector.matchLabels\` — it’s how it finds its own pods.`);
        else if (!matches(obj.selector, obj.podLabels)) add('error', lineOf('spec', 'selector'), `\`selector\` (${Object.entries(obj.selector).map(([k, v]) => `${k}: ${v}`).join(', ')}) doesn’t match the pod template’s labels (${Object.entries(obj.podLabels || {}).map(([k, v]) => `${k}: ${v}`).join(', ') || 'none'}) — Kubernetes rejects this.`);
      }
      const cpath = kind === 'Pod' ? ['spec', 'containers'] : kind === 'CronJob' ? ['spec', 'jobTemplate', 'spec', 'template', 'spec', 'containers'] : ['spec', 'template', 'spec', 'containers'];
      if (!obj.containers.length) add('error', lineOf(...cpath), `${kind} \`${obj.name}\` has no containers — add at least one with a name and an image.`);
      obj.containers.forEach((c, i) => {
        const cl = lineOf(...cpath, i);
        if (!c.name) add('error', cl, 'Each container needs a `name:`.');
        if (!c.image) add('error', cl, `Container \`${c.name || i + 1}\` has no \`image:\`.`);
        else if (!tagOf(c.image) || tagOf(c.image) === 'latest') add('warning', lineOf(...cpath, i, 'image'), `\`${c.image}\` ${tagOf(c.image) ? 'is :latest' : 'has no tag'} — pin a version so every pod runs the same thing and rollbacks work.`);
        if (!snippet && !c.resources?.requests && !c.resources?.limits) add('warning', cl, `Container \`${c.name || i + 1}\` sets no resources — add requests (what it needs, for scheduling) and limits (the most it may use).`);
        if (!snippet && kind !== 'Job' && kind !== 'CronJob' && c.ports?.length && !c.readinessProbe) add('info', cl, `Container \`${c.name || i + 1}\` has no readinessProbe — Kubernetes will send traffic as soon as it starts, before it’s actually ready.`);
        for (const p of c.ports || []) if (!Number.isInteger(p.containerPort)) add('error', lineOf(...cpath, i, 'ports'), '`containerPort` must be a number.');
      });
      if ((kind === 'Deployment' || kind === 'StatefulSet') && obj.replicas === 1) add('info', lineOf('spec', 'replicas'), `\`${obj.name}\` runs one replica — while it restarts or updates, nothing is serving. Use 2+ for anything people rely on.`);
    } else if (kind === 'Service') {
      obj.selector = spec.selector || null;
      obj.type = spec.type || 'ClusterIP';
      obj.ports = (spec.ports || []).map((p) => ({ ...p, targetPort: p.targetPort ?? p.port }));
      if (!obj.ports.length) add('error', lineOf('spec'), `Service \`${obj.name}\` has no \`ports:\`.`);
      for (const p of obj.ports) if (obj.type === 'NodePort' && p.nodePort && (p.nodePort < 30000 || p.nodePort > 32767)) add('error', lineOf('spec', 'ports'), `nodePort ${p.nodePort} is out of range — it has to be 30000–32767.`);
    } else if (kind === 'Ingress') {
      obj.backends = [];
      for (const r of spec.rules || []) for (const p of r.http?.paths || []) {
        const b = p.backend?.service;
        if (b) obj.backends.push({ host: r.host || '*', path: p.path || '/', service: b.name, port: b.port?.number ?? b.port?.name });
        if (!p.pathType) add('error', lineOf('spec', 'rules'), 'Each Ingress path needs `pathType:` (Prefix or Exact).');
      }
      if (spec.defaultBackend?.service) obj.backends.push({ host: '*', path: '(default)', service: spec.defaultBackend.service.name, port: spec.defaultBackend.service.port?.number });
    } else if (kind === 'ConfigMap' || kind === 'Secret') {
      obj.keys = [...Object.keys(o.data || {}), ...Object.keys(o.stringData || {})];
      obj.data = { ...Object.fromEntries(Object.entries(o.data || {}).map(([k, v]) => [k, kind === 'Secret' ? atobSafe(v) : String(v)])), ...Object.fromEntries(Object.entries(o.stringData || {}).map(([k, v]) => [k, String(v)])) };
      if (kind === 'Secret') for (const [k, v] of Object.entries(o.data || {})) {
        if (!/^[A-Za-z0-9+/]*={0,2}$/.test(String(v)) || String(v).length % 4) add('error', lineOf('data', k), `Secret \`data.${k}\` isn’t base64 — encode it (echo -n value | base64) or put plain text under \`stringData:\`.`);
      }
    } else if (kind === 'HorizontalPodAutoscaler') {
      obj.target = spec.scaleTargetRef || {};
      obj.min = spec.minReplicas ?? 1;
      obj.max = spec.maxReplicas;
      if (!obj.max) add('error', lineOf('spec'), 'An HPA needs `maxReplicas:`.');
    }
    objects.push(obj);
  }

  // how they connect
  const seen = new Set();
  for (const o of objects) {
    const key = `${o.kind}/${o.name}`;
    if (o.name && seen.has(key)) add('error', o.line, `There are two ${o.kind}s called \`${o.name}\` — names must be unique per kind.`);
    seen.add(key);
  }
  const workloads = objects.filter((o) => WORKLOADS.has(o.kind));
  const byName = (kind, name) => objects.find((o) => o.kind === kind && o.name === name);
  for (const svc of objects.filter((o) => o.kind === 'Service')) {
    if (!svc.selector) { add('info', svc.line, `Service \`${svc.name}\` has no selector, so it won’t pick up pods by itself.`); continue; }
    svc.targets = workloads.filter((w) => matches(svc.selector, w.podLabels));
    if (!svc.targets.length) {
      add('error', svc.lineOf('spec', 'selector'), `Service \`${svc.name}\` selects ${Object.entries(svc.selector).map(([k, v]) => `${k}: ${v}`).join(', ')} — no pods have those labels, so requests to it go nowhere.${workloads.length ? ` (Pods here are labelled ${[...new Set(workloads.map((w) => Object.entries(w.podLabels || {}).map(([k, v]) => `${k}: ${v}`).join(', ')))].join(' / ')}.)` : ''}`);
      continue;
    }
    const containerPorts = svc.targets.flatMap((w) => w.containers.flatMap((c) => c.ports));
    for (const p of svc.ports) {
      if (typeof p.targetPort === 'string') { if (!containerPorts.some((cp) => cp.name === p.targetPort)) add('error', svc.lineOf('spec', 'ports'), `targetPort \`${p.targetPort}\` — no container port has that name.`); }
      else if (containerPorts.length && !containerPorts.some((cp) => cp.containerPort === p.targetPort)) add('warning', svc.lineOf('spec', 'ports'), `Service \`${svc.name}\` sends traffic to port ${p.targetPort}, but the pods listen on ${containerPorts.map((cp) => cp.containerPort).join(', ')}.`);
    }
  }
  for (const ing of objects.filter((o) => o.kind === 'Ingress')) for (const b of ing.backends) {
    const svc = byName('Service', b.service);
    if (!svc) add('error', ing.lineOf('spec', 'rules'), `Ingress \`${ing.name}\` routes ${b.path} to Service \`${b.service}\`, which isn’t defined here.`);
    else if (b.port != null && !svc.ports.some((p) => p.port === b.port || p.name === b.port)) add('error', ing.lineOf('spec', 'rules'), `Service \`${b.service}\` has no port ${b.port} (it has ${svc.ports.map((p) => p.port).join(', ')}).`);
  }
  for (const w of workloads) for (const c of w.containers) {
    const refs = [
      ...(c.envFrom || []).map((e) => (e.configMapRef ? ['ConfigMap', e.configMapRef.name] : e.secretRef ? ['Secret', e.secretRef.name] : null)),
      ...(c.env || []).map((e) => (e.valueFrom?.configMapKeyRef ? ['ConfigMap', e.valueFrom.configMapKeyRef.name, e.valueFrom.configMapKeyRef.key] : e.valueFrom?.secretKeyRef ? ['Secret', e.valueFrom.secretKeyRef.name, e.valueFrom.secretKeyRef.key] : null)),
      ...w.volumes.map((v) => (v.configMap ? ['ConfigMap', v.configMap.name] : v.secret ? ['Secret', v.secret.secretName] : null)),
    ].filter(Boolean);
    for (const [kind, name, key] of refs) {
      const found = byName(kind, name);
      if (!found) add('warning', w.line, `${w.kind} \`${w.name}\` reads ${kind} \`${name}\`, which isn’t defined here — its pods won’t start until it exists.`);
      else if (key && !found.keys.includes(key)) add('error', w.line, `${kind} \`${name}\` has no key \`${key}\` (it has ${found.keys.join(', ') || 'none'}).`);
      (w.uses ||= []).push(`${kind}/${name}`);
    }
  }
  for (const h of objects.filter((o) => o.kind === 'HorizontalPodAutoscaler')) {
    const t = byName(h.target.kind, h.target.name);
    if (!t) add('error', h.line, `HPA \`${h.name}\` scales ${h.target.kind} \`${h.target.name}\`, which isn’t defined here.`);
    else if (!t.containers?.some((c) => c.resources?.requests?.cpu)) add('warning', h.line, `HPA scales on CPU, but \`${t.name}\` sets no CPU request — without one, the autoscaler can’t compute usage.`);
  }
  return { problems, objects };
}

// ── a pretend cluster ────────────────────────────────────────────────────────

const rand = (n = 5) => Array.from({ length: n }, () => 'bcdfghjklmnpqrstvwxz2456789'[Math.floor(Math.random() * 27)]).join('');
// Pretend failures, so they can be tried: a tag containing "broken"/"crash" crash-loops,
// "doesnotexist"/"typo" (or an invalid name) can't be pulled.
function badImage(image) {
  const tag = String(image).split(':').pop();
  if (/broken|crash/i.test(tag)) return 'crash';
  if (/doesnotexist|typo|nope/i.test(image) || !/^[a-z0-9]([a-z0-9._\-/:@]*)$/.test(image)) return 'pull';
  return null;
}

function newPod(w, rev) {
  return { id: `${w.name}-${w.hashes[rev]}-${rand()}`, rev, image: w.images[rev], phase: 'Pending', ready: false, age: 0, restarts: 0, timer: 1, exec: w.exec, runs: 0 };
}

// What the container runs: command + args, or the image's own default for
// tiny Linux images (sh — which, with nothing to read, exits at once).
const SHELL_IMAGE = /^(docker\.io\/)?(library\/)?(busybox|alpine|ubuntu|debian)(:|$)/;
function argvOf(container) {
  const argv = [...(container?.command || []), ...(container?.args || [])].map(String);
  if (!argv.length && SHELL_IMAGE.test(container?.image || '')) return ['sh'];
  return argv;
}

/** The environment a pod's container sees: env, envFrom, ConfigMap/Secret refs, plus HOSTNAME = the pod's name. */
export function containerEnv(analysis, workloadName, podId) {
  const w = analysis.objects.find((o) => o.name === workloadName && o.containers);
  const c = w?.containers?.[0] || {};
  const find = (kind, name) => analysis.objects.find((o) => o.kind === kind && o.name === name);
  const env = { HOSTNAME: podId, KUBERNETES_SERVICE_HOST: '10.96.0.1', KUBERNETES_SERVICE_PORT: '443' };
  for (const e of c.envFrom || []) {
    const src = e.configMapRef ? find('ConfigMap', e.configMapRef.name) : e.secretRef ? find('Secret', e.secretRef.name) : null;
    Object.assign(env, Object.fromEntries(Object.entries(src?.data || {}).map(([k, v]) => [`${e.prefix || ''}${k}`, v])));
  }
  for (const e of c.env || []) {
    if (e.value != null) env[e.name] = String(e.value).replace(/\$\(([A-Za-z_]\w*)\)/g, (_, n) => env[n] ?? '');
    else if (e.valueFrom?.configMapKeyRef) env[e.name] = find('ConfigMap', e.valueFrom.configMapKeyRef.name)?.data?.[e.valueFrom.configMapKeyRef.key] ?? '';
    else if (e.valueFrom?.secretKeyRef) env[e.name] = find('Secret', e.valueFrom.secretKeyRef.name)?.data?.[e.valueFrom.secretKeyRef.key] ?? '';
    else if (e.valueFrom?.fieldRef) env[e.name] = /metadata\.name/.test(e.valueFrom.fieldRef.fieldPath) ? podId : /namespace/.test(e.valueFrom.fieldRef.fieldPath) ? 'default' : /podIP/.test(e.valueFrom.fieldRef.fieldPath) ? '10.244.0.12' : '';
  }
  return { env, argv: argvOf(c) };
}

/** kubectl apply: a fresh cluster with these objects. */
export function applyCluster(analysis) {
  const workloads = {};
  for (const o of analysis.objects.filter((x) => WORKLOADS.has(x.kind) && x.kind !== 'CronJob')) {
    const image = o.containers.map((c) => c.image).join(', ');
    const exec = argvOf(o.containers[0]).length > 0;
    const w = { kind: o.kind, name: o.name, desired: o.replicas, podLabels: o.podLabels || {}, images: [image], hashes: [rand(9).toLowerCase()], rev: 0, pods: [], job: o.kind === 'Job', containers: o.containers, restartPolicy: o.restartPolicy, exec };
    if (o.kind === 'Pod') { w.hashes = ['']; w.pods = [{ id: o.name, rev: 0, image, phase: 'Pending', ready: false, age: 0, restarts: 0, timer: 1, exec, runs: 0 }]; }
    else for (let i = 0; i < w.desired; i++) w.pods.push(newPod(w, 0));
    workloads[o.name] = w;
  }
  const services = Object.fromEntries(analysis.objects.filter((o) => o.kind === 'Service').map((s) => [s.name, { name: s.name, selector: s.selector, ports: s.ports, type: s.type, next: 0 }]));
  const events = Object.values(workloads).map((w) => `${w.kind.toLowerCase()}.apps/${w.name} created`).concat(Object.keys(services).map((s) => `service/${s} created`));
  return { t: 0, workloads, services, events: events.map((e) => ({ t: 0, text: e })), requests: [] };
}

const clone = (c) => ({ ...c, workloads: Object.fromEntries(Object.entries(c.workloads).map(([k, w]) => [k, { ...w, pods: w.pods.map((p) => ({ ...p })) }])), events: [...c.events], requests: [...c.requests] });
const ev = (c, text) => c.events.push({ t: c.t, text });

/** One tick (~0.7s) of the control loop: pods move through their lifecycle, controllers reconcile. */
export function tickCluster(cluster) {
  const c = clone(cluster);
  c.t += 1;
  for (const w of Object.values(c.workloads)) {
    for (const p of w.pods) {
      p.age += 1;
      if (p.phase === 'Terminating') { p.timer -= 1; continue; }
      if (--p.timer > 0) continue;
      const bad = badImage(p.image);
      if (p.phase === 'Pending') { p.phase = 'ContainerCreating'; p.timer = 2; ev(c, `pod/${p.id} scheduled`); }
      else if (p.phase === 'ContainerCreating') {
        if (bad === 'pull') { p.phase = 'ImagePullBackOff'; p.timer = 4; ev(c, `pod/${p.id} Failed to pull image "${p.image}"`); }
        else if (bad === 'crash') { p.phase = 'CrashLoopBackOff'; p.restarts += 1; p.timer = 3; ev(c, `pod/${p.id} Back-off restarting failed container`); }
        else { p.phase = 'Running'; p.timer = 1; if (p.exec) { p.runs += 1; p.needsExec = true; } ev(c, `pod/${p.id} Started container`); }
      } else if (p.phase === 'Running' && !p.ready) {
        if (p.exec) { if (!w.job && w.restartPolicy === 'Always') { p.ready = true; ev(c, `pod/${p.id} is Ready`); } p.timer = 9999; } // runs until its command exits
        else if (w.job) { p.phase = 'Completed'; ev(c, `pod/${p.id} Completed`); } else { p.ready = true; ev(c, `pod/${p.id} is Ready`); }
      } else if (p.phase === 'CrashLoopBackOff') {
        if (p.exec && !badImage(p.image)) { p.phase = 'Running'; p.runs += 1; p.needsExec = true; p.timer = 1; ev(c, `pod/${p.id} restarting the container (restart ${p.restarts})`); }
        else { p.restarts += 1; p.timer = Math.min(8, 2 + p.restarts); }
      }
      else if (p.phase === 'ImagePullBackOff') { p.timer = 5; }
    }
    // gone after termination
    w.pods = w.pods.filter((p) => p.phase !== 'Terminating' || p.timer > 0);
    if (w.kind === 'Pod' || w.job) continue;
    // rolling update (maxSurge 1, maxUnavailable 0): start one new pod at a
    // time, and only retire an old pod once a new one is ready — so a broken
    // new version stalls the rollout while the old pods keep serving.
    const current = w.pods.filter((p) => p.rev === w.rev && p.phase !== 'Terminating');
    const old = w.pods.filter((p) => p.rev !== w.rev && p.phase !== 'Terminating');
    if (old.length) {
      const readyNew = current.filter((p) => p.ready).length;
      const starting = current.some((p) => !p.ready);
      if (!starting && current.length < w.desired && current.length + old.length < w.desired + 1) {
        const p = newPod(w, w.rev); w.pods.push(p); ev(c, `pod/${p.id} created (new version)`);
      }
      if (readyNew > 0 && current.length + old.length > w.desired) {
        const victim = old.find((p) => !p.ready) || old[0];
        victim.phase = 'Terminating'; victim.ready = false; victim.timer = 2;
        ev(c, `pod/${victim.id} terminating (replaced by the new version)`);
      }
      if (starting && current.some((p) => /BackOff/.test(p.phase)) && !c.events.slice(-12).some((e) => /rollout is stuck/.test(e.text))) ev(c, `deployment/${w.name}: rollout is stuck — the new pods aren’t becoming ready, so the old ones keep serving`);
      continue;
    }
    // replica count
    const alive = w.pods.filter((p) => p.phase !== 'Terminating');
    if (alive.length < w.desired) { const p = newPod(w, w.rev); w.pods.push(p); ev(c, `pod/${p.id} created`); }
    else if (alive.length > w.desired) { const victim = alive[alive.length - 1]; victim.phase = 'Terminating'; victim.ready = false; victim.timer = 2; ev(c, `pod/${victim.id} terminating (scaled down)`); }
  }
  c.events = c.events.slice(-60);
  return c;
}

/**
 * A container's command finished with `code`. What Kubernetes does next
 * depends on restartPolicy: Never → Completed/Error; OnFailure → restart only
 * on errors; Always (Deployments) → restart it, backing off — CrashLoopBackOff.
 */
export function containerExited(cluster, name, podId, code) {
  const c = clone(cluster);
  const w = c.workloads[name];
  const p = w?.pods.find((x) => x.id === podId);
  if (!p || p.phase === 'Terminating') return cluster;
  p.ready = false;
  p.needsExec = false;
  p.exitCode = code;
  const policy = w.restartPolicy || 'Always';
  if (policy === 'Never' || (policy === 'OnFailure' && code === 0)) {
    p.phase = code === 0 ? 'Completed' : 'Error';
    p.timer = 9999;
    ev(c, `pod/${p.id} ${code === 0 ? 'Completed' : `Error (exit code ${code})`}`);
    return c;
  }
  p.restarts += 1;
  p.phase = 'CrashLoopBackOff';
  p.timer = Math.min(6, 1 + p.restarts);
  ev(c, `pod/${p.id} container exited with code ${code}${code === 0 && w.kind !== 'Pod' && !w.job ? ` — a ${w.kind} keeps restarting it, because it expects something that keeps running (a server, or a loop)` : ''}; back-off before restart`);
  return c;
}

export function scaleWorkload(cluster, name, replicas) {
  const c = clone(cluster);
  const w = c.workloads[name];
  if (!w || w.kind === 'Pod' || w.job) return cluster;
  w.desired = Math.max(0, Math.min(10, replicas));
  ev(c, `deployment/${name} scaled to ${w.desired}`);
  return c;
}

export function deletePod(cluster, name, podId) {
  const c = clone(cluster);
  const w = c.workloads[name];
  const p = w?.pods.find((x) => x.id === podId);
  if (!p || p.phase === 'Terminating') return cluster;
  p.phase = 'Terminating'; p.ready = false; p.timer = 2;
  ev(c, `pod/${podId} deleted${w.kind === 'Pod' ? ' — a bare Pod has no controller, so nothing replaces it' : ` — the ${w.kind} will replace it`}`);
  return c;
}

export function setImage(cluster, name, image) {
  const c = clone(cluster);
  const w = c.workloads[name];
  if (!w || !image || w.images[w.rev] === image) return cluster;
  w.images = [...w.images, image];
  w.hashes = [...w.hashes, rand(9).toLowerCase()];
  w.rev = w.images.length - 1;
  ev(c, `${w.kind.toLowerCase()}/${name} image → ${image} (rolling update)`);
  return c;
}

/** Send one request to a Service: which pod answers (round robin over ready pods). */
export function sendRequest(cluster, serviceName) {
  const c = clone(cluster);
  const s = { ...c.services[serviceName] };
  c.services = { ...c.services, [serviceName]: s };
  const endpoints = Object.values(c.workloads).filter((w) => matches(s.selector, w.podLabels)).flatMap((w) => w.pods.filter((p) => p.ready));
  const port = s.ports?.[0];
  let text;
  if (!endpoints.length) text = `curl ${serviceName}:${port?.port ?? 80} → no ready pods behind this Service: connection refused`;
  else { const p = endpoints[s.next % endpoints.length]; s.next += 1; text = `curl ${serviceName}:${port?.port ?? 80} → answered by ${p.id} (${p.image})`; }
  c.requests = [...c.requests, { t: c.t, text, ok: !!endpoints.length }].slice(-8);
  return c;
}

export const endpointsOf = (cluster, serviceName) => {
  const s = cluster.services[serviceName];
  return Object.values(cluster.workloads).filter((w) => matches(s?.selector, w.podLabels)).flatMap((w) => w.pods.filter((p) => p.ready).map((p) => p.id));
};

/** `kubectl get pods` as text. */
export function kubectlGetPods(cluster) {
  const rows = Object.values(cluster.workloads).flatMap((w) => w.pods.map((p) => [p.id, `${p.ready ? 1 : 0}/1`, p.phase === 'ContainerCreating' ? 'ContainerCreating' : p.phase, String(p.restarts), `${Math.round(p.age * 0.7)}s`]));
  const head = ['NAME', 'READY', 'STATUS', 'RESTARTS', 'AGE'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)) + 3);
  const fmt = (r) => r.map((v, i) => v.padEnd(widths[i])).join('').trimEnd();
  return [fmt(head), ...rows.map(fmt)].join('\n') || 'No resources found.';
}

export const KUBE_TEMPLATES = [
  {
    id: 'hello',
    label: 'Hello, Pod (the smallest one)',
    yaml: `apiVersion: v1
kind: Pod
metadata:
  name: hello
spec:
  restartPolicy: Never
  containers:
    - name: hello
      image: busybox:1.36
      command: ["sh", "-c", "echo Hello from a pod named $HOSTNAME"]
`,
  },
  {
    id: 'web',
    label: 'Web app: Deployment + Service + Ingress',
    yaml: `apiVersion: v1
kind: ConfigMap
metadata:
  name: web-config
data:
  GREETING: "Hello from Kubernetes"
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  replicas: 3
  selector:
    matchLabels:
      app: web
  template:
    metadata:
      labels:
        app: web
    spec:
      containers:
        - name: web
          image: nginx:1.27-alpine
          ports:
            - containerPort: 80
          envFrom:
            - configMapRef:
                name: web-config
          resources:
            requests: { cpu: 100m, memory: 64Mi }
            limits: { cpu: 250m, memory: 128Mi }
          readinessProbe:
            httpGet: { path: /, port: 80 }
---
apiVersion: v1
kind: Service
metadata:
  name: web
spec:
  selector:
    app: web
  ports:
    - port: 80
      targetPort: 80
---
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: web
spec:
  rules:
    - host: web.example.com
      http:
        paths:
          - path: /
            pathType: Prefix
            backend:
              service:
                name: web
                port:
                  number: 80
`,
  },
  {
    id: 'broken',
    label: 'Spot the problems',
    yaml: `apiVersion: v1
kind: Deployment
metadata:
  name: Api_Server
spec:
  replicas: 2
  selector:
    matchLabels:
      app: api
  template:
    metadata:
      labels:
        app: backend
    spec:
      containers:
        - name: api
          image: myorg/api:latest
          ports:
            - containerPort: 8080
---
apiVersion: v1
kind: Service
metadata:
  name: api
spec:
  selector:
    app: api-server
  ports:
    - port: 80
      targetPort: 3000
`,
  },
  {
    id: 'crash',
    label: 'A crashing rollout',
    yaml: `apiVersion: apps/v1
kind: Deployment
metadata:
  name: shop
spec:
  replicas: 3
  selector:
    matchLabels:
      app: shop
  template:
    metadata:
      labels:
        app: shop
    spec:
      containers:
        - name: shop
          image: myorg/shop:1.4.0
          ports:
            - containerPort: 8080
          resources:
            requests: { cpu: 100m, memory: 128Mi }
---
apiVersion: v1
kind: Service
metadata:
  name: shop
spec:
  selector:
    app: shop
  ports:
    - port: 80
      targetPort: 8080
# Try: Apply, then change the image to myorg/shop:1.5.0-broken — the
# rollout stalls, and the old pods keep serving traffic.
`,
  },
];
