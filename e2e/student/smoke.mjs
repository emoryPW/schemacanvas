// From the repository root: node student/stage.mjs, then serve .tmp/student on 8126.
import { mkdir, readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { chromium, expect } from '@playwright/test';
import { tables } from './tables.mjs';

const base = new URL(process.env.STUDENT_URL || 'http://127.0.0.1:8126/');
const out = '.tmp/student-shots';
const forbidden = /\b(entity|entities|attribute|relationship|isa|foreign key|primary key|example|validate|convert|auto.layout|sql|hint|cardinality)\b/i;
const runtime = ['', 'style.css', 'app.mjs', 'geometry.mjs', 'model.mjs', 'gestures.mjs', 'inspector.mjs', 'render.mjs', 'favicon.ico'];
const errors = [];
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });

async function workspace(mobile = false) {
  const page = await browser.newPage(mobile ? {
    viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true,
  } : { viewport: { width: 1440, height: 960 } });
  page.setDefaultTimeout(5000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', req => {
    const url = new URL(req.url());
    const bundled = url.origin === base.origin && url.pathname.startsWith(base.pathname)
      && /^assets\/index-[\w-]+\.(js|css)$/.test(url.pathname.slice(base.pathname.length));
    if (!bundled && !runtime.some(file => new URL(file, base).href === req.url())) errors.push(`Unexpected request: ${req.url()}`);
  });
  const $ = selector => page.locator(selector);
  const button = name => page.getByRole('button', { name, exact: true });
  const shot = name => page.screenshot({ path: `${out}/${name}.png` });
  async function download(action) {
    const result = page.waitForEvent('download');
    await button(action).click();
    return readFile(await (await result).path());
  }
  async function open(buffer, valid = true) {
    await $('#file').setInputFiles({ name: 'drawing.json', mimeType: 'application/json', buffer });
    await expect($('#status')).toContainText(valid ? 'Drawing opened' : 'Could not open');
  }
  async function drag(from, to, cancel = false) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 7 });
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
  }
  async function center(loc) {
    const r = await loc.boundingBox();
    assert.ok(r, `Expected visible ${loc}`);
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }
  const point = async (x, y) => {
    const r = await $('#board').boundingBox();
    return { x: x + r.x, y: y + r.y };
  };
  async function field(id, value) {
    await $(id).fill(String(value));
    await $(id).press('Enter');
  }
  async function neutral() {
    assert.doesNotMatch(await $('body').ariaSnapshot(), forbidden);
    assert.doesNotMatch(await $('body').textContent(), forbidden);
  }
  await page.goto(base.href);
  await expect($('#board')).toHaveAttribute('data-tool', 'select');
  await neutral();
  return { page, $, button, shot, download, open, drag, center, point, field, neutral, out };
}

