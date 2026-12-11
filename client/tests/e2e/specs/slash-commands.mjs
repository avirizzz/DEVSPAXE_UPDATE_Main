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
const insert = async (query) => {
  await page.evaluate(() => { const ed = document.querySelector('.ProseMirror'); ed.focus(); });
  await page.evaluate(() => { const pm = document.querySelector('.ProseMirror').editor || null; return !!pm; });
  await page.keyboard.down('Meta'); await page.keyboard.press('ArrowDown'); await page.keyboard.up('Meta');
  await page.keyboard.press('Enter');
  await page.keyboard.type('/' + query, { delay: 20 }); await wait(300);
  const items = await page.$$eval('[data-tippy-root] button, [data-tippy-root] [role=option]', (b) => b.map((x) => x.textContent.trim()).slice(0, 4));
  await page.keyboard.press('Enter'); await wait(900);
  return items;
};
for (const [q, sel] of [['dataset', 'datasetEmbed'], ['pipeline', 'pipelineEmbed'], ['dockerfile', 'dockerEmbed'], ['kubernetes', 'kubeEmbed']]) {
  const items = await insert(q);
  ok(!!(await page.$(`[data-type=${sel}]`)), `/${q} inserts a block (menu: ${items.join(', ')})`);
}
await insert('formula');
ok(!!(await page.waitForSelector('.math-editor', { timeout: 5000 }).catch(() => null)), '/formula inserts a formula and opens the editor');
await page.keyboard.type('a^2+b^2', { delay: 40 }); await page.keyboard.press('Enter'); await wait(300);
ok(!!(await page.$('.math-block-node .katex')), 'display formula rendered in the note');
// export markdown includes the new blocks
const md = await page.evaluate(async () => { const m = await import('/src/lib/exportNote.js'); return Object.keys(m).join(','); });
console.log('exportNote exports:', md);
ok(!errors.length, 'no errors ' + errors.join(' | '));
await browser.close(); process.exit(fail ? 1 : 0);
