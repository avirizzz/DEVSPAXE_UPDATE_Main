import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: 'new' });
const page = await browser.newPage(); await page.setViewport({ width: 1300, height: 1100 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let fail = 0; const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) fail++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto(process.env.E2E_LAB + 'lab.html', { waitUntil: 'networkidle0' });
const dk = await page.waitForSelector('[data-type=dockerEmbed]');
await page.waitForFunction(() => document.querySelector('[data-type=dockerEmbed] .monaco-editor') && document.querySelector('[data-type=kubeEmbed] .monaco-editor'), { timeout: 20000 });
const btnIn = async (el, label) => el.$(`xpath/.//button[normalize-space()="${label}"]`);
// ── Docker
ok(await dk.evaluate((b) => /\d+\/\d+ checks pass/.test(b.textContent)), 'Docker: score shown: ' + await dk.evaluate((b) => b.textContent.match(/\d+\/\d+ checks pass/)?.[0]));
await page.evaluate(async () => { const { DOCKER_TEMPLATES } = await import('/src/lib/dockerfile.js'); window.__store.patch('dk1', { content: { dockerfile: DOCKER_TEMPLATES.find((t) => t.id === 'node-bad').dockerfile, dockerignore: '' } }); }); await wait(300);
await (await dk.$('xpath/.//button[@role="tab" and starts-with(normalize-space(), "Checks")]')).click(); await wait(150);
const failing = await dk.$$eval('[aria-label="Dockerfile checks"] [role=listitem]', (ls) => ls.map((l) => l.textContent).filter((t) => /line \d+/.test(t)));
console.log(failing.map((f) => f.slice(0, 70)).join('\n'));
ok(failing.some((f) => /secrets/i.test(f)) && failing.some((f) => /non-root/i.test(f)) && failing.some((f) => /before the code/i.test(f)), 'bad Dockerfile: secret, root user and cache-order problems found');
ok(await dk.evaluate((b) => { const r = [...b.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Run'); return r && !r.disabled; }), 'Run still allowed with a bad-practice error (a secret in ENV builds fine)');
await page.evaluate(() => { const c = window.__store.get('dk1').content; window.__store.patch('dk1', { content: { ...c, dockerfile: 'FROM alpine:3.20\nINSTALL curl\n' } }); }); await wait(300);
ok(await dk.evaluate((b) => b.querySelector('button[title^="Fix this first"]')?.disabled), 'Run disabled when docker build itself would stop (unknown instruction)');
await page.evaluate(async () => { const { DOCKER_TEMPLATES } = await import('/src/lib/dockerfile.js'); window.__store.patch('dk1', { content: { dockerfile: DOCKER_TEMPLATES.find((t) => t.id === 'node-bad').dockerfile, dockerignore: '' } }); }); await wait(300);
await page.evaluate(async () => { const { DOCKER_TEMPLATES } = await import('/src/lib/dockerfile.js'); window.__store.patch('dk1', { content: { dockerfile: DOCKER_TEMPLATES.find((t) => t.id === 'node-good').dockerfile, dockerignore: DOCKER_TEMPLATES.find((t) => t.id === 'node-good').dockerignore } }); }); await wait(300);
await (await dk.$('xpath/.//button[@role="tab" and normalize-space()="Layers & cache"]')).click();
await (await btnIn(dk, 'Simulate a build')).click();
await page.waitForFunction(() => /Successfully built my-app/.test(document.querySelector('[data-type=dockerEmbed]').textContent), { timeout: 20000 });
const b1 = await dk.evaluate((b) => b.querySelector('pre').textContent);
ok(!/CACHED/.test(b1) && /image ≈ \d+ MB/.test(b1), 'first build: no cache, shows image size');
await dk.evaluate((b) => [...b.querySelectorAll('label')].find((l) => /changed my code/.test(l.textContent)).querySelector('input').click()); await wait(100);
await (await btnIn(dk, 'Simulate a build')).click();
await page.waitForFunction(() => /Successfully built my-app/.test(document.querySelector('[data-type=dockerEmbed] pre')?.textContent || ''), { timeout: 20000 });
const b2 = await dk.evaluate((b) => b.querySelector('pre').textContent);
console.log(b2.split('#').slice(1).map((l) => l.trim().slice(0, 90)).join('\n'));
ok((b2.match(/CACHED/g) || []).length >= 4 && /rebuilt: your code changed/.test(b2) && /npm ci --omit=dev CACHED/.test(b2), 'code change: dependency layers CACHED, COPY . . rebuilt');
await dk.screenshot({ path: `${process.env.E2E_OUT}/docker-build.png` });
await (await dk.$('xpath/.//button[@role="tab" and normalize-space()="docker run explained"]')).click(); await wait(150);
ok(await dk.evaluate((b) => /docker run --rm -p 8080:3000 my-app/.test(b.textContent) && /Runs as\s*node/.test(b.textContent)), 'Run panel: docker run line, user node');
// ── Kubernetes
const k = await page.$('[data-type=kubeEmbed]');
ok(await k.evaluate((b) => /Valid/.test(b.textContent)), 'K8s template valid');
await (await btnIn(k, 'Apply')).click();
await page.waitForFunction(() => (document.querySelector('[data-type=kubeEmbed]').textContent.match(/3\/3 ready/) || []).length, { timeout: 15000 });
ok(true, 'apply: 3/3 pods ready');
await (await btnIn(k, 'Send request')).click(); await wait(200);
ok(await k.evaluate((b) => /answered by shop-/.test(b.querySelector('pre').textContent)), 'request answered by a pod');
// delete a pod → replaced
const firstPod = await k.$('button[title*="Click to delete this pod"]'); await firstPod.click();
await wait(300);
ok(await k.evaluate((b) => /Terminating/.test(b.textContent)), 'deleted pod is terminating');
await page.waitForFunction(() => /3\/3 ready/.test(document.querySelector('[data-type=kubeEmbed]').textContent) && !/Terminating/.test(document.querySelector('[data-type=kubeEmbed]').textContent), { timeout: 15000 });
ok(true, 'the Deployment replaced the deleted pod (3/3 ready again)');
// scale
await (await k.$('button[aria-label="More replicas of shop"]')).click();
await page.waitForFunction(() => /4\/4 ready/.test(document.querySelector('[data-type=kubeEmbed]').textContent), { timeout: 15000 });
ok(true, 'scaled to 4');
// broken rollout via store-less path: use the prompt
page.once('dialog', (d) => d.dismiss());
await (await btnIn(k, 'Change image…')).click();
const input = await page.waitForSelector('.fixed.inset-0 input[type=text]', { timeout: 3000 });
if (input) { await input.click({ clickCount: 3 }); await input.type('myorg/shop:1.5.0-broken'); await page.keyboard.press('Enter'); }
await page.waitForFunction(() => /CrashLoopBackOff/.test(document.querySelector('[data-type=kubeEmbed]').textContent), { timeout: 15000 });
await wait(2500);
const ready = await k.evaluate((b) => b.textContent.match(/(\d+)\/4 ready/)?.[1]);
ok(ready === '4', 'broken rollout: new pod crash-loops, old pods keep serving (4/4 ready)');
await (await k.$('xpath/.//button[@role="tab" and normalize-space()="events"]')).click(); await wait(150);
ok(await k.evaluate((b) => /rollout is stuck/.test(b.querySelector('pre').textContent)), 'events explain the stuck rollout');
await k.screenshot({ path: `${process.env.E2E_OUT}/kube-cluster.png` });
// broken manifests
await page.evaluate(async () => { const { KUBE_TEMPLATES } = await import('/src/lib/kube.js'); window.__store.patch('k1', { content: { yaml: KUBE_TEMPLATES.find((t) => t.id === 'broken').yaml } }); }); await wait(300);
const kp = await k.$$eval('[aria-label="Problems in these manifests"] [role=listitem]', (ls) => ls.map((l) => l.textContent));
ok(kp.some((p) => /selects app: api-server — no pods/.test(p)) && kp.some((p) => /apps\/v1/.test(p)) && kp.some((p) => /doesn’t match the pod template/.test(p)), 'broken manifests: selector, apiVersion and Service problems explained');
ok(await k.evaluate((b) => /edited the manifests/.test(b.textContent)), 'warns the cluster is out of date');
ok(!errors.length, 'no errors ' + errors.join(' | '));
await browser.close(); process.exit(fail ? 1 : 0);
