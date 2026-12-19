import test from 'node:test';
import assert from 'node:assert/strict';
import { size, cellRect, edgeGeometry, lanesFor } from './geometry.mjs';

const point = (x, y) => ({ x, y });
const shape = (id, x, y, kind = 'rectangle') => ({ id, x, y, kind, width: 100, height: 60 });
const a = shape('a', 100, 100), b = shape('b', 400, 100);
const row = { ...shape('r', 300, 300, 'table'), width: 300,
  cells: [{ id: 'l', width: 60 }, { id: 'm', width: 100 }, { id: 'r', width: 140 }] };
const both = { startArrow: true, endArrow: true, style: 'double' };
const close = (n, expected) => assert.ok(Math.abs(n - expected) < 1e-6, `${n} != ${expected}`);

function check(g) {
  for (const n of [g.x, g.y, g.sx, g.sy, g.ex, g.ey]) assert.ok(Number.isFinite(n));
  for (const d of [g.d, ...g.strokes]) assert.doesNotMatch(d, /NaN|Infinity|undefined/);
  for (const [end, triangle] of Object.entries(g.arrows)) {
    const [tip, left, right] = triangle;
    const start = end === 'start';
    assert.deepEqual(tip, g.points.at(start ? 0 : -1));
    const next = g.points.at(start ? 1 : -2);
    const dx = next.x - tip.x, dy = next.y - tip.y;
    const x = (left.x + right.x) / 2 - tip.x, y = (left.y + right.y) / 2 - tip.y;
    close(dx * y - dy * x, 0);
    assert.ok(dx * x + dy * y > 0);
  }
}

test('full dimensions determine horizontal, vertical and diagonal intersections', () => {
  assert.deepEqual(size(a), { w: 50, h: 30 });
  assert.deepEqual(edgeGeometry(a, b).points, [point(150, 100), point(350, 100)]);
  assert.deepEqual(edgeGeometry(a, shape('c', 100, 300)).points, [point(100, 130), point(100, 270)]);
  for (const [kind, factor] of [['rectangle', 1], ['ellipse', Math.SQRT1_2], ['diamond', 0.5], ['triangle', 1 / 3]]) {
    const [p] = edgeGeometry({ ...a, kind }, shape('c', 300, -20)).points;
    close(p.x, 100 + factor * 50);
    close(p.y, 100 - factor * 30);
  }
  for (const kind of ['square', 'circle']) {
    const [p] = edgeGeometry({ ...a, kind, height: 100 }, shape('c', 300, 300)).points;
    close(p.y, kind === 'square' ? 150 : 100 + 50 * Math.SQRT1_2);
  }
});

test('cell ID follows reorder, movement and resize without retargeting', () => {
  const e = { ...both, toCellId: 'm' };
  assert.deepEqual(cellRect(row, 'm'), { x: 210, y: 270, width: 100, height: 60 });
  assert.deepEqual(edgeGeometry(a, row, e).arrows.end[0], point(260, 270));
  const moved = { ...row, x: 500, y: 400, width: 340, cells: [row.cells[2], row.cells[0], { id: 'm', width: 140 }] };
  const g = edgeGeometry(a, moved, e);
  check(g);
  assert.deepEqual(g.arrows.end[0], point(600, 370));
  assert.equal(g.points.at(-2).x, 600);
  assert.equal(cellRect(row, 'missing'), null);
  assert.throws(() => edgeGeometry(a, row, { toCellId: 'missing' }));
});

test('same-row links and loops leave via exposed borders', () => {
  for (const cell of ['l', 'm']) {
    const g = edgeGeometry(row, row, { ...both, fromCellId: 'm', toCellId: cell });
    check(g);
    assert.equal(g.points[0].y, 270);
    assert.equal(g.points.at(-1).y, 270);
    assert.notEqual(g.points[0].x, g.points.at(-1).x);
    assert.ok(g.points.slice(1, -1).every(p => p.y < 270));
    assert.ok(g.midpoints.every(p => p.index === 0));
  }
});

test('parallel and reverse connections share a lane group, not a path', () => {
  const edges = ['a', 'b', 'a', 'b'].map((from, id) => ({ id, from, to: from === 'a' ? 'b' : 'a' }));
  const lanes = lanesFor(edges);
  assert.deepEqual([...lanes.values()], [0, 1, -1, 2]);
  const paths = edges.map(e => (e.from === 'a' ? edgeGeometry(a, b, e, lanes.get(e.id)).points
    : edgeGeometry(b, a, e, lanes.get(e.id)).points.reverse()));
  assert.equal(new Set(paths.map(p => JSON.stringify(p))).size, 4);
  assert.deepEqual([...lanesFor([...edges, { id: 5, from: 'a', to: 'c' }]).values()], [0, 1, -1, 2, 0]);
});

