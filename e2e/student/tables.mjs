import assert from 'node:assert/strict';
import { expect } from '@playwright/test';
import { writeFile } from 'node:fs/promises';

// Check the rendered tip against the painted border, not the routing implementation.
export async function tables({ page, $, button, drag, center, point, shot, open, field, download, neutral, out }) {
  const rows = $('#nodes > g');
  const row = i => rows.nth(i);
  const cell = (i, j) => row(i).locator('g[data-cell-id]').nth(j);
  const line = $('#edges > g');
  const selectLine = async () => $('#objects').selectOption(await line.getAttribute('data-id'));
  const offset = (p, x, y) => ({ x: p.x + x, y: p.y + y });
  const readDrawing = async () => JSON.parse(await download('Save drawing'));
  for (const [i, x, y] of [[0, 230, 155], [1, 690, 490]]) {
    await button('Table').click();
    await $('#board').click({ position: { x, y } });
    await field('#name', `Row ${i + 1}`);
    for (let j = 0; j < 3; j++) {
      await cell(i, j).dblclick();
      await field('#inline-label', `${i ? 'B' : 'A'}${j + 1}`);
      if (i && j < 2) await $('#cellUnderline').check();
    }
  }
  await expect($('#nodes [data-cell-id] text[text-decoration=underline]')).toHaveCount(2);
  const source = await cell(0, 0).getAttribute('data-cell-id');
  const target = await cell(1, 1).getAttribute('data-cell-id');
  const selected = $(`#nodes [data-cell-id="${target}"]`);
  const tip = async () => {
    const expected = await selected.locator('rect').evaluate(r => ({
      x: r.x.baseVal.value + r.width.baseVal.value / 2, y: r.y.baseVal.value,
    }));
    const actual = await line.locator('polygon[data-arrow=end]').evaluate(p => ({ x: p.points[0].x, y: p.points[0].y }));
    assert.ok(Math.abs(actual.x - expected.x) < 0.01 && Math.abs(actual.y - expected.y) < 0.01,
      `Expected tip on chosen cell ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
    return actual;
  };
  await button('Connect').click();
  await button('Double').click();
  await $('#endArrow').check();
  await drag(await center(cell(0, 0)), await center(selected));
  await expect(line).toHaveCount(1);
  await expect(line.locator('path:not(.edge-hit)')).toHaveCount(2);
  await tip();
  const middle = $('[data-handle=midpoint]').nth(1);
  await drag(await center(middle), await point(415, 295));
  const bend = $('[data-handle=bend]');
  await expect(bend).toHaveCount(1);
  await drag(await center(bend), await point(440, 310));
  await tip();
  const initial = await readDrawing();
  assert.equal(initial.edges[0].toCellId, target);
  assert.equal(initial.edges[0].fromCellId, source);
  assert.deepEqual(initial.edges[0].bends, [{ x: 440, y: 310 }]);
  await page.locator('.viewport').focus();
  await page.keyboard.down('Delete');
  await page.keyboard.down('Delete'); // Holding Delete must never remove the parent line.
  await page.keyboard.up('Delete');
  await expect(line).toHaveCount(1);
  await expect(bend).toHaveCount(0);
  await button('Undo').click();
  await expect(bend).toHaveCount(1);
  await selected.click();
  await field('#cellLabel', 'Moved');
  await button('Move right').click();
  assert.equal(await cell(1, 2).getAttribute('data-cell-id'), target);
  await tip();
  const divider = await center($(`[data-handle=divider][data-cell-id="${target}"]`));
  await drag(divider, offset(divider, 45, 0));
  assert.ok(Number(await $('#cellWidth').inputValue()) > 130);
  await tip();
  for (const i of [0, 1]) {
    await cell(i, 0).click();
    const grip = await center($('[data-handle=row]'));
    await drag(grip, offset(grip, i ? -65 : 105, 20));
    await tip();
  }
  await button('Undo').click();
  await tip();
  await button('Redo').click();
  const edited = await tip();
  await page.reload();
  await expect(line).toHaveCount(1);
  assert.deepEqual(await tip(), edited);
  const bytes = await download('Save drawing');
  const drawing = JSON.parse(bytes);
  assert.deepEqual(drawing.edges, initial.edges);
  assert.equal(drawing.nodes[1].cells[2].label, 'Moved');
  assert.ok(drawing.nodes.every((n, i) => n.y > initial.nodes[i].y + 10));
  await shot('rows');
  await selectLine();
  await neutral();
  await shot('line-edit');
  const xml = (await download('Export SVG')).toString();
  await writeFile(`${out}/rows.svg`, xml);
  assert.doesNotMatch(xml, /edge-hit|data-id|data-handle|data-cell-id|data-arrow|<script/);
  const exported = await page.evaluate(text => {
    const root = new DOMParser().parseFromString(text, 'image/svg+xml');
    const arrow = root.querySelector('polygon');
    return { tip: arrow.getAttribute('points').split(' ')[0].split(',').map(Number),
      underlines: root.querySelectorAll('[text-decoration=underline]').length };
  }, xml);
  assert.equal(exported.underlines, 2);
  assert.ok(Math.abs(exported.tip[0] - edited.x) < 0.01 && Math.abs(exported.tip[1] - edited.y) < 0.01);
  await drag(await center($('[data-handle=end]')), await center(cell(1, 0)));
  const retargeted = await readDrawing();
  assert.equal(retargeted.edges[0].toCellId, drawing.nodes[1].cells[0].id);
  assert.deepEqual(retargeted.edges[0].bends, drawing.edges[0].bends);
  await open(bytes);
  await tip();
  await selected.click();
  await button('Delete cell').click();
  await expect(line).toHaveCount(0);
  await button('Undo').click();
  await tip();
  assert.deepEqual(await readDrawing(), drawing);
  await selected.click();
  await button('Duplicate').click();
  await button('Connect').click();
  const options = await $('#from option').allTextContents();
  assert.equal(new Set(options).size, options.length, 'Keyboard endpoints must distinguish a duplicated row');
  await button('Undo').click();
  await selected.click();
  await page.keyboard.down('Backspace');
  await page.keyboard.down('Backspace');
  await page.keyboard.up('Backspace');
  await expect(rows).toHaveCount(2);
  await expect(row(1).locator('[data-cell-id]')).toHaveCount(2);
  await button('Undo').click();
  await tip();
  await page.close();
}
