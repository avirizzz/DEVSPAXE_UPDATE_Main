import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: 'new' });
const page = await browser.newPage(); await page.setViewport({ width: 1300, height: 1100 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let fail = 0; const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) fail++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto(process.env.E2E_LAB + 'lab.html', { waitUntil: 'networkidle0' });
const k = await page.waitForSelector('[data-type=kubeEmbed]');
await page.waitForFunction(() => document.querySelector('[data-type=kubeEmbed] .monaco-editor'), { timeout: 20000 });
const term = () => k.evaluate((b) => [...b.querySelectorAll('pre')].pop()?.textContent || '');
const pods = () => k.$$eval('button[title*="Click to delete this pod"]', (bs) => bs.map((b) => b.textContent.trim()));
const apply = async (yaml) => {
  await page.evaluate((y) => window.__store.patch('k1', { content: { yaml: y } }), yaml);
  await wait(300);
  const btn = (await k.$('xpath/.//button[normalize-space()="Apply"]')) || (await k.$('xpath/.//button[normalize-space()="Apply again"]'));
  await btn.click();
};
const waitLog = (re, ms = 20000) => page.waitForFunction((src) => new RegExp(src).test([...document.querySelectorAll('[data-type=kubeEmbed] pre')].pop()?.textContent || ''), { timeout: ms, polling: 300 }, re.source);
const pickLogs = async (podPrefix) => { await k.evaluate((b, pre) => { const sel = b.querySelector('select[aria-label^="Which pod"]'); const opt = [...sel.options].find((o) => o.value.startsWith(pre)); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, opt.value); sel.dispatchEvent(new Event('change', { bubbles: true })); }, podPrefix); await wait(150); };

await apply((await page.evaluate(async () => (await import('/src/lib/kube.js')).KUBE_TEMPLATES.find((t) => t.id === 'hello').yaml)));
await waitLog(/Hello from a pod named hello/);
await wait(1500);
ok(/Completed/.test((await pods()).join(' ')), 'hello Pod: logs show its output, pod is Completed: ' + (await pods()).join(' '));

await apply('- name: counter\n  image: busybox:1.36\n  command: ["sh", "-c", "for i in 1 2 3; do echo \\"count $i\\"; done; echo done"]');
await waitLog(/count 1[\s\S]*count 3[\s\S]*done/);
ok(await k.evaluate((b) => /inside a Pod called “demo”/.test(b.textContent)), 'a lone container runs inside an assumed Pod, loop output in logs');

await apply(`apiVersion: v1
kind: ConfigMap
metadata:
  name: settings
data:
  GREETING: "Hola"
---
apiVersion: v1
kind: Secret
metadata:
  name: creds
data:
  PASSWORD: c2VjcmV0MTIz
---
apiVersion: v1
kind: Pod
metadata:
  name: reader
spec:
  restartPolicy: Never
  containers:
    - name: reader
      image: busybox:1.36
      envFrom:
        - configMapRef:
            name: settings
      env:
        - name: PASSWORD
          valueFrom:
            secretKeyRef:
              name: creds
              key: PASSWORD
      command: ["sh", "-c", "echo \\"$GREETING from the ConfigMap; password has \${#PASSWORD} letters\\""]
`);
await waitLog(/Hola from the ConfigMap; password has 9 letters/);
ok(true, 'ConfigMap and Secret values reach the container as env vars');

await apply(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: echoer
spec:
  replicas: 3
  selector:
    matchLabels:
      app: echoer
  template:
    metadata:
      labels:
        app: echoer
    spec:
      containers:
        - name: echoer
          image: busybox:1.36
          command: ["sh", "-c", "while true; do echo \\"I am $HOSTNAME\\"; sleep 1; done"]
`);
await page.waitForFunction(() => /3\/3 ready/.test(document.querySelector('[data-type=kubeEmbed]').textContent), { timeout: 20000 });
await waitLog(/I am echoer-/);
const ids = await k.evaluate((b) => [...b.querySelector('select[aria-label^="Which pod"]').options].map((o) => o.value));
await pickLogs(ids[1].slice(0, -2));
ok(new RegExp(`I am ${ids[1]}`).test(await term()), 'each pod prints its own name (HOSTNAME): ' + (await term()).split('\n').find((l) => /I am/.test(l)));
await (await k.$('button[title*="Click to delete this pod"]')).click();
await page.waitForFunction((old) => { const sel = document.querySelector('[data-type=kubeEmbed] select[aria-label^="Which pod"]'); return sel && [...sel.options].some((o) => !old.includes(o.value)); }, { timeout: 20000 }, ids);
const fresh = await k.evaluate((b, old) => [...b.querySelector('select[aria-label^="Which pod"]').options].map((o) => o.value).find((v) => !old.includes(v)), ids);
await wait(3500); await pickLogs(fresh);
ok(new RegExp(`I am ${fresh}`).test(await term()), 'the replacement pod runs the command too: ' + fresh);

await apply(`apiVersion: apps/v1
kind: Deployment
metadata:
  name: oneshot
spec:
  replicas: 1
  selector:
    matchLabels: { app: oneshot }
  template:
    metadata:
      labels: { app: oneshot }
    spec:
      containers:
        - name: oneshot
          image: busybox:1.36
          command: ["echo", "hi and bye"]
`);
await page.waitForFunction(() => /CrashLoopBackOff/.test(document.querySelector('[data-type=kubeEmbed]').textContent), { timeout: 20000 });
await waitLog(/restarted/, 20000);
await (await k.$('xpath/.//button[@role="tab" and normalize-space()="events"]')).click(); await wait(200);
ok(/keeps restarting it, because it expects something that keeps running/.test(await term()), 'a Deployment whose command exits → CrashLoopBackOff, explained');

await apply('name: failing\nimage: busybox:1.36\ncommand: ["sh", "-c", "echo about to fail; exit 3"]');
await page.waitForFunction(() => /· Error/.test(document.querySelector('[data-type=kubeEmbed]').textContent), { timeout: 20000 });
ok(true, 'exit 3 with restartPolicy Never → Error');
await (await k.$('xpath/.//button[@role="tab" and normalize-space()="kubectl logs"]')).click(); await wait(200);
await k.screenshot({ path: `${process.env.E2E_OUT}/kube-small.png` });
ok(!errors.length, 'no errors ' + errors.join(' | '));
await browser.close(); process.exit(fail ? 1 : 0);
