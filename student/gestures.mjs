import { bounds, limits, fitNode, kinds, makeEdge, makeNode } from './model.mjs';
import { cellRect, edgeGeometry, lanesFor } from './geometry.mjs';
import { svg, nodeRect, nodeElement, edgeElement } from './render.mjs';
import { resizedCell, withEndpoint } from './inspector.mjs';

const blue = '#165aa4';
const clamp = (x, min, max) => Math.min(max, Math.max(min, x));
const distance = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
const same = (a, b) => a?.id === b?.id && a?.cellId === b?.cellId;
function handle(type, p, extra = {}, active = false) {
  const r = type === 'midpoint' ? 4 : 6;
  const paint = { 'data-handle': type, stroke: blue, 'stroke-width': 2, fill: active ? blue : 'white', ...extra };
  if (type === 'resize' || type === 'bend') {
    return svg('rect', { x: p.x - r, y: p.y - r, width: 2 * r, height: 2 * r, ...paint });
  }
  return svg('circle', { cx: p.x, cy: p.y, r, ...paint });
}
function frame(rect, highlight = false) {
  return svg('rect', { ...rect, fill: highlight ? blue : 'none', 'fill-opacity': .1, stroke: blue,
    'stroke-width': highlight ? 2 : 1, 'stroke-dasharray': highlight ? 'none' : '4 4' });
}
function sized(node, start, end) {
  let width = Math.abs(end.x - start.x), height = Math.abs(end.y - start.y);
  if (node.kind === 'circle' || node.kind === 'square') width = height = Math.max(width, height);
  const cells = node.cells?.map((c, i) => ({ ...c,
    width: Math.floor(width / node.cells.length) + Number(i < width % node.cells.length) }));
  const shape = fitNode({ ...node, width, height, ...(cells && { cells }) });
  return fitNode({ ...shape, x: start.x + (end.x < start.x ? -1 : 1) * shape.width / 2,
    y: start.y + (end.y < start.y ? -1 : 1) * shape.height / 2 });
}

