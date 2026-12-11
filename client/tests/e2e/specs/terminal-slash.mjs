import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: 'new' });
const page = await browser.newPage(); await page.setViewport({ width: 1440, height: 950 });
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
let fail = 0; const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) fail++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto(process.env.E2E_DASH + 'dash.html', { waitUntil: 'networkidle0' });
await page.evaluate(() => { localStorage.clear(); localStorage.setItem('devspaxe_receipt_nudge_dismissed', new Date().toLocaleDateString('sv')); localStorage.setItem('devspaxe_typing_prefs', JSON.stringify({ sound: false })); });
await page.reload({ waitUntil: 'networkidle0' }); await page.waitForSelector('h1');
for (const b of await page.$$('section[aria-labelledby=pinned-heading] button')) { await b.click(); break; }
await page.waitForSelector('.ProseMirror'); await wait(400);
const slash = async (query) => {
  await page.evaluate(() => document.querySelector('.ProseMirror').focus());
  await page.keyboard.down('Meta'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('Meta');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/' + query, { delay: 20 }); await wait(300);
  return page.$$eval('[data-tippy-root] button, [data-tippy-root] [role=option]', (b) => b.map((x) => x.textContent.trim()));
};
let items = await slash('terminal');
ok(items[0] === 'Terminal' && items.includes('Terminal panel'), '/terminal offers: ' + items.join(', '));
await page.keyboard.press('Enter');
await page.waitForSelector('[data-type=terminalEmbed]', { timeout: 20000 }).catch(() => {});
// it starts when it's on screen
await page.evaluate(() => document.querySelector('[data-type=terminalEmbed]')?.scrollIntoView({ block: 'center' }));
await page.waitForSelector('[data-type=terminalEmbed] .xterm', { timeout: 20000 }).catch(() => {});
ok(!!(await page.$('[data-type=terminalEmbed] .xterm')), '/terminal inserts a live terminal block');
const blockScreen = () => page.evaluate(() => [...document.querySelectorAll('[data-type=terminalEmbed] .xterm-rows > div')].map((d) => d.textContent.replace(/ /g, ' ')).join('\n'));
const until = async (re, ms = 30000) => { const t0 = Date.now(); let s = ''; while (Date.now() - t0 < ms) { s = await blockScreen(); if (re.test(s)) return s; await wait(150); } return s; };
await page.evaluate(() => document.querySelector('[data-type=terminalEmbed]').scrollIntoView({ block: 'center' }));
let s = await until(/student@devspaxe:~\/notes\/graphs\$/, 60000);
ok(/~\/notes\/graphs\$/.test(s), 'it starts in the note’s folder (~/notes/graphs)');
await page.evaluate(() => document.querySelector('[data-type=terminalEmbed] .xterm-helper-textarea').focus());
await page.keyboard.type('echo "in a note: $(pwd)"'); await page.keyboard.press('Enter');
s = await until(/in a note: \/home\/student\/notes\/graphs/, 10000);
ok(/in a note: \/home\/student\/notes\/graphs/.test(s), 'typing runs commands inside the note');
// startup command
const input = await page.$('[data-type=terminalEmbed] input[aria-label^="Command to run"]');
await input.click(); await page.keyboard.type('python3 -c "print(6*7)"'); await page.keyboard.press('Enter');
s = await until(/^42$/m, 90000);
ok(/^42$/m.test(s), 'the “on open, run” command runs when it (re)starts');
const content = await page.evaluate(() => !!document.querySelector('.ProseMirror [data-type=terminalEmbed]'));
ok(!!content, 'it is a saved block in the note');
// panel entry
items = await slash('terminal');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('Enter');
await page.waitForFunction(() => /student@devspaxe:~\/notes\/graphs\$/.test(document.querySelector('section.term-scope')?.textContent || ''), { timeout: 60000 }).catch(() => {});
ok(await page.evaluate(() => /~\/notes\/graphs\$/.test(document.querySelector('section.term-scope')?.textContent || '')), '/terminal panel opens the big terminal in the note’s folder');
await page.screenshot({ path: `${process.env.E2E_OUT}/slashterm.png` });
ok(!errors.length, 'no errors ' + errors.join(' | '));
await browser.close(); process.exit(fail ? 1 : 0);
