import { bounds } from './model.mjs';

export function size(n) {
  return { w: n.width / 2, h: n.height / 2 };
}

export function cellRect(table, cellId) {
  let x = table.x - table.width / 2;
  for (const cell of table.cells ?? []) {
    if (cell.id === cellId) {
      return { x, y: table.y - table.height / 2, width: cell.width, height: table.height };
    }
    x += cell.width;
  }
  return null;
}

const distance = (p, q) => Math.hypot(q.x - p.x, q.y - p.y);
const shift = (p, v, amount) => ({ x: p.x + v.x * amount, y: p.y + v.y * amount });
const normal = v => ({ x: -v.y, y: v.x });
function unit(p, q) {
  const length = distance(p, q);
  return length ? { x: (q.x - p.x) / length, y: (q.y - p.y) / length } : { x: 1, y: 0 };
}

// Intersection of a ray from the center with the outside outline.
function anchor(n, toward) {
  const { w, h } = size(n);
  const v = unit(n, toward);
  if (!w || !h) return { x: n.x, y: n.y };
  const a = Math.abs(v.x) / w, b = Math.abs(v.y) / h;
  const scale = 1 / (n.kind === 'ellipse' || n.kind === 'circle' ? Math.hypot(a, b)
    : n.kind === 'diamond' ? a + b
    : n.kind === 'triangle' ? Math.max(v.y / h, 2 * a - v.y / h)
    : Math.max(a, b));
  return shift(n, v, scale);
}

const key = (id, cell) => JSON.stringify([id, cell]);

// Count both directions together. Appending a line never moves an existing one.
export function lanesFor(edges) {
  const counts = new Map(), lanes = new Map();
  for (const e of edges) {
    const pair = JSON.stringify([e.from, e.to].sort());
    const i = counts.get(pair) ?? 0;
    counts.set(pair, i + 1);
    lanes.set(e.id, i % 2 ? (i + 1) / 2 : -Math.floor(i / 2) || 0);
  }
  return lanes;
}

function port(n, cellId) {
  if (n.kind !== 'table') return n;
  const rect = cellRect(n, cellId);
  if (!rect) throw new Error('Missing cell');
  return { ...n, table: n, x: rect.x + rect.width / 2, width: rect.width };
}

// A cell may only be approached from above or below, never through a divider.
function vertical(n, side, offset = 0) {
  return { x: n.x + offset, y: n.y + side * n.height / 2 };
}

function automatic(a, b, self, lane, reversed) {
  const rowA = a.kind === 'table', rowB = b.kind === 'table';
  const gap = Math.abs(a.y - b.y) - (a.height + b.height) / 2;
  const clearance = 32 + Math.abs(lane) * 20;
  const above = Math.min(a.y - a.height / 2, b.y - b.height / 2);
  const below = bounds.height - Math.max(a.y + a.height / 2, b.y + b.height / 2);
  const side = lane < 0 ? (below >= Math.min(clearance + 3, above) ? 1 : -1)
    : (above >= Math.min(clearance + 3, below) ? -1 : 1);
  // Opposite lanes may be forced to the same side near the edge of the sheet.
  const stagger = lane < 0 && Math.min(above, below) < clearance + 3 ? 10 : 0;
  const lift = side * Math.min(clearance + stagger, Math.max(0, (side < 0 ? above : below) - 3));
  const overlap = gap <= 0 && Math.abs(a.x - b.x) <= (a.width + b.width) / 2;
  if (self && !rowA) {
    const horizontal = a.x + a.width / 2 + clearance + 3 > bounds.width && a.x > bounds.width / 2 ? -1 : 1;
    const p = anchor(a, { x: a.x + horizontal, y: a.y });
    const q = vertical(a, side);
    const x = Math.max(3, Math.min(bounds.width - 3, a.x + horizontal * (a.width / 2 + clearance)));
    const y = q.y + lift;
    return [p, { x, y: p.y }, { x, y }, { x: q.x, y }, q];
  }
  if (overlap || ((rowA || rowB) && gap <= 0)) {
    // Same-row elbow. Spread coincident ports, including a loop on one cell.
    const spread = Math.abs(a.x - b.x) < 12 ? (reversed ? -1 : 1) : 0;
    function exit(n, direction) {
      const offset = direction * Math.min(16, n.width / 4);
      if (n.kind === 'table') return vertical(n, side, offset);
      return anchor(n, { x: n.x + offset, y: n.y + side * n.height / 2 });
    }
    const p = exit(a, -spread), q = exit(b, spread);
    const y = (side < 0 ? above : bounds.height - below) + lift;
    return [p, { x: p.x, y }, { x: q.x, y }, q];
  }
  if (rowA || rowB) {
    const sign = Math.sign(b.y - a.y);
    const slot = n => Math.sign(lane) * Math.min(Math.abs(lane) * 8, n.width / 3);
    const p = vertical(a, sign, rowA ? slot(a) : 0);
    const q = vertical(b, -sign, rowB ? slot(b) : 0);
    if (p.x === q.x && gap < 20) return [p, q];
    const y = (p.y + q.y) / 2 + gap / 4 * Math.tanh(lane * 48 / gap);
    return [p, { x: p.x, y }, { x: q.x, y }, q];
  }
  const p = anchor(a, b), q = anchor(b, a);
  if (!lane) return [p, q];
  const mid = shift({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 },
    normal(unit(a, b)), (reversed ? -1 : 1) * lane * 24);
  // Keep the elbow in the open strip between disjoint bounding boxes.
  for (const [axis, dimension] of [['x', 'width'], ['y', 'height']]) {
    const [lo, hi] = a[axis] < b[axis] ? [a, b] : [b, a];
    const left = lo[axis] + lo[dimension] / 2, right = hi[axis] - hi[dimension] / 2;
    if (left < right && (inside(a, mid) || inside(b, mid))) mid[axis] = (left + right) / 2;
  }
  return [anchor(a, mid), mid, anchor(b, mid)];
}

