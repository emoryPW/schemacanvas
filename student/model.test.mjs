import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  bounds, duplicateNode, empty, fitNode, kinds, limits, makeCell, makeEdge, makeNode,
  parseDrawing, serializeDrawing, styles, withoutObject,
} from './model.mjs';

const roundTrip = drawing => assert.deepEqual(parseDrawing(serializeDrawing(drawing)), drawing);
const read = drawing => parseDrawing(JSON.stringify(drawing));
const a = makeNode('rectangle', 100, 100);
const row = makeNode('table', 400, 200);
const cell = (n, i) => ({ id: n.id, cellId: n.cells[i].id });
const middle = cell(row, 1);
const line = {
  ...makeEdge(a, middle, { style: 'double', startArrow: true, endArrow: true }),
  label: '  <試>  ', startLabel: '1', endLabel: 'anything', bends: [{ x: 0, y: 5.25 }, { x: 1200, y: 800 }],
};
const project = { ...empty(), nodes: [a, row], edges: [line] };

test('migrates original sizes, formats, IDs and optional labels; drops arbitrary fields', () => {
  const base = { x: 200, y: 100, style: 'single', label: '', payload: 'ignore' };
  const nodes = [
    { ...base, id: 'a', kind: 'entity', x: -2, style: 'double' },
    { ...base, id: 'b', kind: 'attribute', label: 'abcdefghijkl', style: 'underlined' },
    { ...base, id: 'c', kind: 'relationship' }, { ...base, id: 'd', kind: 'isa' },
  ];
  const edge = { id: 'ab', from: 'a', to: 'b', style: 'dashed', label: '<example>', startLabel: '1' };
  const legacy = { version: 1, nodes, edges: [edge] };
  const drawing = read(legacy);
  assert.deepEqual(drawing.nodes.map(n => n.kind), ['rectangle', 'ellipse', 'diamond', 'triangle']);
  assert.equal(drawing.nodes[0].x, 53);
  assert.equal(drawing.nodes[0].style, 'double');
  assert.equal(drawing.nodes[3].height, 58);
  assert.deepEqual(drawing.nodes[1], {
    id: 'b', kind: 'ellipse', x: 200, y: 100, width: 120, height: 50,
    label: 'abcdefghijkl', style: 'single', underline: true,
  });
  assert.deepEqual(drawing.edges[0], { ...edge, endLabel: '', bends: [], startArrow: false, endArrow: false });
  roundTrip(drawing);
  assert.throws(() => read({ ...legacy, nodes: [{ ...nodes[0], style: 'dashed' }, ...nodes.slice(1)] }));
  assert.throws(() => read({ ...legacy, edges: [{ ...edge, endLabel: 'x'.repeat(17) }] }));
});

test('blank defaults and constrained dimensions for every shape', () => {
  const nodes = kinds.map(kind => makeNode(kind, -500, 900, 180, 60));
  for (const n of nodes) {
    assert.equal(n.label, '');
    assert.equal(n.width, 180);
    assert.equal(n.height, ['square', 'circle'].includes(n.kind) ? 180 : 60);
    assert.equal(n.x, 90);
    assert.equal(n.y, bounds.height - n.height / 2);
  }
  assert.deepEqual(row.cells.map(c => c.label), ['', '', '']);
  roundTrip({ ...empty(), nodes });
  roundTrip({ ...empty(), nodes: [fitNode({ ...row, cells: [makeCell(5000), makeCell()] })] });
});

test('allows all pairings, repeated lines, same-row and same-cell lines', () => {
  const nodes = kinds.map((kind, i) => ({ ...makeNode(kind, 200, 300), style: styles[i % 3], underline: true }));
  const targets = nodes.flatMap(n => n.cells ? n.cells.map((_, i) => cell(n, i)) : [n]);
  const edges = targets.flatMap(from => targets.map(to => makeEdge(from, to)));
  edges.push(makeEdge(targets[0], targets[0]));
  roundTrip({ ...empty(), nodes, edges });
});

test('cell identity survives edits; duplication creates independent IDs', () => {
  const edited = fitNode({ ...row, x: 700, cells: [row.cells[2], row.cells[0],
    { ...row.cells[1], label: '改', underline: true, width: 171 }] });
  const copy = duplicateNode(edited);
  assert.equal(edited.width, 371);
  assert.equal(edited.cells[2].id, line.toCellId);
  assert.notEqual(copy.x, edited.x);
  assert.equal(copy.cells[2].label, '改');
  roundTrip({ ...project, nodes: [a, edited, copy] });
});