const upper = { ...row, id: 'upper', y: 100, height: 44, cells: row.cells.map(c => ({ ...c, width: 100 })) };
const lower = { ...upper, id: 'lower', y: 300 };

test('crossing cell pairs have separate horizontal runs without shifting the first line', () => {
  const edges = ['l', 'r'].map((fromCellId, id) => ({ id, from: upper.id, to: lower.id,
    fromCellId, toCellId: id ? 'l' : 'r' }));
  const lanes = lanesFor(edges);
  const [first, second] = edges.map(e => edgeGeometry(upper, lower, e, lanes.get(e.id)));
  assert.deepEqual(first.points, [point(200, 122), point(200, 200), point(400, 200), point(400, 278)]);
  assert.equal(second.points[1].y, second.points[2].y);
  assert.notEqual(second.points[1].y, 200);
  assert.equal(lanesFor(edges.slice(0, 1)).get(0), lanes.get(0));
});

test('a single manual loop bend keeps separate outgoing and returning legs', () => {
  for (const [node, cells] of [[a, {}], [lower, { fromCellId: 'm', toCellId: 'm' }]]) {
    const bend = point(node.x, node.y - 90);
    const g = edgeGeometry(node, node, { ...both, ...cells, bends: [bend] });
    check(g);
    assert.notDeepEqual(g.points[0], g.points.at(-1));
    assert.equal(new Set(g.points.map(p => JSON.stringify(p))).size, g.points.length);
    assert.ok(g.points.some(p => p.x === bend.x && p.y === bend.y));
  }
});

test('parallel elbow stays in the gap between unequal rectangles', () => {
  const g = edgeGeometry({ ...a, x: 200, y: 200, width: 80, height: 100 },
    { ...b, x: 420, y: 200, width: 320, height: 100 }, both, 1);
  check(g);
  assert.deepEqual(g.points[1], point(250, 224));
  assert.equal(g.points.at(-1).x, 260);
});

test('covered bends are hidden without changing stored coordinates or insertion indices', () => {
  const source = { ...a, y: 300, width: 120, height: 64 };
  const target = { ...source, id: 'b', x: 300 };
  const bends = [point(270, 300)];
  const g = edgeGeometry(source, target, { ...both, bends });
  check(g);
  assert.deepEqual(g.points, [point(160, 300), point(240, 300)]);
  assert.deepEqual(bends, [point(270, 300)]);
  assert.deepEqual(edgeGeometry(source, { ...target, x: 400 }, { bends }).points[1], bends[0]);
  const partial = edgeGeometry(source, target, { bends: [point(120, 300), point(200, 250), ...bends] });
  assert.deepEqual(partial.midpoints.map(p => p.index), [1, 2]);
});

test('narrow gaps use facing ports and shrink both arrows', () => {
  const g = edgeGeometry(upper, { ...lower, y: 148 }, { ...both, fromCellId: 'm', toCellId: 'm' });
  check(g);
  assert.deepEqual(g.points, [point(300, 122), point(300, 126)]);
  for (const triangle of Object.values(g.arrows)) assert.ok(triangle.every(p => p.y >= 122 && p.y <= 126));
});

test('loops use the available space at the top right of the sheet', () => {
  const corner = { ...a, x: 1150, y: 30 };
  const top = { ...upper, y: 22 };
  for (const g of [edgeGeometry(corner, corner, both),
    edgeGeometry(top, top, { ...both, fromCellId: 'l', toCellId: 'r' })]) {
    check(g);
    assert.ok(g.points.every(p => p.y >= 0 && p.x <= 1200));
    assert.ok(g.points.some(p => p.y > 60));
  }
});

test('a manual same-row bend moves the crossbar instead of retracing the new segment', () => {
  for (const x of [140, 300, 470]) {
    const g = edgeGeometry(lower, lower, { ...both, fromCellId: 'l', toCellId: 'r', bends: [point(x, 200)] });
    check(g);
    assert.equal(new Set(g.points.map(p => JSON.stringify(p))).size, g.points.length);
    assert.ok(g.points.some(p => p.x === x && p.y === 200));
  }
});

