import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({ executablePath: process.env.CHROME_PATH, headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 1200, height: 1000 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.location()?.url?.includes('favicon')) errors.push(m.text()); });
await page.goto(process.env.E2E_DASH + 'all.html', { waitUntil: 'networkidle0' });
await page.waitForSelector('canvas[role=img]');
await page.waitForSelector('.monaco-editor .view-lines', { timeout: 20000 });
let fail = 0; const ok = (c, m) => { console.log(c ? 'PASS' : 'FAIL', m); if (!c) fail++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const menus = () => page.$$eval('.ctx-menu', (ms) => ms.map((m) => [...m.querySelectorAll('[role^=menuitem]')].map((b) => b.textContent.trim())));
const clickItem = async (label, level = -1) => {
  const handles = await page.$$('.ctx-menu');
  const m = handles.at(level);
  const items = await m.$$('[role^=menuitem]');
  for (const it of items) { const t = await it.evaluate((b) => b.textContent.trim()); if (t.startsWith(label)) { await it.hover(); await wait(60); await it.click(); await wait(120); return true; } }
  throw new Error('no item ' + label + ' in ' + JSON.stringify(await menus()));
};
const fsData = () => page.evaluate(() => window.__store.get('b3').content.snapshots[0]);
const cpos = async (x, y) => page.$eval('canvas[role=img]', (c, x, y) => { const r = c.getBoundingClientRect(); return { x: r.left + (x * r.width) / 720, y: r.top + (y * r.height) / 400 }; }, x, y);
const rclick = async (pt) => { await page.mouse.click(pt.x, pt.y, { button: 'right' }); await wait(120); };

// ── freestyle
await (await page.$('canvas[role=img]')).scrollIntoView(); await wait(700);
await page.click('button[title^="Select & move"]');
let a = await cpos(30, 30), b = await cpos(320, 150);
await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y, { steps: 6 }); await page.mouse.up();
await rclick(await cpos(100, 90));
let m = await menus();
ok(m[0]?.some((t) => t.startsWith('Delete (2 items)')), 'marquee selected 2 items: ' + m[0]?.at(-1));
await page.keyboard.press('Escape'); await wait(80);
ok((await menus()).length === 0, 'Esc closes menu');
// drag moves both
const before = await fsData();
a = await cpos(100, 90); await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(a.x + 40, a.y + 30, { steps: 4 }); await page.mouse.up();
let d = await fsData();
ok(d.shapes[0].x > before.shapes[0].x + 20 && d.shapes[1].x > before.shapes[1].x + 20 && d.shapes[2].x === before.shapes[2].x, 'dragging moves the whole selection only');
// shift-click adds red rect
const red = await cpos(445, 225);
await page.keyboard.down('Shift'); await page.mouse.click(red.x, red.y); await page.keyboard.up('Shift');
await rclick(red);
m = await menus();
ok(m[0]?.some((t) => t.startsWith('Delete (3 items)')), 'shift-click added: ' + m[0]?.at(-1));
ok(['Cut', 'Copy', 'Duplicate', 'Colour', 'Fill', 'Line width', 'Bring to front', 'Send to back', 'Group', 'Copy selection as image'].every((l) => m[0].some((t) => t.startsWith(l))), 'item menu has the expected entries');
await clickItem('Duplicate');
d = await fsData();
ok(d.shapes.length === 6, 'Duplicate made copies: ' + d.shapes.length);
await page.keyboard.down('Meta'); await page.keyboard.press('KeyZ'); await page.keyboard.up('Meta'); await wait(80);
ok((await fsData()).shapes.length === 3, 'undo duplicate');
// copy/paste via keyboard
await page.mouse.click(red.x, red.y);
await page.keyboard.down('Meta'); await page.keyboard.press('KeyC'); await page.keyboard.press('KeyV'); await page.keyboard.up('Meta'); await wait(80);
ok((await fsData()).shapes.length === 4, 'Cmd+C / Cmd+V pastes');
// label menu: colour
const lab = await cpos(85, 196);
await rclick(lab);
m = await menus();
ok(m[0]?.[0]?.startsWith('Edit text') && m[0].some((t) => t.startsWith('Text size')), 'label menu: Edit text + Text size');
await clickItem('Colour');
await clickItem('Red');
ok((await fsData()).labels[0].color === '#ef4444', 'label recoloured red');
// empty canvas menu
await rclick(await cpos(650, 360));
m = await menus();
ok(['Paste here', 'Select all', 'Add text here', 'Insert template', 'Tool', 'Undo', 'Redo', 'Canvas size', 'Copy drawing as image', 'Clear drawing'].every((l) => m[0].some((t) => t.startsWith(l))), 'canvas menu entries: ' + JSON.stringify(m[0]));
await clickItem('Insert template'); 
m = await menus();
ok(m.length === 2 && m[1].includes('Array'), 'template submenu opens');
await page.keyboard.press('Escape'); await wait(100);
// select all + group
await page.focus('canvas[role=img]');
await page.keyboard.down('Meta'); await page.keyboard.press('KeyA'); await page.keyboard.press('KeyG'); await page.keyboard.up('Meta'); await wait(80);
d = await fsData();
const gs = new Set([...d.shapes, ...d.labels].map((q) => q.g));
ok(gs.size === 1 && [...gs][0], 'Cmd+A, Cmd+G grouped everything');
await page.mouse.click(lab.x + 300, lab.y + 150); // deselect
await rclick(red);
m = await menus();
ok(m[0].some((t) => t.startsWith('Ungroup')) && m[0].some((t) => t.startsWith('Delete (5 items)')), 'click selects whole group; Ungroup offered');
await clickItem('Ungroup');
d = await fsData();
ok([...d.shapes, ...d.labels].every((q) => !q.g), 'ungrouped');