test('immutable deletion drops only incident lines and keeps the last cell', () => {
  const keep = makeEdge(cell(row, 0), a);
  const original = { ...project, edges: [line, keep, makeEdge(middle, middle)] };
  const snapshot = structuredClone(original);
  const next = withoutObject(original, row.id, middle.cellId);
  assert.deepEqual(next.edges, [keep]);
  assert.equal(next.nodes[1].width, 200);
  roundTrip(next);
  const last = withoutObject(next, row.id, row.cells[2].id);
  assert.equal(withoutObject(last, row.id, row.cells[0].id), last);
  assert.deepEqual(withoutObject(original, row.id), { ...empty(), nodes: [a] });
  assert.deepEqual(withoutObject(original, line.id).edges, original.edges.slice(1));
  assert.deepEqual(original, snapshot);
});

test('labels preserve XML whitespace and supplementary characters but reject invalid SVG text', () => {
  const valid = 'a\t字\r\n\u{1F600}';
  roundTrip({ ...project, nodes: [{ ...a, label: valid }, row], edges: [{ ...line, endLabel: valid }] });
  for (const label of ['\0', '\b', '\v', '\f', '\x1f', '\ud800', '\udfff', '￾', '￿']) {
    const cells = [{ ...row.cells[0], label }, ...row.cells.slice(1)];
    for (const drawing of [
      { ...project, nodes: [{ ...a, label }, row] },
      { ...project, nodes: [a, { ...row, cells }] },
      { ...project, edges: [{ ...line, startLabel: label }] },
    ]) {
      assert.throws(() => read(drawing), /label/);
      assert.throws(() => serializeDrawing(drawing), /label/);
    }
  }
});

test('rejects malformed records on both save and open', () => {
  const other = duplicateNode(row);
  const nodes = [a, row, other];
  const invalid = [{}, { ...project, version: 3 }, { ...project, nodes: [a, row, a] },
    { ...project, nodes: [a, { ...row, cells: [] }] }, { ...project, nodes: [a, { ...row, width: 1 }] },
    { ...project, nodes: [a, { ...row, cells: [row.cells[0], row.cells[0], row.cells[1]] }] }];
  for (const change of [{ id: 'a b' }, { width: -1 }, { x: 0 }, { y: Infinity }, { width: NaN },
    { kind: 'square' }, { underline: 0 }, { cells: [] }, { label: 'x'.repeat(81) }]) {
    invalid.push({ ...empty(), nodes: [{ ...a, ...change }] });
  }
  for (const change of [{ from: 'missing' }, { toCellId: undefined }, { fromCellId: middle.cellId },
    { toCellId: other.cells[0].id }, { id: middle.cellId }, { startArrow: 'yes' }, { style: 'unknown' },
    { bends: [{ x: 1, y: -1 }] }, { bends: new Array(1) }, { bends: Array(limits.bends + 1).fill(a) }]) {
    invalid.push({ ...project, nodes, edges: [{ ...line, ...change }] });
  }
  for (const drawing of invalid) {
    assert.throws(() => read(drawing));
    assert.throws(() => serializeDrawing(drawing));
  }
});

test('large multilingual v1 autosaves still open and round-trip with v2 metadata', () => {
  const label = '字'.repeat(80);
  const nodes = Array.from({ length: 500 }, (_, i) => ({
    id: `node${i}`, kind: 'attribute', style: 'double', x: 350, y: 75, label,
  }));
  const edges = Array.from({ length: 1000 }, (_, i) => ({
    id: `line${i}`, from: 'node0', to: 'node1', label, style: 'single',
    startLabel: '手'.repeat(16), endLabel: '長'.repeat(16),
  }));
  const original = JSON.stringify({ version: 1, nodes, edges });
  assert.ok(original.length < 500_000 && Buffer.byteLength(original) > 500_000);
  const restored = parseDrawing(original);
  assert.equal(restored.edges[999].endLabel, edges[999].endLabel);
  roundTrip(restored);
});

test('UTF-8 size limit applies to input and compact output', () => {
  const text = serializeDrawing(project);
  const padded = text + ' '.repeat(limits.bytes - Buffer.byteLength(text));
  assert.deepEqual(parseDrawing(padded), project);
  assert.throws(() => parseDrawing(padded + ' '), /too large/);
  const nodes = Array.from({ length: 500 }, () => fitNode({ ...duplicateNode(row),
    cells: Array.from({ length: 14 }, () => ({ ...makeCell(64), label: '文'.repeat(80) })) }));
  const large = { ...empty(), nodes };
  assert.ok(JSON.stringify(large).length < limits.bytes);
  assert.throws(() => serializeDrawing(large), /too large/);
  assert.throws(() => read(large), /too large/);
});