function inside(n, p) {
  const outline = n.table ?? n;
  return distance(outline, p) < distance(outline, anchor(outline, p)) - 1e-7;
}

function approach(n, bend, spread = 0) {
  if (n.kind !== 'table') {
    if (!spread) return [anchor(n, bend)];
    // Spread self-loop ports in shape-relative space. Both ports of a rectangle
    // must lie on a face visible from the bend, even near a corner.
    const { w, h } = size(n);
    const dx = (bend.x - n.x) / w, dy = (bend.y - n.y) / h;
    if (n.kind === 'rectangle' || n.kind === 'square') {
      const along = value => Math.max(-0.5, Math.min(0.5, value)) + spread * 0.35;
      return Math.abs(dx) >= Math.abs(dy)
        ? [{ x: n.x + Math.sign(dx) * w, y: n.y + along(dy) * h }]
        : [{ x: n.x + along(dx) * w, y: n.y + Math.sign(dy) * h }];
    }
    const target = { x: n.x + w * (dx - spread * dy * 0.35), y: n.y + h * (dy + spread * dx * 0.35) };
    return [anchor(n, target)];
  }
  const side = bend.y > n.y ? 1 : -1;
  const tip = vertical(n, side, spread * Math.min(16, n.width / 4));
  const gap = side * (bend.y - tip.y);
  const titleSide = n.y - n.height / 2 >= 26 ? -1 : 1;
  const clearance = n.label && side === titleSide ? 36 : 20;
  if (spread) {
    if (gap > 0) return [tip, { x: tip.x, y: tip.y + side * Math.min(clearance, gap / 2) }];
    const outer = spread * (bend.x - n.x) < 0;
    const y = tip.y + side * (clearance + (outer ? 16 : 0));
    const x = bend.x + (outer ? -spread * 16 : 0);
    return [tip, { x: tip.x, y }, { x, y }, { x, y: bend.y }];
  }
  const y = tip.y + side * (gap > 0 ? Math.min(clearance, gap) : Math.max(24, clearance));
  return [tip, { x: tip.x, y }, { x: bend.x, y }];
}

