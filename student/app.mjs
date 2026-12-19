import { empty, limits, parseDrawing, serializeDrawing, withoutObject } from './model.mjs';
import { createRenderer } from './render.mjs';
import { edgeGeometry, lanesFor } from './geometry.mjs';
import { setupInspector } from './inspector.mjs';
import { setupGestures } from './gestures.mjs';

const $ = id => document.getElementById(id);
const board = $('board');
const renderer = createRenderer(board);
const key = 'schemacanvas:student:drawing:v2';
const past = [], future = [];
const tell = message => { $('status').textContent = message; };
const state = {
  drawing: empty(), selection: null, tool: 'select', first: null,
  line: { style: 'single', startArrow: false, endArrow: false }, outline: { style: 'single' },
  get selected() { return this.byId.get(this.selection?.id); },
};
try {
  const text = localStorage.getItem(key) ?? localStorage.getItem('schemacanvas:student:drawing:v1');
  if (text !== null) state.drawing = parseDrawing(text);
  $('storage').textContent = 'Autosaved in this browser';
} catch {
  $('storage').textContent = 'Local drawing could not be restored. Save a copy to keep your work.';
}

function store(text) {
  try {
    localStorage.setItem(key, text);
    $('storage').textContent = 'Autosaved in this browser';
  } catch { $('storage').textContent = 'Autosave unavailable. Save a drawing file.'; }
}

function geometry(edge) {
  return edgeGeometry(state.byId.get(edge.from), state.byId.get(edge.to), edge, state.lanes.get(edge.id));
}
function sync() {
  board.dataset.tool = state.tool;
  for (const button of $('tools').querySelectorAll('[data-tool]')) {
    const active = button.dataset.tool === state.tool;
    button.setAttribute('aria-pressed', String(active));
    if (active) $('mode').textContent = button.textContent;
  }
  $('undo').disabled = !past.length;
  $('redo').disabled = !future.length;
  inspector.sync();
  gestures.overlay();
}
function render() {
  const { nodes, edges } = state.drawing;
  state.byId = new Map([...nodes, ...edges].map(o => [o.id, o]));
  state.lanes = lanesFor(edges);
  renderer.render(state.drawing);
  inspector.options();
  sync();
}
function select(selection = null, tool = 'select') {
  if (tool === 'line') $('to').value = '';
  Object.assign(state, { selection, tool, first: null });
  tell('');
  sync();
}
function snapshot() {
  return { drawing: state.drawing, selection: state.selection };
}
function commit(drawing, selection = null) {
  let text;
  try { text = serializeDrawing(drawing); }
  catch (error) {
    tell(error.message);
    render();
    return;
  }
  past.push(snapshot());
  if (past.length > 60) past.shift();
  future.length = 0;
  Object.assign(state, { drawing, selection, tool: 'select', first: null });
  tell('');
  store(text);
  render();
}
function history(src, dst) {
  if (!src.length || gestures.busy()) return;
  dst.push(snapshot());
  Object.assign(state, src.pop(), { tool: 'select', first: null });
  tell('');
  store(serializeDrawing(state.drawing));
  render();
}
function insert(o) {
  const bucket = o.kind ? 'nodes' : 'edges';
  const list = state.drawing[bucket];
  if (list.length >= limits[bucket]) {
    tell(o.kind ? 'Shape limit reached.' : 'Connection limit reached.');
    sync();
    return;
  }
  commit({ ...state.drawing, [bucket]: [...list, o] }, { id: o.id });
}
function replace(o, selection = state.selection) {
  const old = state.byId.get(o.id);
  if (!old || JSON.stringify(old) === JSON.stringify(o)) { sync(); return; }
  const bucket = o.kind ? 'nodes' : 'edges';
  commit({ ...state.drawing, [bucket]: state.drawing[bucket].map(item => item === old ? o : item) }, selection);
}
function remove(part = false) {
  const o = state.selected;
  if (!o || gestures.busy()) return;
  const { cellId, bendIndex } = state.selection;
  if (part && bendIndex !== undefined) {
    replace({ ...o, bends: o.bends.toSpliced(bendIndex, 1) }, { id: o.id });
  } else if (part && cellId) {
    const next = withoutObject(state.drawing, o.id, cellId);
    if (next !== state.drawing) commit(next, { id: o.id });
  } else commit(withoutObject(state.drawing, o.id));
}

const editor = { $, board, state, renderer, tell, sync, select, geometry, insert, replace, remove };
const inspector = setupInspector(editor);
const gestures = setupGestures(editor);
window.addEventListener('pagehide', () => {
  // Commit through the normal blur/change handlers, once per edit.
  const field = document.activeElement;
  if (field?.matches('#details input')) field.blur();
});
$('undo').onclick = () => history(past, future);
$('redo').onclick = () => history(future, past);
document.addEventListener('keydown', e => {
  if (e.isComposing || e.defaultPrevented || e.target.closest('input,select,textarea,[contenteditable]')) return;
  const k = e.key.toLowerCase();
  if (k === 'escape') {
    if (!gestures.cancel()) select();
    return;
  }
  if (gestures.busy()) return;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && (k === 'z' || k === 'y')) {
    e.preventDefault();
    if (k === 'y' || e.shiftKey) history(future, past);
    else history(past, future);
  }
  if (e.metaKey || e.ctrlKey || e.altKey || !state.selected) return;
  if (k === 'delete' || k === 'backspace') {
    e.preventDefault();
    if (!e.repeat) remove(true);
  }
  if (k === 'enter' && !e.target.closest('button,summary')) { e.preventDefault(); gestures.edit(); }
});
$('new').onclick = () => {
  if (state.drawing.nodes.length && !window.confirm('Start a blank drawing?')) return;
  gestures.cancel();
  commit(empty());
};
$('open').onclick = () => $('file').click();
$('file').onchange = async () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file) return;
  try {
    if (file.size > limits.bytes) throw Error('File is too large.');
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const next = parseDrawing(decoder.decode(await file.arrayBuffer()));
    gestures.cancel();
    commit(next);
    tell('Drawing opened.');
  } catch { tell('Could not open this Student drawing. The current drawing was kept.'); }
};
function download(data, type, name) {
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([data], { type }));
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
$('save').onclick = () => download(serializeDrawing(state.drawing), 'application/json', 'student-drawing.json');
$('export').onclick = () => download(renderer.exportSvg(state.drawing), 'image/svg+xml', 'student-drawing.svg');
render();