export function setupGestures({ $, board, renderer, state, select, sync, geometry, insert, replace }) {
  const layer = $('overlay'), viewport = board.parentElement;
  let drag, lastTap, animation, suppressed, input;
  function boardPoint(e) {
    return new DOMPoint(e.clientX, e.clientY).matrixTransform(board.getScreenCTM().inverse());
  }
  function point(e) {
    const p = boardPoint(e);
    return { x: clamp(Math.round(p.x), 0, bounds.width), y: clamp(Math.round(p.y), 0, bounds.height) };
  }
  function hit(e) {
    // Captured events target the board even when released outside the paper.
    const hits = document.elementsFromPoint(e.clientX, e.clientY).filter(el => board.contains(el) && !layer.contains(el));
    const visible = hits.find(el => !el.matches('.edge-hit') && el.closest('[data-id]'));
    if (visible) return visible;
    const paths = hits.filter(el => el.matches('.edge-hit'));
    if (paths.length < 2) return paths[0] ?? hits[0];
    const p = boardPoint(e);
    let closest, best = Infinity;
    for (const path of paths) {
      const { points } = geometry(state.byId.get(target(path).id));
      for (let i = 1; i < points.length; i++) {
        const a = points[i - 1], b = points[i];
        const dx = b.x - a.x, dy = b.y - a.y;
        const t = clamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy), 0, 1);
        const gap = Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
        if (gap < best) { closest = path; best = gap; }
      }
    }
    return closest;
  }
  function target(el) {
    const id = el?.closest('[data-id]')?.dataset.id;
    const cellId = el?.closest('[data-cell-id]')?.dataset.cellId;
    return id ? (cellId ? { id, cellId } : { id }) : null;
  }
  function endpoint(el) {
    const t = target(el), n = state.byId.get(t?.id);
    return n?.kind && (!n.cells || t.cellId) ? t : null;
  }
  function highlight(t) {
    const n = state.byId.get(t?.id);
    if (n) layer.append(frame(t.cellId ? cellRect(n, t.cellId) : nodeRect(n), true));
  }
  function overlay(o = state.selected) {
    layer.replaceChildren();
    if (state.first) highlight(state.first);
    if (!o) return;
    if (o.kind) {
      const rect = nodeRect(o), { x, y, width, height } = rect;
      layer.append(frame({ x: x - 4, y: y - 4, width: width + 8, height: height + 8 }));
      if (o.cells) {
        if (state.selection.cellId) layer.append(frame(cellRect(o, state.selection.cellId), true));
        const grip = svg('rect', { 'data-handle': 'row', x: x + 2, y: y >= 23 ? y - 21 : y + height + 7,
          width: 24, height: 12, rx: 4, fill: blue });
        layer.append(grip);
        for (const c of o.cells) {
          const r = cellRect(o, c.id);
          layer.append(svg('rect', { 'data-handle': 'divider', 'data-cell-id': c.id, x: r.x + r.width - 5,
            y: o.y - 9, width: 10, height: 18, rx: 3, fill: 'white', stroke: blue, 'stroke-width': 2 }));
        }
      }
      layer.append(handle('resize', { x: x + width, y: y + height }));
    } else {
      const { points, midpoints } = geometry(o);
      if (o.bends.length < limits.bends) {
        for (const p of midpoints) layer.append(handle('midpoint', p, { 'data-index': p.index }));
      }
      o.bends.forEach((p, i) => layer.append(handle('bend', p, { 'data-index': i }, state.selection.bendIndex === i)));
      layer.append(handle('start', points[0]), handle('end', points.at(-1)));
    }
  }
  function edit() {
    const o = state.selected;
    if (!o || input) return;
    const cell = o.cells?.find(c => c.id === state.selection.cellId);
    const rect = cell && cellRect(o, cell.id);
    const center = !o.kind ? geometry(o) : rect ? { x: rect.x + rect.width / 2, y: o.y }
      : o.cells ? { x: o.x, y: o.y - o.height / 2 - 14 } : o;
    const field = document.createElement('input');
    input = field;
    field.id = 'inline-label';
    field.setAttribute('aria-label', cell ? 'Cell label' : o.cells ? 'Table title' : 'Label');
    field.maxLength = limits.label;
    field.value = (cell ?? o).label;
    const initial = field.value; // Single-line inputs strip imported line breaks.
    const paper = board.getBoundingClientRect(), view = viewport.getBoundingClientRect();
    const width = Math.min(240, viewport.clientWidth - 8);
    const left = clamp(paper.left + center.x - width / 2, view.left + 4, view.left + viewport.clientWidth - width - 4);
    const top = clamp(paper.top + center.y - 20, view.top + 4, view.top + viewport.clientHeight - 48);
    Object.assign(field.style, { position: 'absolute', width: `${width}px`, textAlign: 'center',
      left: `${left - view.left + viewport.scrollLeft}px`, top: `${top - view.top + viewport.scrollTop}px` });
    let cancelled = false;
    field.onkeydown = e => {
      if (e.isComposing || !['Escape', 'Enter'].includes(e.key)) return;
      e.preventDefault();
      cancelled = e.key === 'Escape';
      viewport.focus({ preventScroll: true });
    };
    function finishEdit() {
      window.removeEventListener('pagehide', finishEdit);
      field.onblur = null;
      input = null;
      field.remove();
      if (cancelled || field.value === initial) return;
      const label = field.value;
      replace(cell ? { ...o, cells: o.cells.map(c => c === cell ? { ...c, label } : c) } : { ...o, label });
    }
    field.onblur = finishEdit;
    window.addEventListener('pagehide', finishEdit);
    viewport.append(field);
    field.focus({ preventScroll: true });
    field.select();
  }

  function capture(e, type, data = {}) {
    const owner = e.currentTarget === board ? board : e.target.closest('button');
    owner.setPointerCapture(e.pointerId);
    drag = { owner, type, start: e, p: point(e), moved: false, ...data };
  }
  $('tools').addEventListener('pointerdown', e => {
    const kind = e.target.closest('button')?.dataset.tool;
    suppressed = null;
    if (!drag && e.button === 0 && e.isPrimary && kinds.includes(kind)) capture(e, 'toolbar', { kind });
  });
  $('tools').addEventListener('click', e => {
    const kind = e.target.closest('button')?.dataset.tool;
    if (kind && !(e.detail && suppressed === kind)) select(null, kind);
    suppressed = null;
  });
  board.addEventListener('pointerdown', e => {
    if (drag || e.button !== 0 || !e.isPrimary) return;
    const h = e.target.closest('[data-handle]')?.dataset;
    viewport.focus({ preventScroll: true });
    e.preventDefault();
    const t = target(hit(e)), o = state.byId.get(t?.id);
    if (state.tool === 'line') {
      const from = state.first ?? endpoint(hit(e));
      if (from) capture(e, 'line', { from, pending: !!state.first });
      else select(null, 'line');
    } else if (state.tool !== 'select') {
      capture(e, 'draw', { kind: state.tool });
    } else if (h) {
      const item = state.selected, index = Number(h.index);
      if (h.handle === 'bend') select({ id: item.id, bendIndex: index });
      if (h.handle === 'divider') select({ id: item.id, cellId: h.cellId });
      if (h.handle === 'row') select({ id: item.id });
      const tapTarget = h.handle === 'midpoint' || h.handle === 'row' ? { id: item.id } : null;
      capture(e, h.handle, { o: item, index, cellId: h.cellId, t: tapTarget });
    } else {
      if (t) select(t);
      capture(e, o?.kind ? 'move' : 'tap', { o, t });
    }
  });

  function nodeChange(d, p) {
    const { o, type } = d;
    const dx = p.x - d.p.x, dy = p.y - d.p.y;
    if (type === 'toolbar' || type === 'draw') {
      const style = state.outline.style;
      const node = { ...makeNode(d.kind, p.x, p.y), style };
      return type === 'draw' && d.moved ? sized(node, d.p, p) : node;
    }
    if (type === 'divider') {
      const cell = o.cells.find(c => c.id === d.cellId);
      return resizedCell(o, cell.id, cell.width + dx);
    }
    if (type === 'resize') {
      if (!o.cells) {
        const equal = o.kind === 'square' || o.kind === 'circle';
        const delta = equal && Math.abs(dy) > Math.abs(dx) ? dy : dx;
        const changed = fitNode({ ...o, width: o.width + delta, height: o.height + dy });
        return fitNode({ ...changed, x: o.x + (changed.width - o.width) / 2,
          y: o.y + (changed.height - o.height) / 2 });
      }
      const last = o.cells.at(-1), row = resizedCell(o, last.id, last.width + dx);
      const height = clamp(o.height + dy, limits.minSize, bounds.height);
      return fitNode({ ...row, height, y: o.y + (height - o.height) / 2 });
    }
    return fitNode({ ...o, x: o.x + dx, y: o.y + dy });
  }
  function bendChange(d, p) {
    const bends = d.o.bends.toSpliced(d.index, d.type === 'bend' ? 1 : 0, p);
    return { ...d.o, bends };
  }
  function previewLine(d, e, p) {
    const end = endpoint(hit(e)), side = d.type === 'start' ? 'from' : 'to';
    const cursor = { id: '', x: p.x, y: p.y, width: 0, height: 0, kind: 'rectangle' };
    const t = end ?? cursor;
    const edge = d.o ? withEndpoint(d.o, side, t) : makeEdge(d.from, t, state.line);
    const edges = d.o ? state.drawing.edges.map(o => o === d.o ? edge : o) : [...state.drawing.edges, edge];
    const a = state.byId.get(edge.from) ?? cursor, b = state.byId.get(edge.to) ?? cursor;
    const path = edgeGeometry(a, b, edge, lanesFor(edges).get(edge.id));
    layer.replaceChildren(edgeElement(edge, path, false));
    highlight(d.from);
    highlight(end);
  }
  function preview(d, e) {
    const p = point(e);
    if (['line', 'start', 'end'].includes(d.type)) {
      if (d.o) hideLine(d.o);
      previewLine(d, e, p);
    } else if (['bend', 'midpoint'].includes(d.type)) {
      hideLine(d.o);
      const edge = bendChange(d, p);
      overlay(edge);
      layer.prepend(edgeElement(edge, geometry(edge), false));
    } else if (d.type === 'draw' || d.type === 'toolbar') {
      layer.replaceChildren();
      if (hit(e)) layer.append(nodeElement(nodeChange(d, p), false));
    } else if (d.o?.kind) {
      const node = nodeChange(d, p);
      renderer.previewNode(node);
      overlay(node);
    }
  }
  function hideLine(o) {
    const group = $('edges').querySelector(`[data-id="${CSS.escape(o.id)}"]`);
    group?.setAttribute('visibility', 'hidden');
  }
  function moved(d, e) {
    d.moved ||= distance(d.start, e) >= (e.pointerType === 'touch' ? 7 : 4);
    return d.moved;
  }
  function move(e) {
    if (drag && (drag.start.pointerId !== e.pointerId || !moved(drag, e))) return;
    if (!drag && !(state.tool === 'line' && e.pointerType !== 'touch')) return;
    cancelAnimationFrame(animation);
    animation = requestAnimationFrame(() => {
      if (drag) preview(drag, e);
      else if (state.tool === 'line') {
        if (state.first) previewLine({ from: state.first }, e, point(e));
        else { overlay(); highlight(endpoint(hit(e))); }
      }
    });
  }
  function release() {
    cancelAnimationFrame(animation);
    const d = drag;
    drag = null;
    if (!d) return;
    if (d.owner.hasPointerCapture(d.start.pointerId)) d.owner.releasePointerCapture(d.start.pointerId);
    if (d.type === 'toolbar' && d.moved) suppressed = d.kind;
    if (d.moved && d.o) renderer.render(state.drawing);
    overlay();
    return d;
  }
  function cancel() {
    if (!drag) return false;
    if (drag.type === 'toolbar') suppressed = drag.kind;
    release();
    if (state.tool !== 'select') select();
    return true;
  }
  function tap(d, e) {
    if (!d.t) { select(); lastTap = null; return; }
    if (lastTap && same(lastTap.t, d.t) && e.timeStamp - lastTap.event.timeStamp < 420 && distance(lastTap.event, e) < 8) {
      edit();
      lastTap = null;
    } else lastTap = { event: e, t: d.t };
  }
  function finish(e) {
    if (!drag || drag.start.pointerId !== e.pointerId) return;
    moved(drag, e);
    const d = release(), p = point(e), el = hit(e);
    if (d.moved || !d.t) lastTap = null;
    if (d.type === 'toolbar' || d.type === 'draw') {
      if (el && (d.type !== 'toolbar' || d.moved)) {
        insert(nodeChange(d, p));
        viewport.focus({ preventScroll: true });
      }
    } else if (d.type === 'line') {
      const to = endpoint(el);
      if (to && (d.pending || d.moved)) insert(makeEdge(d.from, to, state.line));
      else {
        state.first = to && !d.moved ? d.from : null;
        sync();
      }
    } else if (!d.moved) {
      if (d.type === 'tap' || d.t) tap(d, e);
    } else if (d.type === 'start' || d.type === 'end') {
      const to = endpoint(el);
      if (to) replace(withEndpoint(d.o, d.type === 'start' ? 'from' : 'to', to));
    } else if (d.type === 'bend' || d.type === 'midpoint') {
      replace(bendChange(d, p), { id: d.o.id, bendIndex: d.index });
    } else if (d.o?.kind) replace(nodeChange(d, p));
  }
  for (const root of [board, $('tools')]) {
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', finish);
    for (const event of ['pointercancel', 'lostpointercapture']) root.addEventListener(event, e => {
      if (drag?.start.pointerId === e.pointerId) cancel();
    });
  }
  board.addEventListener('pointerleave', () => {
    if (!drag) { cancelAnimationFrame(animation); overlay(); }
  });
  viewport.addEventListener('scroll', () => { if (drag) cancel(); });
  window.addEventListener('blur', cancel);
  return { overlay, edit, cancel, busy: () => !!drag };
}
