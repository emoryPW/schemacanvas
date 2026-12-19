import { bounds, limits, makeCell, makeEdge, makeNode, fitNode, duplicateNode } from './model.mjs';

export function withEndpoint(edge, side, target) {
  const result = { ...edge, [side]: target.id };
  if (target.cellId) result[`${side}CellId`] = target.cellId;
  else delete result[`${side}CellId`];
  return result;
}

export function withCells(row, cells) {
  const width = cells.reduce((sum, c) => sum + c.width, 0);
  return fitNode({ ...row, cells, x: row.x + (width - row.width) / 2 });
}

export function resizedCell(row, id, width) {
  const cells = row.cells.map(c => c.id === id ? {
    ...c, width: Math.max(limits.minCellWidth, Math.min(width, bounds.width - row.width + c.width)),
  } : c);
  return withCells(row, cells);
}

export function setupInspector({ $, board, state, select, sync, geometry, insert, replace, remove }) {
  const targets = new Map();
  // Labels can repeat. Number items in pickers only, never in the drawing.
  const itemName = (type, index, label) => `${type} ${index}${label ? `: ${label}` : ''}`;
  const cellName = (c, i) => itemName('Cell', i + 1, c.label);
  const none = () => new Option('None', '');
  function options() {
    const counts = new Map();
    const objects = [none()], ends = [none()];
    targets.clear();
    for (const o of state.byId.values()) {
      const kind = o.kind ? o.kind[0].toUpperCase() + o.kind.slice(1) : 'Connection';
      const index = (counts.get(kind) ?? 0) + 1;
      counts.set(kind, index);
      const name = itemName(kind, index, o.label);
      objects.push(new Option(name, o.id));
      if (o.cells) o.cells.forEach((c, i) => {
        targets.set(c.id, { id: o.id, cellId: c.id });
        ends.push(new Option(`${name} / ${cellName(c, i)}`, c.id));
      });
      else if (o.kind) {
        targets.set(o.id, { id: o.id });
        ends.push(new Option(name, o.id));
      }
    }
    $('objects').replaceChildren(...objects);
    $('from').replaceChildren(...ends);
    $('to').replaceChildren(...ends.map(o => o.cloneNode(true)));
  }
  function updateConnect() {
    $('connect').disabled = !$('from').value || !$('to').value || state.drawing.edges.length >= limits.edges;
  }
  function fields(o, keys) {
    for (const key of keys) {
      if ($(key).type === 'checkbox') $(key).checked = o[key];
      else $(key).value = o[key];
    }
  }
  function update() {
    const o = state.selected, s = state.selection;
    const edge = !!o?.bends, line = state.tool === 'line';
    const placing = !line && state.tool !== 'select';
    const full = state.drawing.nodes.length >= limits.nodes;
    $('objects').value = o?.id ?? '';
    $('place').hidden = !placing;
    $('place').disabled = $('duplicate').disabled = full;
    $('properties').hidden = $('object-actions').hidden = !o;
    $('positions').hidden = $('duplicate').hidden = !o?.kind;
    $('endpoint-labels').hidden = $('bend-controls').hidden = !edge;
    $('appearance').hidden = !o && !placing && !line;
    $('arrows').hidden = $('connect-form').hidden = !edge && !line;
    $('connect').hidden = !line;
    $('cell-controls').hidden = !o?.cells;
    const appearance = o ?? (line ? state.line : state.outline);
    for (const button of document.querySelectorAll('[data-style]')) {
      button.setAttribute('aria-pressed', String(button.dataset.style === appearance.style));
    }
    if (line || edge) {
      fields(appearance, ['startArrow', 'endArrow']);
      $('from').value = edge ? o.fromCellId ?? o.from : state.first?.cellId ?? state.first?.id ?? '';
      if (edge) $('to').value = o.toCellId ?? o.to;
      updateConnect();
    }
    if (!o) return;
    $('name-label').textContent = o.cells ? 'Table title' : 'Label';
    $('name').value = o.label;
    if (o.kind) {
      fields(o, ['x', 'y', 'width', 'height', 'underline']);
      $('width').disabled = !!o.cells;
    }
    if (o.cells) {
      const i = o.cells.findIndex(c => c.id === s.cellId), cell = o.cells[i];
      $('cells').replaceChildren(none(), ...o.cells.map((c, j) => new Option(cellName(c, j), c.id)));
      $('cells').value = cell?.id ?? '';
      $('cellLabel').value = cell?.label ?? '';
      $('cellWidth').value = cell?.width ?? '';
      $('cellUnderline').checked = !!cell?.underline;
      for (const id of ['cellLabel', 'cellWidth', 'cellUnderline']) $(id).disabled = !cell;
      $('cellLeft').disabled = i <= 0;
      $('cellRight').disabled = !cell || i === o.cells.length - 1;
      $('addCell').disabled = o.cells.length >= limits.cells || bounds.width - o.width < limits.minCellWidth;
      $('deleteCell').disabled = !cell || o.cells.length === 1;
    }
    if (edge) {
      fields(o, ['startLabel', 'endLabel']);
      const bend = o.bends[s.bendIndex];
      $('bends').replaceChildren(none(), ...o.bends.map((_, i) => new Option(`Bend ${i + 1}`, String(i))));
      $('bends').value = s.bendIndex ?? '';
      $('bendX').value = bend?.x ?? '';
      $('bendY').value = bend?.y ?? '';
      $('bendX').disabled = $('bendY').disabled = $('deleteBend').disabled = !bend;
      $('addBend').disabled = o.bends.length >= limits.bends;
    }
  }
  $('objects').onchange = () => select($('objects').value ? { id: $('objects').value } : null);
  $('place').onclick = () => {
    const view = board.parentElement.getBoundingClientRect(), rect = board.getBoundingClientRect();
    const offset = 12 * (state.drawing.nodes.length % 5);
    const x = (Math.max(0, view.left - rect.left) + Math.min(rect.width, view.right - rect.left)) / 2;
    const y = (Math.max(0, view.top - rect.top) + Math.min(rect.height, view.bottom - rect.top)) / 2;
    insert({ ...makeNode(state.tool, x + offset, y + offset), ...state.outline });
    board.parentElement.focus({ preventScroll: true });
  };
  $('duplicate').onclick = () => insert(duplicateNode(state.selected));
  $('delete').onclick = () => remove();
  $('deleteBend').onclick = $('deleteCell').onclick = () => remove(true);
  function format(changes) {
    if (state.selected) replace({ ...state.selected, ...changes });
    else {
      Object.assign(state.tool === 'line' ? state.line : state.outline, changes);
      sync();
    }
  }
  for (const button of document.querySelectorAll('[data-style]')) button.onclick = () => format({ style: button.dataset.style });
  for (const k of ['startArrow', 'endArrow', 'underline']) $(k).onchange = () => format({ [k]: $(k).checked });
  for (const k of ['name', 'startLabel', 'endLabel']) $(k).onchange = () => format({ [k === 'name' ? 'label' : k]: $(k).value });
  for (const side of ['from', 'to']) $(side).onchange = () => {
    const target = targets.get($(side).value);
    if (state.selected) {
      if (target) replace(withEndpoint(state.selected, side, target));
      else sync();
    } else {
      const to = $('to').value;
      if (side === 'from') state.first = target ?? null;
      sync();
      $('to').value = to;
      updateConnect();
    }
  };
  $('connect').onclick = () => insert(makeEdge(targets.get($('from').value), targets.get($('to').value), state.line));
  function numeric(id, onChange) {
    $(id).onchange = () => {
      const value = $(id).valueAsNumber;
      if (Number.isFinite(value)) onChange(state.selected, value);
      else sync();
    };
  }
  for (const k of ['x', 'y', 'width', 'height']) numeric(k, (o, value) => {
    const axis = k === 'height' && ['circle', 'square'].includes(o.kind) ? 'width' : k;
    replace(fitNode({ ...o, [axis]: value }));
  });
  $('cells').onchange = () => select({ id: state.selected.id, cellId: $('cells').value || undefined });
  function changeCell(changes) {
    const o = state.selected;
    replace({ ...o, cells: o.cells.map(c => c.id === state.selection.cellId ? { ...c, ...changes } : c) });
  }
  $('cellLabel').onchange = () => changeCell({ label: $('cellLabel').value });
  $('cellUnderline').onchange = () => changeCell({ underline: $('cellUnderline').checked });
  numeric('cellWidth', (o, width) => replace(resizedCell(o, state.selection.cellId, width)));
  function reorder(delta) {
    const o = state.selected, cells = o.cells.slice();
    const i = cells.findIndex(c => c.id === state.selection.cellId);
    cells.splice(i + delta, 0, ...cells.splice(i, 1));
    replace(fitNode({ ...o, cells }));
  }
  $('cellLeft').onclick = () => reorder(-1);
  $('cellRight').onclick = () => reorder(1);
  $('addCell').onclick = () => {
    const o = state.selected, cell = makeCell(Math.min(100, bounds.width - o.width));
    const i = state.selection.cellId ? o.cells.findIndex(c => c.id === state.selection.cellId) + 1 : o.cells.length;
    replace(withCells(o, o.cells.toSpliced(i, 0, cell)), { id: o.id, cellId: cell.id });
  };
  $('bends').onchange = () => select({ id: state.selected.id, bendIndex: $('bends').value === '' ? undefined : Number($('bends').value) });
  $('addBend').onclick = () => {
    const o = state.selected, { midpoints } = geometry(o);
    const { x, y, index } = midpoints.find(m => m.index === state.selection.bendIndex + 1) ?? midpoints[Math.floor(midpoints.length / 2)];
    const p = { x: Math.max(0, Math.min(bounds.width, x)), y: Math.max(0, Math.min(bounds.height, y)) };
    replace({ ...o, bends: o.bends.toSpliced(index, 0, p) }, { id: o.id, bendIndex: index });
  };
  for (const axis of ['x', 'y']) numeric(`bend${axis.toUpperCase()}`, (o, value) => {
    const bends = o.bends.slice(), i = state.selection.bendIndex;
    bends[i] = { ...bends[i], [axis]: Math.max(0, Math.min(value, axis === 'x' ? bounds.width : bounds.height)) };
    replace({ ...o, bends });
  });
  $('details').addEventListener('keydown', e => {
    if (!e.target.matches('input:not([type=checkbox])') || e.isComposing) return;
    if (e.key === 'Escape') { e.preventDefault(); update(); e.target.blur(); }
    if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); }
  });
  return { options, sync: update };
}