function route(a, b, e, lane) {
  const from = key(a.id, e.fromCellId), to = key(b.id, e.toCellId);
  const bends = e.bends ?? [];
  const points = [], midpoints = [];
  // Keep splice indices tied to stored bends, not to generated elbows.
  function add(p, index) {
    const prev = points.at(-1);
    if (prev) {
      if (distance(prev, p) < 1e-7) return;
      midpoints.push({ x: (prev.x + p.x) / 2, y: (prev.y + p.y) / 2, index });
    }
    points.push(p);
  }
  const visible = [];
  bends.forEach((p, i) => {
    if (!inside(a, p) && !inside(b, p)) visible.push(i);
  });
  if (!visible.length) {
    const index = bends.findIndex(p => !inside(a, p));
    for (const p of automatic(a, b, from === to, lane, from > to)) add(p, index < 0 ? bends.length : index);
  } else {
    const first = visible[0], last = visible.at(-1);
    const spread = from === to && first === last ? 1 : 0;
    if (a.table && b.table && !spread && first === last && Math.abs(a.y - b.y) < (a.height + b.height) / 2) {
      // Both cells can be in one row or in two horizontally aligned rows.
      // A bend beside the rows needs two outside legs, not a bar through the cells.
      const bend = bends[first];
      const top = Math.min(a.y - a.height / 2, b.y - b.height / 2);
      const bottom = Math.max(a.y + a.height / 2, b.y + b.height / 2);
      function leg(n, other) {
        if (bend.y >= top && bend.y <= bottom) {
          const tight = top < 36 || bottom > bounds.height - 36;
          const side = tight ? (top < 36 ? 1 : -1) : (n === a ? -1 : 1);
          const detour = tight && n === a ? 16 : 0;
          const y = (side < 0 ? top : bottom) + side * (32 + detour);
          const x = bend.x + (bend.x < n.x ? -detour : detour);
          return [vertical(n, side), { x: n.x, y }, { x, y }, { x, y: bend.y }];
        }
        const tip = vertical(n, bend.y < top ? -1 : 1);
        if ((bend.x - n.x) * (other.x - n.x) >= 0) return [tip, { x: n.x, y: bend.y }];
        const y = (tip.y + bend.y) / 2;
        return [tip, { x: tip.x, y }, { x: bend.x, y }];
      }
      for (const p of leg(a, b)) add(p, first);
      add(bend, first);
      for (const p of leg(b, a).reverse()) add(p, last + 1);
      return { points, midpoints };
    }
    for (const p of approach(a, bends[first], -spread)) add(p, first);
    for (const i of visible) add(bends[i], i);
    for (const p of approach(b, bends[last], spread).reverse()) add(p, last + 1);
  }
  return { points, midpoints };
}

// Offset adjacent segments to their intersection. Bevel sharp reversals instead
// of letting a nearly parallel intersection create an unbounded spike.
function offsetPath(points, amount) {
  const result = [];
  let previous;
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1], current = normal(unit(p, points[i]));
    if (!previous) result.push(shift(p, current, amount));
    else {
      const divisor = 1 + previous.x * current.x + previous.y * current.y;
      if (divisor < 0.25) result.push(shift(p, previous, amount), shift(p, current, amount));
      else result.push(shift(p, { x: previous.x + current.x, y: previous.y + current.y }, amount / divisor));
    }
    previous = current;
  }
  result.push(shift(points.at(-1), previous, amount));
  return result;
}

const path = points => points.map(({ x, y }, i) => `${i ? 'L' : 'M'} ${x} ${y}`).join(' ');

function paint(points, e) {
  const line = points.slice(), arrows = {};
  function trim(end, i, j) {
    const tip = points[i], v = unit(tip, points[j]);
    const length = Math.min(12, distance(tip, points[j]) * 0.44);
    const base = shift(tip, v, length);
    arrows[end] = [tip, shift(base, normal(v), length / 2), shift(base, normal(v), -length / 2)];
    line[i] = base;
  }
  if (e.startArrow) trim('start', 0, 1);
  if (e.endArrow) trim('end', points.length - 1, points.length - 2);
  const spacing = points.length < 3 ? 2 : Math.min(2,
    distance(points[0], points[1]) / 2, distance(points.at(-1), points.at(-2)) / 2);
  const strokes = e.style === 'double' ? [-spacing, spacing].map(d => path(offsetPath(line, d))) : [path(line)];
  return { strokes, arrows };
}

function label(points, fraction, offset) {
  const lengths = points.slice(1).map((p, i) => distance(points[i], p));
  let remaining = lengths.reduce((sum, n) => sum + n, 0) * fraction;
  for (let i = 0; i < lengths.length; i++) {
    if (remaining <= lengths[i]) {
      const v = unit(points[i], points[i + 1]);
      return shift(shift(points[i], v, remaining), normal(v), v.x < 0 ? -offset : offset);
    }
    remaining -= lengths[i];
  }
  return points.at(-1);
}

export function edgeGeometry(a, b, e = {}, lane = 0) {
  const { points, midpoints } = route(port(a, e.fromCellId), port(b, e.toCellId), e, lane);
  // A bend exactly on two touching borders can collapse the whole path.
  if (points.length === 1) {
    if (e.bends?.length) return edgeGeometry(a, b, { ...e, bends: [] }, lane);
    const p = points[0];
    points.push({ x: p.x + 12, y: p.y - 12 }, p);
    midpoints.push({ x: p.x + 6, y: p.y - 6, index: 0 });
  }
  const { x, y } = label(points, 0.5, -10);
  const start = label(points, 0.16, 13), end = label(points, 0.84, 13);
  return { d: path(points), ...paint(points, e), points, midpoints,
    x, y, sx: start.x, sy: start.y, ex: end.x, ey: end.y };
}
