import { bounds } from './model.mjs';
import { size, cellRect, edgeGeometry, lanesFor } from './geometry.mjs';

const ink = '#172334';
const paper = '#ffffff';
const font = 'system-ui, sans-serif';

export function attrs(element, values) {
  for (const [key, value] of Object.entries(values)) element.setAttribute(key, String(value));
  return element;
}

export function svg(tag, values = {}) {
  return attrs(document.createElementNS('http://www.w3.org/2000/svg', tag), values);
}

export function nodeRect(node) {
  const { w, h } = size(node);
  return { x: node.x - w, y: node.y - h, width: 2 * w, height: 2 * h };
}

let context;
const segments = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Keep each character (including combining marks) intact across line breaks.
function wrap(value, width) {
  const lines = [];
  for (const paragraph of value.split('\n')) {
    let line = '';
    for (const { segment } of segments.segment(paragraph)) {
      if (line && context.measureText(line + segment).width > width) {
        const space = line.lastIndexOf(' ');
        const split = space > 0 ? space + 1 : line.length;
        lines.push(line.slice(0, split));
        line = line.slice(split);
      }
      line += segment;
    }
    lines.push(line);
  }
  return lines;
}

function label(group, value, x, y, width, height, underline = false, place) {
  if (!value) return;
  context ??= document.createElement('canvas').getContext('2d');
  width = Math.max(1, width);
  height = Math.max(1, height);
  let lines, px;
  for (px = 14; px >= 10; px--) {
    context.font = `${px}px ${font}`;
    // At minimum size, distribute overflow across the available lines before compressing.
    const capacity = Math.max(1, Math.floor(height / (px * 1.2)));
    let span = width;
    lines = wrap(value, span);
    if (px === 10) {
      while (lines.length > capacity && span < context.measureText(value).width) {
        span *= 1.3;
        lines = wrap(value, span);
      }
      break;
    }
    if (lines.length <= capacity && px <= height) break;
  }
  const step = Math.min(px * 1.2, height / lines.length);
  if (place) {
    const measured = Math.max(...lines.map(line => context.measureText(line).width));
    ({ x, y } = place(x, y, Math.min(width, measured) + 8, step * lines.length + 6));
  }
  const text = svg('text', {
    x, y, fill: ink, 'font-family': font, 'font-size': Math.min(px, step),
    'text-anchor': 'middle', 'dominant-baseline': 'central',
  });
  text.setAttributeNS('http://www.w3.org/XML/1998/namespace', 'xml:space', 'preserve');
  if (underline) attrs(text, { 'text-decoration': 'underline' });
  if (place) attrs(text, { stroke: paper, 'stroke-width': 4, 'paint-order': 'stroke', 'stroke-linejoin': 'round' });
  lines.forEach((line, i) => {
    const span = svg('tspan', { x, y: y + (i - (lines.length - 1) / 2) * step });
    if (context.measureText(line).width > width) attrs(span, { textLength: width, lengthAdjust: 'spacingAndGlyphs' });
    span.textContent = line;
    text.append(span);
  });
  group.append(text);
}

const points = list => list.map(p => `${p.x},${p.y}`).join(' ');

function border(style, fill = 'none') {
  const paint = { fill, stroke: ink, 'stroke-width': 1.6, 'stroke-linejoin': 'round' };
  if (style === 'dashed') paint['stroke-dasharray'] = '6 4';
  return paint;
}

function outline(kind, w, h, paint) {
  switch (kind) {
    case 'circle':
    case 'ellipse': return svg('ellipse', { rx: w, ry: h, ...paint });
    case 'diamond': return svg('polygon', { points: `0,${-h} ${w},0 0,${h} ${-w},0`, ...paint });
    case 'triangle': return svg('polygon', { points: `0,${-h} ${w},${h} ${-w},${h}`, ...paint });
    default: return svg('rect', { x: -w, y: -h, width: 2 * w, height: 2 * h, ...paint });
  }
}

function extent(points, pad = 3) {
  const xs = points.map(p => p.x), ys = points.map(p => p.y);
  const x = Math.min(...xs) - pad, y = Math.min(...ys) - pad;
  return { x, y, width: Math.max(...xs) + pad - x, height: Math.max(...ys) + pad - y };
}

