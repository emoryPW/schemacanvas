export const kinds = ['rectangle', 'square', 'ellipse', 'circle', 'diamond', 'triangle', 'table'];
export const styles = ['single', 'double', 'dashed'];
export const bounds = { width: 1200, height: 800 };
// Counts per drawing, per row and per line respectively. Text limits match HTML maxlength.
export const limits = {
  // Legacy autosaves allowed 500,000 UTF-16 units. Allow their UTF-8 expansion
  // and the new dimensions and routing fields, without relaxing object limits.
  nodes: 500, edges: 1000, bytes: 2_000_000, cells: 32, bends: 64,
  label: 80, endLabel: 16, minSize: 24, minCellWidth: 32,
};
export const empty = () => ({ version: 2, nodes: [], edges: [] });
const id = () => crypto.randomUUID();
const equalSides = kind => kind === 'square' || kind === 'circle';

function clamp(value, min, max) {
  if (!Number.isFinite(value)) throw Error('Invalid dimension or position.');
  return Math.min(max, Math.max(min, value));
}

export function makeCell(width = 100) {
  return { id: id(), label: '', width: clamp(width, limits.minCellWidth, bounds.width), underline: false };
}

// For edits, pass a node with the desired center and full dimensions. Row widths
// come from cells; reserve room for later cells even when resizing past the sheet.
export function fitNode(node) {
  if (!kinds.includes(node.kind)) throw Error('Invalid shape.');
  const n = { ...node };
  if (n.kind === 'table') {
    if (!n.cells.length || n.cells.length > limits.cells) throw Error('Invalid cell count.');
    n.width = 0;
    n.cells = n.cells.map((cell, i) => {
      const reserve = (n.cells.length - i - 1) * limits.minCellWidth;
      const width = clamp(cell.width, limits.minCellWidth, bounds.width - n.width - reserve);
      n.width += width;
      return { ...cell, width };
    });
  } else {
    n.width = clamp(n.width, limits.minSize, equalSides(n.kind) ? bounds.height : bounds.width);
  }
  n.height = equalSides(n.kind) ? n.width : clamp(n.height, limits.minSize, bounds.height);
  n.x = clamp(n.x, n.width / 2, bounds.width - n.width / 2);
  n.y = clamp(n.y, n.height / 2, bounds.height - n.height / 2);
  return n;
}

export function makeNode(kind, x, y, width, height) {
  const table = kind === 'table';
  const node = {
    id: id(), kind, x, y, label: '', style: 'single', underline: false,
    width: width ?? (table ? 300 : equalSides(kind) ? 88 : 120),
    height: height ?? (table ? 44 : 64),
  };
  if (table) node.cells = Array.from({ length: 3 }, () => makeCell(node.width / 3));
  return fitNode(node);
}

export function duplicateNode(node) {
  const copy = { ...node, id: id(), x: node.x + 24, y: node.y + 24 };
  if (node.cells) copy.cells = node.cells.map(cell => ({ ...cell, id: id() }));
  return fitNode(copy);
}

// Targets are {id} for shapes or {id, cellId} for rows. Ownership is checked on save/open.
export function makeEdge(from, to, { style = 'single', startArrow = false, endArrow = false } = {}) {
  const edge = {
    id: id(), from: from.id, to: to.id, label: '', startLabel: '', endLabel: '',
    style, startArrow, endArrow, bends: [],
  };
  if (from.cellId !== undefined) edge.fromCellId = from.cellId;
  if (to.cellId !== undefined) edge.toCellId = to.cellId;
  return edge;
}

export function withoutObject(drawing, id, cellId) {
  if (cellId !== undefined) {
    const row = drawing.nodes.find(n => n.id === id);
    if (!row?.cells?.some(c => c.id === cellId) || row.cells.length === 1) return drawing;
    const cells = row.cells.filter(c => c.id !== cellId);
    return {
      ...drawing,
      nodes: drawing.nodes.map(n => n === row ? fitNode({ ...n, cells }) : n),
      edges: drawing.edges.filter(e => e.fromCellId !== cellId && e.toCellId !== cellId),
    };
  }
  return {
    ...drawing,
    nodes: drawing.nodes.filter(n => n.id !== id),
    edges: drawing.edges.filter(e => e.id !== id && e.from !== id && e.to !== id),
  };
}

function label(value, max = limits.label) {
  // XML 1.0 characters; Unicode mode treats valid surrogate pairs as one code point.
  if (typeof value !== 'string' || value.length > max
    || /[^\t\n\r -퟿-�\u{10000}-\u{10FFFF}]/u.test(value)) {
    throw Error('Invalid drawing label.');
  }
  return value;
}

function flag(value) {
  if (typeof value !== 'boolean') throw Error('Invalid drawing option.');
  return value;
}