test('a bend beside a row and a crossbar between aligned rows stay outside cell interiors', () => {
  const edge = { ...both, fromCellId: 'l', toCellId: 'r' };
  const beside = edgeGeometry(lower, lower, { ...edge, bends: [point(500, 300)] });
  for (const arrow of Object.values(beside.arrows)) {
    assert.ok(arrow.every(p => Math.abs(p.y - lower.y) >= lower.height / 2));
  }
  const across = edgeGeometry(lower, { ...upper, x: 700, y: 300 }, { ...edge, bends: [point(500, 200)] });
  assert.deepEqual(across.points, [point(200, 278), point(200, 200), point(500, 200), point(800, 200), point(800, 278)]);
});

test('wide manual loops enter on the exposed side and keep separate arrowheads', () => {
  const wide = { ...a, x: 420, y: 200, width: 320, height: 100 };
  for (const y of [200, 235]) {
    const g = edgeGeometry(wide, wide, { ...both, bends: [point(596, y)] });
    assert.equal(g.points[0].x, 580);
    assert.equal(g.points.at(-1).x, 580);
    assert.notEqual(g.points[0].y, g.points.at(-1).y);
    for (const arrow of Object.values(g.arrows)) assert.ok(arrow.every(p => p.x >= 580));
  }
});

test('narrow double strokes and same-side lanes do not coincide with existing borders', () => {
  const edge = { ...both, fromCellId: 'l', toCellId: 'r' };
  const tight = edgeGeometry(upper, { ...lower, y: 148 }, edge);
  for (const d of tight.strokes) {
    const [, y] = d.split(' L ')[1].split(' ').map(Number);
    assert.ok(y > 122 && y < 126);
  }
  const top = { ...upper, y: 22, label: 'Top' };
  const lanes = [0, 1, -1].map(l => edgeGeometry(top, top, edge, l).d);
  assert.equal(new Set(lanes).size, 3);
  const g = edgeGeometry({ ...a, y: 300 }, top, { toCellId: 'r', bends: [point(100, 110)] });
  assert.ok(g.points.at(-2).y >= 80);
});

test('manual approach stays above the row title', () => {
  const g = edgeGeometry(a, { ...lower, label: 'A' }, { toCellId: 'm', bends: [point(100, 190)] });
  assert.equal(g.points.at(-3).y, g.points.at(-2).y);
  assert.ok(g.points.at(-2).y <= 278 - 32);
});

test('self loops differ from coincident distinct shapes and from each other', () => {
  const paths = [0, 1, -1].map(lane => edgeGeometry(a, a, both, lane));
  paths.push(edgeGeometry(a, { ...a, id: 'other' }, both));
  paths.forEach(check);
  assert.equal(new Set(paths.map(g => g.d)).size, 4);
});

test('fixed bends and insertion indices survive duplicates and generated stubs', () => {
  const bends = [point(210, 170), point(210, 170), point(390, 200)];
  const e = { ...both, bends, toCellId: 'm' };
  const g = edgeGeometry(a, row, e);
  check(g);
  assert.deepEqual(g.midpoints.map(p => p.index), [0, 2, 3, 3, 3]);
  const moved = edgeGeometry({ ...a, x: 0 }, { ...row, y: 450 }, e);
  assert.deepEqual(moved.points.slice(1, 3), [bends[0], bends[2]]);
  assert.equal(bends.length, 3);
});

test('arrow tips stay on the center path and strokes stop at bases', () => {
  for (const startArrow of [false, true]) for (const endArrow of [false, true]) {
    const g = edgeGeometry(a, b, { startArrow, endArrow });
    check(g);
    assert.equal(!!g.arrows.start, startArrow);
    assert.equal(!!g.arrows.end, endArrow);
    assert.deepEqual(g.strokes, [`M ${startArrow ? 162 : 150} 100 L ${endArrow ? 338 : 350} 100`]);
  }
  const g = edgeGeometry(a, b, both);
  assert.deepEqual(g.strokes, ['M 162 98 L 338 98', 'M 162 102 L 338 102']);
  assert.equal(g.x, 250);
  assert.ok(g.sx < g.x && g.ex > g.x && g.y < 100);
});

test('double strokes turn corners, bevel reversals and tolerate tiny segments', () => {
  const g = edgeGeometry(a, { ...b, y: 300 }, { ...both, bends: [point(400, 100)] });
  assert.deepEqual(g.strokes, ['M 162 98 L 402 98 L 402 258', 'M 162 102 L 398 102 L 398 258']);
  const tiny = edgeGeometry(a, b, { ...both, bends: [point(150.001, 100), point(320, 100), point(201, 100.001)] });
  check(tiny);
  for (const path of tiny.strokes) {
    for (const n of path.split(' ').filter(s => s !== 'M' && s !== 'L')) assert.ok(Math.abs(Number(n)) < 500);
  }
});