// Try the nearest clear spot along either axis, keeping the halo on the page.
function caption(obstacles, titleBoxes) {
  const title = Boolean(titleBoxes);
  return (x, y, width, height) => {
    const w = width / 2, h = height / 2;
    if (title) x += w;
    x = Math.max(w, Math.min(bounds.width - w, x));
    y = Math.max(h, Math.min(bounds.height - h, y));
    const clear = (cx, cy) => cx >= w && cy >= h && cx <= bounds.width - w && cy <= bounds.height - h
      && obstacles.every(r => cx + w <= r.x || cx - w >= r.x + r.width
        || cy + h <= r.y || cy - h >= r.y + r.height);
    if (!clear(x, y)) {
      const spots = obstacles.flatMap(r => [
        { x: r.x - w, y }, { x: r.x + r.width + w, y },
        { x, y: r.y - h }, { x, y: r.y + r.height + h },
      ]);
      const cost = p => Math.abs(p.x - x) + Math.abs(p.y - y) * (title ? 10 : 1)
        + (title && p.x < x ? bounds.width : 0);
      const best = spots.sort((a, b) => cost(a) - cost(b)).find(p => clear(p.x, p.y));
      if (best) ({ x, y } = best);
    }
    (titleBoxes ?? obstacles).push({ x: x - w, y: y - h, width, height });
    return { x, y };
  };
}

function drawTable(group, node, interactive, { ports = [], boxes = [] } = {}) {
  const row = nodeRect(node);
  const inset = node.style === 'double' ? 4 : 0;
  group.append(svg('rect', { ...row, ...border(node.style, paper) }));
  if (inset) group.append(svg('rect', {
    x: row.x + inset, y: row.y + inset, width: row.width - 2 * inset, height: row.height - 2 * inset,
    ...border('single'),
  }));
  const above = row.y >= 26;
  const titleY = above ? row.y - 14 : row.y + row.height + 14;
  ports.push(row, { x: row.x, y: row.y >= 23 ? row.y - 24 : row.y + row.height, width: 30, height: 24 });
  label(group, node.label, row.x + 30, titleY, Math.max(row.width, 120), 18,
    node.underline, caption(ports, boxes));
  for (const cell of node.cells) {
    const { x, y, width, height } = cellRect(node, cell.id);
    const part = svg('g', interactive ? { 'data-cell-id': cell.id } : {});
    if (x !== row.x) part.append(svg('path', { d: `M ${x} ${y + inset} V ${y + height - inset}`, ...border(node.style) }));
    if (interactive) part.append(svg('rect', { x, y, width, height, fill: 'transparent' }));
    label(part, cell.label, x + width / 2, node.y, width - 12, height - 8 - 2 * inset, cell.underline);
    group.append(part);
  }
}

export function nodeElement(node, interactive = true, layout) {
  const group = svg('g', interactive ? { 'data-id': node.id } : {});
  if (node.kind === 'table') {
    drawTable(group, node, interactive, layout);
    return group;
  }
  attrs(group, { transform: `translate(${node.x} ${node.y})` });
  let { w, h } = size(node);
  group.append(outline(node.kind, w, h, border(node.style, paper)));
  if (node.style === 'double') {
    const inset = Math.min(5, w / 3, h / 3);
    w -= inset;
    h -= inset;
    group.append(outline(node.kind, w, h, border('single')));
  }
  // Inscribe the text box, shifting it down into the wider part of a triangle.
  const triangle = node.kind === 'triangle';
  const scale = triangle || node.kind === 'diamond' ? 0.5
    : node.kind === 'ellipse' || node.kind === 'circle' ? Math.SQRT1_2 : 1;
  label(group, node.label, 0, triangle ? h / 2 : 0, 2 * w * scale - 8, 2 * h * scale - 6, node.underline);
  return group;
}

// Standalone bend and endpoint previews use the last live scene's obstacles.
let liveBoxes = new Map();

export function edgeElement(edge, geometry, interactive = true, boxes = liveBoxes) {
  const group = svg('g', interactive ? { 'data-id': edge.id } : {});
  const { d, strokes, arrows, x, y, sx, sy, ex, ey } = geometry;
  if (interactive) group.append(svg('path', {
    class: 'edge-hit', d, fill: 'none', stroke: 'transparent', 'stroke-width': 20, 'pointer-events': 'stroke',
  }));
  for (const path of strokes) group.append(svg('path', { d: path, ...border(edge.style) }));
  for (const end of ['start', 'end']) {
    if (!arrows[end]) continue;
    const arrow = svg('polygon', { points: points(arrows[end]), fill: ink });
    if (interactive) attrs(arrow, { 'data-arrow': end });
    group.append(arrow);
  }
  const place = caption([
    ...boxes.get(edge.from) ?? [], ...boxes.get(edge.to) ?? [],
    ...Object.values(arrows).map(arrow => extent(arrow)),
  ]);
  label(group, edge.label, x, y, 240, 52, false, place);
  label(group, edge.startLabel, sx, sy, 120, 34, false, place);
  label(group, edge.endLabel, ex, ey, 120, 34, false, place);
  return group;
}