function point(p) {
  if (clamp(p.x, 0, bounds.width) !== p.x || clamp(p.y, 0, bounds.height) !== p.y) {
    throw Error('Point outside the drawing sheet.');
  }
  return { x: p.x, y: p.y };
}

// Version 1 calculated dimensions from the label and combined text and outline styles.
function legacyNode(n, base) {
  const mapping = new Map([
    ['entity', ['rectangle', ['single', 'double']]],
    ['relationship', ['diamond', ['single', 'double']]],
    ['attribute', ['ellipse', [...styles, 'underlined']]],
    ['isa', ['triangle', ['single']]],
  ]);
  const [kind, allowed] = mapping.get(n.kind) ?? [];
  if (!allowed?.includes(n.style)) throw Error('Invalid legacy shape.');
  const underline = n.style === 'underlined';
  return fitNode({
    ...base, kind, style: underline ? 'single' : n.style, underline,
    x: Math.round(clamp(n.x, 10, bounds.width - 10)), y: Math.round(clamp(n.y, 10, bounds.height - 10)),
    width: clamp(base.label.length * 8 + 24, 106, 580), height: kind === 'triangle' ? 58 : 50,
  });
}

function validate(raw, legacy = false) {
  if (raw?.version !== (legacy ? 1 : 2) || !Array.isArray(raw.nodes) || !Array.isArray(raw.edges)) {
    throw Error('Not a Student drawing.');
  }
  if (raw.nodes.length > limits.nodes || raw.edges.length > limits.edges) throw Error('Too many drawing objects.');
  const seen = new Set();
  function item(value) {
    if (typeof value?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,60}$/.test(value.id) || seen.has(value.id)) {
      throw Error('Missing, invalid or duplicate ID.');
    }
    seen.add(value.id);
    return { id: value.id, label: label(value.label) };
  }
  const nodes = Array.from(raw.nodes, n => {
    const base = item(n);
    if (legacy) return legacyNode(n, base);
    if (!styles.includes(n.style)) throw Error('Invalid outline.');
    const node = {
      ...base, kind: n.kind, ...point(n), width: n.width, height: n.height,
      style: n.style, underline: flag(n.underline),
    };
    if (n.kind === 'table') {
      if (!Array.isArray(n.cells) || n.cells.length > limits.cells) throw Error('Invalid row.');
      node.cells = Array.from(n.cells, c => ({ ...item(c), width: c.width, underline: flag(c.underline) }));
    } else if (n.cells !== undefined) throw Error('Unexpected cells.');
    // Unlike interactive edits, importing must never silently resize or move v2 objects.
    const fit = fitNode(node);
    if (fit.width !== n.width || fit.height !== n.height || fit.x !== n.x || fit.y !== n.y
      || fit.cells?.some((c, i) => c.width !== n.cells[i].width)) throw Error('Invalid shape dimensions or position.');
    return node;
  });
  const byId = new Map(nodes.map(n => [n.id, n]));
  function endpoint(edge, e, side) {
    const n = byId.get(e[side]);
    const key = `${side}CellId`;
    if (!n || (n.cells ? !n.cells.some(c => c.id === e[key]) : e[key] !== undefined)) {
      throw Error('A connection points to a missing shape or cell.');
    }
    edge[side] = n.id;
    if (n.cells) edge[key] = e[key];
  }
  const edges = Array.from(raw.edges, e => {
    const edge = item(e);
    if (!styles.includes(e.style)) throw Error('Invalid line style.');
    edge.style = e.style;
    endpoint(edge, e, 'from');
    endpoint(edge, e, 'to');
    for (const key of ['startLabel', 'endLabel']) {
      edge[key] = legacy && e[key] === undefined ? '' : label(e[key], limits.endLabel);
    }
    edge.startArrow = legacy ? false : flag(e.startArrow);
    edge.endArrow = legacy ? false : flag(e.endArrow);
    if (!legacy && (!Array.isArray(e.bends) || e.bends.length > limits.bends)) throw Error('Invalid line bends.');
    edge.bends = legacy ? [] : Array.from(e.bends, point);
    return edge;
  });
  return { version: 2, nodes, edges };
}

function checkedText(text) {
  if (typeof text !== 'string' || text.length > limits.bytes || new TextEncoder().encode(text).length > limits.bytes) {
    throw Error('Drawing file is too large.');
  }
  return text;
}

export function parseDrawing(text) {
  const raw = JSON.parse(checkedText(text));
  const drawing = validate(raw, raw?.version === 1);
  checkedText(JSON.stringify(drawing));
  return drawing;
}

export function serializeDrawing(drawing) {
  return checkedText(JSON.stringify(validate(drawing)));
}