// ── diagram (array) menu
const arr = await page.$$('[data-type=diagramEmbed]');
const rDiagram = async (el) => { const sp = await el.$('[role=group] > div span.ml-auto'); await sp.scrollIntoView(); await wait(700); const bb = await sp.boundingBox(); await page.mouse.click(bb.x + 10, bb.y + bb.height / 2, { button: 'right' }); await wait(120); };
await rDiagram(arr[0]);
m = await menus();
ok(['Change type', 'Rename diagram', 'Duplicate diagram', 'Move up', 'Move down', 'Delete diagram', 'Add text below'].every((l) => m[0]?.some((t) => t.startsWith(l))), 'diagram menu: ' + JSON.stringify(m[0]));
await clickItem('Duplicate diagram');
let types = await page.evaluate(() => window.__editor.getJSON().content.map((n) => n.type));
ok(types.filter((t) => t === 'diagramEmbed').length === 3, 'duplicated diagram: ' + types.join(','));
const arr2 = await page.$$('[data-type=diagramEmbed]');
await rDiagram(arr2[0]);
await clickItem('Move up');
types = await page.evaluate(() => window.__editor.getJSON().content.map((n) => n.type));
ok(types[1] === 'diagramEmbed' && types[2] === 'codeEmbed', 'moved up above the code block: ' + types.join(','));
// change type via submenu
const arr3 = await page.$$('[data-type=diagramEmbed]');
await rDiagram(arr3[0]);
await clickItem('Change type');
await clickItem('Stack');
await wait(200);
// confirm dialog may appear (array is unedited → no confirm)
const t1 = await page.evaluate(() => { const id = window.__editor.getJSON().content[1].attrs.blockId; return window.__store.get(id).content.diagramType; });
ok(t1 === 'stack', 'type changed from menu: ' + t1);

// ── code block
await (await page.$('.monaco-editor')).scrollIntoView(); await wait(700); await wait(100);
const lines = await page.$('.monaco-editor .view-lines');
const lb = await lines.boundingBox();
await page.mouse.click(lb.x + 40, lb.y + 8);
await page.mouse.click(lb.x + 40, lb.y + 8, { button: 'right' }); await wait(150);
m = await menus();
ok(['Cut', 'Paste', 'Select all', 'Toggle comment', 'Format code', 'Find', 'Run', 'Copy all code', 'Copy as Markdown', 'Download as .js', 'Language', 'Word wrap', 'Text size', 'Duplicate code block'].every((l) => m[0]?.some((t) => t.startsWith(l))), 'editor menu: ' + JSON.stringify(m[0]));
await clickItem('Toggle comment');
await wait(150);
let code = await page.evaluate(() => window.__store.get('b1').content.text);
ok(code.startsWith('// const a'), 'toggle comment applied: ' + JSON.stringify(code.slice(0, 20)));
// header right-click: no editing items; keyboard to Language > Python
const header = await page.$('[data-type=codeEmbed] .rounded-t-xl');
await header.scrollIntoView(); await wait(700); await wait(100);
const hb4 = await header.boundingBox();
await page.mouse.click(hb4.x + hb4.width / 2, hb4.y + hb4.height / 2, { button: 'right' }); await wait(120);
m = await menus();
ok(m[0][0].startsWith('Cut') && m[0].some((t) => t.startsWith('Run')), 'header menu matches the editor menu (same entries everywhere): ' + m[0][0]);
for (let i = 0; i < 30; i++) {
  const cur = await page.evaluate(() => document.activeElement?.textContent?.trim() || '');
  if (cur.startsWith('Language')) break;
  await page.keyboard.press('ArrowDown');
}
await page.keyboard.press('ArrowRight'); await wait(100);
await page.keyboard.press('ArrowDown'); // Python
await page.keyboard.press('Enter'); await wait(150);
ok(await page.evaluate(() => window.__store.get('b1').language) === 'python', 'keyboard: Language ▸ Python');
// word wrap toggle via menu
await page.mouse.click(hb4.x + hb4.width / 2, hb4.y + hb4.height / 2, { button: 'right' }); await wait(120);
await clickItem('Text size'); await clickItem('18px');
ok(await page.evaluate(() => JSON.parse(localStorage.getItem('code_font_size'))) === 18, 'code text size saved');
// stdin textarea keeps native menu: not testable for native; check no ctx menu opens on title input
await page.click('[data-type=codeEmbed] input[placeholder^="Name this block"]', { button: 'right' }); await wait(100);
ok((await menus()).length === 0, 'title input keeps browser menu');
await page.screenshot({ path: `${process.env.E2E_OUT}/menus.png` });
ok(!errors.length, 'no errors ' + errors.join(' | '));
await browser.close(); process.exit(fail ? 1 : 0);