function scene(drawing, interactive) {
  const nodes = new Map(drawing.nodes.map(node => [node.id, node]));
  const lanes = lanesFor(drawing.edges);
  const adjacent = new Map(drawing.nodes.map(node => [node.id, new Set()]));
  const paths = new Map(), boxes = new Map(), shapes = new Map(), lines = new Map();
  if (interactive) liveBoxes = boxes;
  function route(edge) {
    paths.set(edge.id, edgeGeometry(nodes.get(edge.from), nodes.get(edge.to), edge, lanes.get(edge.id)));
  }
  function shape(node) {
    const ports = [];
    if (node.kind === 'table' && node.label) {
      for (const edge of adjacent.get(node.id)) {
        const { points, arrows } = paths.get(edge.id);
        const other = nodes.get(edge.from === node.id ? edge.to : edge.from);
        if (other !== node) ports.push(nodeRect(other));
        // The crossbar can pass through the title even when the terminal leg misses it.
        for (let i = 1; i < points.length; i++) {
          if ((edge.from === node.id && i <= 2) || (edge.to === node.id && i >= points.length - 2)) {
            ports.push(extent([points[i - 1], points[i]], 4));
          }
        }
        for (const arrow of Object.values(arrows)) ports.push(extent(arrow));
      }
    }
    const obstacles = [nodeRect(node)];
    const element = nodeElement(node, interactive, { ports, boxes: obstacles });
    boxes.set(node.id, obstacles);
    shapes.get(node.id)?.replaceWith(element);
    shapes.set(node.id, element);
  }
  function line(edge) {
    const element = edgeElement(edge, paths.get(edge.id), interactive, boxes);
    lines.get(edge.id)?.replaceWith(element);
    lines.set(edge.id, element);
  }
  for (const edge of drawing.edges) {
    adjacent.get(edge.from).add(edge);
    adjacent.get(edge.to).add(edge);
    route(edge);
  }
  drawing.nodes.forEach(shape);
  drawing.edges.forEach(line);
  function previewNode(node) {
    if (!nodes.has(node.id)) return;
    nodes.set(node.id, node);
    const changed = new Set([node]);
    for (const edge of adjacent.get(node.id)) {
      route(edge);
      const other = nodes.get(edge.from === node.id ? edge.to : edge.from);
      if (other.kind === 'table' && other.label) changed.add(other);
    }
    const affected = new Set();
    for (const item of changed) {
      shape(item);
      adjacent.get(item.id).forEach(edge => affected.add(edge));
    }
    affected.forEach(line);
  }
  return { shapes, lines, previewNode };
}

function exportSvg(drawing) {
  const { shapes, lines } = scene(drawing, false);
  const root = svg('svg', { ...bounds, visibility: 'hidden' });
  root.append(...lines.values(), ...shapes.values());
  // Measure the clean artwork in the live document so SVG text and path extrema
  // use the browser's actual layout. Padding covers strokes and label halos.
  document.body.append(root);
  try {
    const box = root.childElementCount ? root.getBBox() : { x: 0, y: 0, ...bounds };
    const x = Math.floor(box.x) - 20, y = Math.floor(box.y) - 20;
    const width = Math.ceil(box.x + box.width) - x + 20;
    const height = Math.ceil(box.y + box.height) - y + 20;
    attrs(root, { width, height, viewBox: `${x} ${y} ${width} ${height}` });
    root.removeAttribute('visibility');
    root.prepend(svg('rect', { x, y, width, height, fill: paper }));
    return new XMLSerializer().serializeToString(root);
  } finally {
    root.remove();
  }
}

export function createRenderer(board) {
  const nodes = board.querySelector('#nodes');
  const edges = board.querySelector('#edges');
  let current;
  return {
    render(drawing) {
      current = scene(drawing, true);
      edges.replaceChildren(...current.lines.values());
      nodes.replaceChildren(...current.shapes.values());
    },
    previewNode(node) { current?.previewNode(node); },
    exportSvg,
  };
}