async function shapes() {
  const { page, $, button, shot, download, open, drag, center, point, field, neutral } = await workspace();
  const nodes = $('#nodes > g'), lines = $('#edges > g');
  await expect(nodes).toHaveCount(0);
  await button('Square').click();
  await $('#board').click({ position: { x: 170, y: 140 } });
  await expect(nodes).toHaveCount(1);
  await nodes.first().dblclick();
  await field('#inline-label', 'A');
  const resize = await center($('[data-handle=resize]'));
  await drag(resize, { x: resize.x + 32, y: resize.y + 12 });
  assert.equal(await $('#width').inputValue(), await $('#height').inputValue());
  await button('Circle').click();
  await drag(await point(420, 80), await point(560, 190));
  await field('#name', '<literal>');
  assert.equal(await $('#width').inputValue(), await $('#height').inputValue());
  await drag(await center(button('Diamond')), await point(355, 370));
  await expect(nodes).toHaveCount(3);
  await button('Triangle').click();
  await drag(await point(150, 330), await point(250, 410), true);
  await expect(nodes).toHaveCount(3);
  const ids = await nodes.evaluateAll(gs => gs.map(g => g.dataset.id));
  await button('Connect').click();
  await button('Dashed').click();
  await nodes.first().click();
  await nodes.nth(1).click();
  await expect(lines).toHaveCount(1);
  await expect(lines.locator('path[stroke-dasharray]')).toHaveCount(1);
  await field('#endLabel', 'N');
  await button('Connect').click();
  await $('#from').selectOption(ids[1]);
  await $('#to').selectOption(ids[2]);
  await button('Draw connection').press('Enter');
  await expect(lines).toHaveCount(2);
  await neutral();
  const before = await nodes.first().getAttribute('transform');
  await drag(await center(nodes.first()), await point(220, 240));
  const after = await nodes.first().getAttribute('transform');
  assert.notEqual(after, before);
  await button('Undo').click();
  await expect(nodes.first()).toHaveAttribute('transform', before);
  await button('Redo').click();
  await expect(nodes.first()).toHaveAttribute('transform', after);
  await page.reload();
  await expect(nodes).toHaveCount(3);
  await expect(lines).toHaveCount(2);
  await shot('shapes');
  const json = await download('Save drawing');
  assert.doesNotMatch(json.toString(), forbidden);
  const saved = JSON.parse(json);
  assert.equal(saved.version, 2);
  assert.equal(saved.edges[0].endLabel, 'N');
  assert.deepEqual(saved.nodes.map(n => n.kind), ['square', 'circle', 'diamond']);
  assert.deepEqual(saved.nodes.slice(0, 2).map(n => [n.width, n.height]), [[120, 120], [140, 140]]);
  const xml = (await download('Export SVG')).toString();
  assert.match(xml, /&lt;literal&gt;/);
  assert.doesNotMatch(xml, /edge-hit|student-selected|data-handle|data-id|<script/);
  assert.doesNotMatch(xml, forbidden);
  await $('#objects').selectOption(ids[1]);
  await button('Delete').click();
  await expect(lines).toHaveCount(0);
  await open(json);
  await expect(lines).toHaveCount(2);
  await open(Buffer.from('{"models":{}}'), false);
  assert.deepEqual(JSON.parse(await download('Save drawing')), saved);
  await open(Buffer.from(JSON.stringify({ version: 1, nodes: [
    { id: 'v1', kind: 'attribute', label: 'Z', x: 200, y: 100, style: 'underlined' },
  ], edges: [] })));
  await expect(nodes.locator('ellipse')).toHaveCount(1);
  await expect(nodes.locator('text')).toHaveAttribute('text-decoration', 'underline');
  await neutral();
  await button('Undo').click();
  await expect(lines).toHaveCount(2);
  await open(Buffer.from(JSON.stringify(saved).replace('<literal>', 'Café'), 'latin1'), false);
  assert.deepEqual(JSON.parse(await download('Save drawing')), saved);
  await nodes.first().dblclick();
  await $('#inline-label').fill('未完成');
  await page.reload();
  await expect(nodes.first()).toHaveText('未完成');
  await nodes.first().click();
  await $('#name').fill('Renamed');
  await page.reload();
  await expect(nodes.first()).toHaveText('Renamed');
  await nodes.first().click();
  await $('#width').fill('160');
  await page.reload();
  const resized = JSON.parse(await download('Save drawing')).nodes[0];
  assert.deepEqual([resized.width, resized.height], [160, 160]);
  await page.close();
}

async function parallelLines() {
  const { page, $, button, point, field, download } = await workspace();
  for (const x of [100, 500]) {
    await button('Square').click();
    await $('#board').click({ position: { x, y: 150 } });
  }
  for (const label of ['A', 'B']) {
    await button('Connect').click();
    await $('#nodes > g').first().click();
    await $('#nodes > g').last().click();
    await field('#name', label);
  }
  await button('Select').click();
  const p = await point(160, 150);
  await page.mouse.click(p.x, p.y);
  await expect($('#name')).toHaveValue('A');
  await page.keyboard.press('Delete');
  assert.deepEqual(JSON.parse(await download('Save drawing')).edges.map(e => e.label), ['B']);
  await page.close();
}

async function touch() {
  const { page, $, button, point, shot } = await workspace(true);
  const nodes = $('#nodes > g');
  await button('Circle').tap();
  const a = await point(80, 100);
  await page.touchscreen.tap(a.x, a.y);
  await button('Square').tap();
  const b = await point(260, 100);
  await page.touchscreen.tap(b.x, b.y);
  await expect(nodes).toHaveCount(2);
  await button('Connect').tap();
  await nodes.first().tap();
  await nodes.last().tap();
  await expect($('#edges > g')).toHaveCount(1);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await shot('mobile');
  const cdp = await page.context().newCDPSession(page);
  const dispatch = (type, touchPoints) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints });
  const start = await point(280, 215);
  await dispatch('touchStart', [start]);
  for (const step of [12, 30, 60, 100, 150]) await dispatch('touchMove', [{ x: start.x - step, y: start.y }]);
  await dispatch('touchEnd', []);
  await page.waitForFunction(() => document.querySelector('.viewport').scrollLeft > 0);
  await expect(nodes).toHaveCount(2);
  await expect($('#edges > g')).toHaveCount(1);
  await page.close();
}

try {
  await mkdir(out, { recursive: true });
  await shapes();
  console.log('Shapes, labels, gestures, files and keyboard connections passed.');
  await tables(await workspace());
  console.log('Table cells, bends, arrows, editing, persistence and SVG geometry passed.');
  await parallelLines();
  await touch();
  assert.deepEqual(errors, []);
  console.log('Touch emulation, mobile layout, runtime isolation and page error checks passed.');
} finally { await browser.close(); }
