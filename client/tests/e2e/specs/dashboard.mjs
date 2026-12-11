import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 950 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/favicon|monaco|Download the React/.test(m.text() + m.location()?.url)) errors.push(m.text()); });
let fail = 0; const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) fail++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const text = (sel) => page.$eval(sel, (e) => e.innerText);
const db = () => page.evaluate(() => JSON.parse(JSON.stringify(window.__db)));
const clickText = async (sel, txt) => { const els = await page.$$(sel); for (const el of els) { if ((await el.evaluate((e) => e.innerText.trim())).startsWith(txt)) { await el.click(); await wait(250); return true; } } throw new Error(`no ${sel} "${txt}"`); };
const menuClick = async (label) => { const items = await page.$$('.ctx-menu [role^=menuitem]'); for (const it of items) if ((await it.evaluate((b) => b.textContent.trim())).startsWith(label)) { await it.click(); await wait(300); return; } throw new Error('no menu item ' + label); };

await new Promise((r) => setTimeout(r, 1500));
await page.goto(process.env.E2E_DASH + 'dash.html', { waitUntil: 'networkidle0' });
await page.waitForSelector('h1');
await wait(500);
// ── home
ok((await text('h1')).includes(', Avi.'), 'greeting heading: ' + await text('h1'));
const desk = await text('section[aria-label=Study]');
ok(/\b3\b\s*days in a row/.test(desk.replace(/\n/g, ' ')) && !desk.includes('estimated'), 'streak from real activity: ' + desk.split('\n').slice(0, 4).join(' | '));
ok(!(await page.$('[aria-label="Terminal screen"]')) && (await text('section[aria-label=Study]')).includes('NOT RUNG UP'), 'home shows the taunt, not the till');
ok(!!(await page.$('[role=img][aria-label*="Study activity"]')), 'activity chart');
ok((await text('#pinned-heading')).toLowerCase().includes('pinned') && (await text('section[aria-labelledby=pinned-heading]')).includes('Graphs'), 'pinned section');
ok((await text('section[aria-labelledby=resume-heading]')).includes('A graph is a set of vertices'), 'resume snippet');
// make a note from the subject sheet and name it
await clickText('section[aria-labelledby=subjects-heading] li button', 'Computer Science');
await clickText('#subject-sheet button', 'New note');
await page.waitForSelector('input[aria-label="Note title"]');
await page.click('input[aria-label="Note title"]', { clickCount: 3 });
await page.keyboard.type('Topological sort');
await wait(1200);
ok((await page.$eval('input[aria-label="Note title"]', (i) => i.value)) === 'Topological sort', 'new note from the subject sheet opens');
const crumbs = await text('nav[aria-label=Breadcrumb]');
ok(crumbs.replace(/\s+/g, ' ').includes('Home Computer Science Algorithms'), 'breadcrumb: ' + crumbs.replace(/\s+/g, ' '));
// navigator: pinned + trash via row menu
const nav = await page.$('nav[aria-label=Navigator]');
ok(nav && (await nav.evaluate((e) => e.innerText)).includes('PINNED'), 'navigator pinned section');
const rows = await page.$$('nav[aria-label=Navigator] ul button');
let topoRow = null; for (const r of rows) if ((await r.evaluate((e) => e.innerText)).includes('Topological sort')) topoRow = r;
await topoRow.click({ button: 'right' }); await wait(200);
await menuClick('Move to trash');
const topo = (await db()).notes.find((n) => n.title === 'Topological sort');
ok(!!topo.deleted_at, 'moved to trash (deleted_at set)');
ok(!(await nav.evaluate((e) => e.innerText)).includes('Topological sort'), 'gone from navigator');
ok(!(await page.$('input[aria-label="Note title"]')), 'open note closed after trashing');
// trash view
await page.click('nav[aria-label=Navigator] [role=toolbar] button[aria-label=Trash]'); await wait(500);
ok((await text('main')).includes('Topological sort'), 'trash lists it');
await clickText('main button', 'Restore'); await wait(400);
ok(!(await db()).notes.find((n) => n.title === 'Topological sort').deleted_at, 'restored');
// notebook to trash + restore
const nbBack = await page.$$('nav[aria-label=Navigator] > div button');
// open a note with headings: Graphs (pinned row)
await clickText('nav[aria-label=Navigator] button', 'Graphs'); await wait(800);
const outline = await text('aside[aria-label=Outline]');
ok(['Graphs', 'Breadth-first search', 'Depth-first search', 'Cycle detection'].every((h) => outline.includes(h)), 'outline lists headings');
await clickText('aside[aria-label=Outline] button', 'Cycle detection'); await wait(900);
ok((await page.$eval('aside[aria-label=Outline] [aria-current=location]', (e) => e.innerText)) === 'Cycle detection', 'clicked heading becomes current');
const headTop = await page.evaluate(() => [...document.querySelectorAll('.ProseMirror h3')].find((h) => h.textContent === 'Cycle detection').getBoundingClientRect().top);
ok(headTop > 50 && headTop < 900, `scrolled the heading into view (top ${Math.round(headTop)})`);
// more menu
await page.click('button[aria-label="More note actions"]'); await wait(200);
const more = await page.$$eval('.ctx-menu [role^=menuitem]', (b) => b.map((x) => x.textContent.trim()));
ok(['Unpin', 'Mark as reviewed', 'Stop reviewing', 'Open local graph', 'Keyboard shortcuts', 'Move to trash'].every((l) => more.some((m) => m.startsWith(l))), 'note ⋯ menu: ' + more.join(', '));
await page.keyboard.press('Escape'); await wait(150);
// shortcuts
await page.focus('body'); await page.evaluate(() => document.activeElement.blur());
await page.keyboard.type('?'); await wait(250);
ok(!!(await page.$('[role=dialog][aria-labelledby=shortcuts-title]')), '? opens shortcuts');
await page.type('input[aria-label="Search shortcuts"]', 'align'); await wait(100);
const sc = await text('[role=dialog][aria-labelledby=shortcuts-title]');
ok(sc.includes('Align centre') && !sc.includes('Bold'), 'shortcut search filters');
await page.keyboard.press('Escape'); await wait(150);
ok(!(await page.$('[role=dialog][aria-labelledby=shortcuts-title]')), 'Esc closes');
// typing ? inside the editor must not open it
await page.click('.ProseMirror p:nth-of-type(3)'); console.log('active before ?:', await page.evaluate(() => document.activeElement.className + ' ce=' + document.activeElement.getAttribute('contenteditable'))); await page.keyboard.type('?'); await wait(150);
ok(!(await page.$('[role=dialog][aria-labelledby=shortcuts-title]')), '? while typing does not open the sheet');
// graph
await page.click('nav[aria-label=Navigator] [role=toolbar] button[aria-label=Graph]'); await wait(1500);
let head = await text('main header');
ok(/6 notes · 4 links/.test(head), 'global graph counts: ' + head.replace(/\n/g, ' '));
await page.click('button[aria-controls=graph-settings]'); await wait(200);
await page.click('#graph-settings button[aria-label="Existing notes only"]'); await wait(300);
ok(/7 notes · 5 links/.test(await text('main header')), 'existing-only off adds the missing note');
await page.select('select[aria-label="Local graph of note"]', 'n2'); await wait(1200);
head = await text('main header');
ok(head.includes('Local graph') && /3 notes/.test(head), 'local graph of Dijkstra: ' + head.replace(/\n/g, ' '));
ok((await text('#graph-settings')).includes('Depth'), 'local settings shown');
await page.screenshot({ path: `${process.env.E2E_OUT}/graph-local.png` });
// open a note from the accessible list
const srBtns = await page.$$('nav[aria-label="Notes in the graph"] button');
await srBtns[0].evaluate((b) => b.click()); await wait(700);
ok(!!(await page.$('input[aria-label="Note title"]')), 'graph list opens a note');
// back to global graph and screenshot
await page.click('nav[aria-label=Navigator] [role=toolbar] button[aria-label=Graph]'); await wait(2500);
await page.screenshot({ path: `${process.env.E2E_OUT}/graph-global.png` });
// canvas click on a node: find via exposed test hook? hover the centre region and check hover text
ok(errors.length === 0, 'no errors ' + errors.slice(0, 3).join(' | '));

// ── without the database update
await page.goto(process.env.E2E_DASH + 'dash.html?nostudy', { waitUntil: 'networkidle0' });
await page.waitForSelector('h1'); await wait(600);
const desk2 = await text('section[aria-label=Study]');
ok(desk2.includes('estimated'), 'no-study: streak marked estimated');
await page.click('nav[aria-label=Navigator] [role=toolbar] button[aria-label=Trash]'); await wait(500);
ok((await text('main')).includes('needs one database update'), 'no-study trash hint');
await page.screenshot({ path: `${process.env.E2E_OUT}/home.png` });
ok(errors.length === 0, 'still no errors ' + errors.slice(0, 3).join(' | '));
await browser.close(); process.exit(fail ? 1 : 0);
