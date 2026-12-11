import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
await page.evaluateOnNewDocument(() => {
  window.__sounds = 0;
  const AC = window.AudioContext;
  const o = AC.prototype.createOscillator, b = AC.prototype.createBufferSource;
  AC.prototype.createOscillator = function (...a) { window.__sounds++; return o.apply(this, a); };
  AC.prototype.createBufferSource = function (...a) { window.__sounds++; return b.apply(this, a); };
});
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|Download the React/.test(m.text() + m.location()?.url)) errors.push(m.text()); });
let fail = 0; const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) fail++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const sounds = () => page.evaluate(() => window.__sounds);
const capDown = (label) => page.$$eval('[aria-label="Pop-up keyboard"] div[aria-hidden] > div > span', (caps, l) => {
  const c = caps.find((x) => x.innerText.trim().toLowerCase() === l.toLowerCase());
  return c ? c.style.transform.includes('translateY') : null;
}, label);
await page.goto(process.env.E2E_DASH + 'dash.html', { waitUntil: 'networkidle0' });
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('devspaxe_receipt_nudge_dismissed', new Date().toLocaleDateString('sv')); });
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForSelector('h1');
// open a note and type
for (const b of await page.$$('section[aria-labelledby=pinned-heading] button')) { await b.click(); break; }
await page.waitForSelector('.ProseMirror'); await wait(400);
await page.click('.ProseMirror p:nth-of-type(3)');
let s0 = await sounds();
await page.keyboard.type('abc', { delay: 40 });
let s1 = await sounds();
ok(s1 - s0 >= 3 * 5, `typing in a note makes mechanical sounds (${s1 - s0} sound parts for 3 keys)`);
// held key: no repeat clicks
s0 = await sounds();
await page.keyboard.down('KeyK'); await wait(30); await page.keyboard.down('KeyK'); await page.keyboard.down('KeyK'); await page.keyboard.up('KeyK');
s1 = await sounds();
ok(s1 - s0 <= 3 + 2 + 1, `holding a key clicks once (${s1 - s0} parts)`);
// rail menu → pop-up keyboard
await page.click('button[aria-label="Typing sounds and the pop-up keyboard"]'); await wait(150);
const items = await page.$$eval('.ctx-menu [role^=menuitem]', (b) => b.map((x) => x.textContent.trim()));
ok(items.some((t) => t.startsWith('Typing sounds')) && items.some((t) => t.startsWith('Pop-up keyboard')) && items.some((t) => t.startsWith('Volume')), 'rail menu: ' + items.join(' | '));
for (const it of await page.$$('.ctx-menu [role^=menuitem]')) if ((await it.evaluate((b) => b.textContent)).startsWith('Pop-up keyboard')) { await it.click(); break; }
await wait(200);
ok(!!(await page.$('[aria-label="Pop-up keyboard"]')), 'pop-up keyboard shows');
await page.click('.ProseMirror p:nth-of-type(3)');
await page.keyboard.down('KeyQ'); await wait(60);
ok(await capDown('Q'), 'Q keycap is pressed while held');
await page.keyboard.down('Shift'); await wait(40);
ok(await capDown('Shift'), 'Shift shows pressed too');
await page.screenshot({ path: `${process.env.E2E_OUT}/typing-popup.png` });
await (await page.$('[aria-label="Pop-up keyboard"]')).screenshot({ path: `${process.env.E2E_OUT}/typing-popup-closeup.png` });
await page.keyboard.up('Shift'); await page.keyboard.up('KeyQ'); await wait(60);
ok((await capDown('Q')) === false, 'Q comes back up on release');
// Cmd quirk
await page.keyboard.down('Meta'); await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', metaKey: true })));
await page.keyboard.up('Meta'); await wait(60);
ok((await capDown('A')) === false, 'keys held with Cmd are released with Cmd');
// mute from the pop-up
await page.click('[aria-label="Pop-up keyboard"] button[aria-label="Turn typing sounds off"]'); await wait(100);
await page.click('.ProseMirror p:nth-of-type(3)');
s0 = await sounds(); await page.keyboard.type('xyz'); s1 = await sounds();
ok(s1 === s0, 'sounds off: typing is silent');
ok(await capDown('X') === false, 'pop-up still works with sound off');
// drag it
const hdr = await page.$('[aria-label="Pop-up keyboard"] > div');
const hb = await hdr.boundingBox();
const before = await page.$eval('[aria-label="Pop-up keyboard"]', (e) => e.getBoundingClientRect().left);
await page.mouse.move(hb.x + 120, hb.y + 8); await page.mouse.down(); await page.mouse.move(hb.x - 300, hb.y - 200, { steps: 6 }); await page.mouse.up(); await wait(100);
const after = await page.$eval('[aria-label="Pop-up keyboard"]', (e) => e.getBoundingClientRect().left);
ok(after < before - 250, `dragged (${Math.round(before)} → ${Math.round(after)})`);
ok(!!(await page.evaluate(() => JSON.parse(localStorage.getItem('devspaxe_typing_prefs')).pos)), 'position remembered');
// settings
await page.click('nav[aria-label=Navigator] [role=toolbar] button[aria-label=Settings]').catch(async () => {
  await page.click('nav[aria-label=Primary] button[aria-label=Settings]');
});
await wait(600);
const sw = await page.$$eval('button[role=switch]', (b) => b.map((x) => `${x.getAttribute('aria-label')}=${x.getAttribute('aria-checked')}`));
ok(sw.includes('Mechanical keyboard sounds=false') && sw.includes('Pop-up keyboard=true'), 'Settings reflects the toggles: ' + sw.join(', '));
await page.click('button[aria-label="Mechanical keyboard sounds"]'); await wait(100);
ok(await page.$eval('[aria-label="Pop-up keyboard"] button[aria-pressed]', (b) => b.getAttribute('aria-pressed')) === 'true', 'turning sounds on in Settings updates the pop-up live');
ok(!errors.length, 'no errors ' + errors.slice(0, 3).join(' | '));
await browser.close(); process.exit(fail ? 1 : 0);
