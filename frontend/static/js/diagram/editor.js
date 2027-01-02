// Interactive flowchart / mind-map editor.
// Handles pan/zoom, node dragging, adding/reconnecting edges, styling, save & exports.
import { api, triggerDownload } from '../api.js';
import { icon } from '../icons.js';
import {
  esc, qs, qsa, toast, toastError, confirmDialog, openMenu, setLoading, slugify, debounce,
} from '../ui.js';
import { setGuard, clearGuard } from '../router.js';
import {
  layoutGraph, computeBounds, ensurePositions, defaultLayoutFor, FLOW_TYPES, MIND_TYPES,
  NODE_COLORS, EDGE_COLORS,
} from './layout.js';
import { buildScene, exportSvg, defaultNodeColor, defaultEdgeColor } from './render.js';

const VIEW_W = 1200;
const VIEW_H = 800;
const MAX_NODES = 150;
const MAX_EDGES = 300;
const MIN_ZOOM = 0.2;
const MAX_ZOOM = 3;

let jsPdfPromise = null;
function loadJsPdf() {
  if (window.jspdf && window.jspdf.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
  if (jsPdfPromise) return jsPdfPromise;
  jsPdfPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = '/static/js/vendor/jspdf.umd.min.js';
    s.async = true;
    s.onload = () => {
      const J = window.jspdf && window.jspdf.jsPDF;
      if (J) resolve(J);
      else reject(new Error('The PDF export library loaded but was not available.'));
    };
    s.onerror = () => {
      jsPdfPromise = null;
      reject(new Error('Could not load the PDF export library. Check your connection and try again.'));
    };
    document.head.appendChild(s);
  });
  return jsPdfPromise;
}

function rasteriseSvg(svgString, width, height) {
  return new Promise((resolve, reject) => {
    const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.decoding = 'async';
    const cleanup = () => URL.revokeObjectURL(url);
    img.onload = () => {
      try {
        const maxDim = 6000;
        const scale = Math.max(0.25, Math.min(2, maxDim / Math.max(1, width), maxDim / Math.max(1, height)));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        cleanup();
        canvas.toBlob((pngBlob) => {
          if (!pngBlob) { reject(new Error('The PNG image could not be created.')); return; }
          resolve({ blob: pngBlob, dataUrl: canvas.toDataURL('image/png') });
        }, 'image/png');
      } catch (err) {
        cleanup();
        reject(new Error('The diagram could not be converted to an image.'));
      }
    };
    img.onerror = () => { cleanup(); reject(new Error('The diagram could not be converted to an image.')); };
    img.src = url;
  });
}

function swatchesHtml(current, colors, allowDefault = true) {
  const isDefault = !current;
  return `${allowDefault ? `<button type="button" class="swatch none${isDefault ? ' active' : ''}" data-swatch="" title="Default colour" aria-label="Default colour">A</button>` : ''}
    ${colors.map((c) => `<button type="button" class="swatch${current && current.toLowerCase() === c ? ' active' : ''}" data-swatch="${c}" style="--sw:${c}" title="${c}" aria-label="Colour ${c}"></button>`).join('')}`;
}

function syncSwatches(container, current) {
  const val = current ? String(current).toLowerCase() : '';
  qsa('[data-swatch]', container).forEach((b) => b.classList.toggle('active', (b.dataset.swatch || '') === val));
}

function rgbToHex(rgb) {
  const m = /^rgb\((\d+)[,\s]+(\d+)[,\s]+(\d+)\)$/.exec(String(rgb || '').trim());
  if (!m) return null;
  return '#' + [m[1], m[2], m[3]].map((n) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')).join('');
}

/**
 * Mount the diagram editor into `root`.
 * opts: { diagram, backPath, backLabel, onSaved }
 * Returns a cleanup function. The caller remains responsible for routing.
 */
export function mountEditor(root, { diagram: initialDiagram, backPath, backLabel = 'Back', onSaved = null }) {
  let diagram = initialDiagram;
  const kind = diagram.kind;
  const graph = diagram.data || { version: 1, layout: defaultLayoutFor(kind), nodes: [], edges: [] };
  graph.nodes = graph.nodes || [];
  graph.edges = graph.edges || [];
  for (const n of graph.nodes) { if (n.color === undefined) n.color = null; }
  for (const e of graph.edges) { if (e.color === undefined) e.color = null; if (e.label === undefined) e.label = ''; }
  ensurePositions(graph, kind);

  const TYPES = kind === 'mindmap' ? MIND_TYPES : FLOW_TYPES;
  const TYPE_LABEL = Object.fromEntries(TYPES.map((t) => [t.key, t.label]));
  const NODE_DEFAULT_LABEL = kind === 'mindmap' ? 'New branch' : 'New step';
  const PREFIX = `ed${Math.random().toString(36).slice(2, 8)}`;
  const svgNS = 'http://www.w3.org/2000/svg';

  let tool = 'select';
  let selected = null;              // {type:'node'|'edge', id}
  let connectFrom = null;
  let dirty = false;
  let preview = null;
  let drag = null;                  // {pointerId,id,startWorld,origX,origY,moved}
  let pan = null;                   // {pointerId,startUser,tx0,ty0,moved}
  let suppressClick = false;
  let rafId = 0;
  let destroyed = false;
  let seq = 0;
  const view = { tx: 0, ty: 0, zoom: 1 };

  root.innerHTML = `<div class="page stack-lg">
    <div class="editor">
      <div class="editor-head">
        <button type="button" class="btn btn-ghost btn-sm" data-ed="back">${icon('arrowLeft', 16)}<span>${esc(backLabel)}</span></button>
        <input class="input editor-title-input" data-ed="title" type="text" maxlength="160" value="${esc(diagram.title || '')}" aria-label="Diagram title" placeholder="Diagram title" autocomplete="off" />
        <span class="editor-status" data-ed="status" aria-live="polite"></span>
        <button type="button" class="btn btn-outline" data-ed="download" aria-label="Download diagram">${icon('download', 16)}<span>Download</span>${icon('chevronDown', 14)}</button>
        <button type="button" class="btn btn-primary" data-ed="save">${icon('save', 16)}<span>Save diagram</span></button>
      </div>

      <div class="editor-toolbar" role="toolbar" aria-label="Diagram tools">
        <button type="button" class="tool-btn" data-ed="tool-select" title="Select, move and edit (Esc cancels)">${icon('pointer', 15)}<span>Select</span></button>
        <button type="button" class="tool-btn" data-ed="tool-connect" title="Connect two nodes">${icon('link', 15)}<span>Connect</span></button>
        <button type="button" class="tool-btn" data-ed="add-node" title="Add a node">${icon('plus', 15)}<span>Add node</span></button>
        <button type="button" class="tool-btn danger" data-ed="delete" title="Delete the selected item (Delete)">${icon('trash', 15)}<span>Delete</span></button>
        <span class="sep" aria-hidden="true"></span>
        <label class="row-tight" style="gap:6px;font-size:.78rem;color:var(--muted);font-weight:600">Layout
          <select class="select tool-select" data-ed="layout" aria-label="Diagram layout">
            ${kind === 'mindmap'
    ? '<option value="radial">Radial mind map</option><option value="vertical">Vertical tree</option><option value="horizontal">Horizontal tree</option>'
    : '<option value="vertical">Vertical (top to bottom)</option><option value="horizontal">Horizontal (left to right)</option>'}
          </select>
        </label>
        <span class="sep" aria-hidden="true"></span>
        <button type="button" class="tool-btn" data-ed="zoom-out" title="Zoom out" aria-label="Zoom out">${icon('zoomOut', 15)}</button>
        <span class="zoom-label" data-ed="zoom-label" aria-live="polite">100%</span>
        <button type="button" class="tool-btn" data-ed="zoom-in" title="Zoom in" aria-label="Zoom in">${icon('zoomIn', 15)}</button>
        <button type="button" class="tool-btn" data-ed="fit" title="Fit diagram to screen">${icon('fit', 15)}<span>Fit</span></button>
        <span class="sep" aria-hidden="true"></span>
        <button type="button" class="tool-btn" data-ed="relayout" title="Re-arrange nodes using the selected layout">${icon('layout', 15)}<span>Re-arrange</span></button>
        <span class="grow"></span>
        <span class="tiny muted" data-ed="counts"></span>
      </div>

      <div class="editor-body">
        <div class="editor-canvas" data-ed="canvas">
          <svg data-ed="svg" viewBox="0 0 ${VIEW_W} ${VIEW_H}" preserveAspectRatio="xMidYMid meet" role="application" aria-label="${kind === 'mindmap' ? 'Mind map' : 'Flowchart'} editor canvas"></svg>
          <div class="editor-hint" data-ed="hint" hidden></div>
        </div>
        <aside class="editor-inspector" data-ed="inspector" aria-label="Inspector"></aside>
      </div>
    </div>
  </div>`;

  const titleInput = qs('[data-ed="title"]', root);
  const statusEl = qs('[data-ed="status"]', root);
  const downloadBtn = qs('[data-ed="download"]', root);
  const saveBtn = qs('[data-ed="save"]', root);
  const selectBtn = qs('[data-ed="tool-select"]', root);
  const connectBtn = qs('[data-ed="tool-connect"]', root);
  const addBtn = qs('[data-ed="add-node"]', root);
  const deleteBtn = qs('[data-ed="delete"]', root);
  const layoutSelect = qs('[data-ed="layout"]', root);
  const zoomLabel = qs('[data-ed="zoom-label"]', root);
  const relayoutBtn = qs('[data-ed="relayout"]', root);
  const countsEl = qs('[data-ed="counts"]', root);
  const canvas = qs('[data-ed="canvas"]', root);
  const svg = qs('[data-ed="svg"]', root);
  const hintEl = qs('[data-ed="hint"]', root);
  const inspector = qs('[data-ed="inspector"]', root);

  const nodeById = (id) => graph.nodes.find((n) => n.id === id);
  const edgeById = (id) => graph.edges.find((e) => e.id === id);

  function nextNodeId() {
    let id;
    do { seq += 1; id = `n-${Date.now().toString(36)}-${seq}`; } while (nodeById(id));
    return id;
  }
  function nextEdgeId() {
    let id;
    do { seq += 1; id = `e-${Date.now().toString(36)}-${seq}`; } while (edgeById(id));
    return id;
  }

  function setDirty(value = true) {
    dirty = value;
    refreshStatus();
  }

  function refreshStatus() {
    statusEl.className = `editor-status${dirty ? ' dirty' : ''}`;
    const saved = !!(diagram.is_saved && !dirty);
    statusEl.innerHTML = dirty
      ? `${icon('edit', 14)}<span>Unsaved changes</span>`
      : `${icon(saved ? 'checkCircle' : 'info', 14)}<span>${saved ? 'Saved to your library' : 'Not saved yet'}</span>`;
    if (selected) deleteBtn.disabled = false; else deleteBtn.disabled = true;
    countsEl.textContent = `${graph.nodes.length} node${graph.nodes.length === 1 ? '' : 's'} · ${graph.edges.length} connection${graph.edges.length === 1 ? '' : 's'}`;
  }

  function updateToolbar() {
    selectBtn.classList.toggle('active', tool === 'select');
    connectBtn.classList.toggle('active', tool === 'connect');
    canvas.classList.toggle('mode-connect', tool === 'connect');
    layoutSelect.value = graph.layout || defaultLayoutFor(kind);
    zoomLabel.textContent = `${Math.round(view.zoom * 100)}%`;
    deleteBtn.disabled = !selected;
    if (tool === 'connect') {
      hintEl.hidden = false;
      hintEl.textContent = connectFrom
        ? 'Click the target node to connect. Press Esc to cancel.'
        : 'Connection mode: click the node to start from. Press Esc to cancel.';
    } else {
      hintEl.hidden = true;
      hintEl.textContent = '';
    }
  }

  function draw() {
    if (destroyed) return;
    const scene = buildScene(graph, kind, { prefix: PREFIX, interactive: true, selected, connectFrom, preview });
    svg.innerHTML = `<defs>${scene.defs}</defs><g class="diagram-viewport" transform="translate(${view.tx} ${view.ty}) scale(${view.zoom})">${scene.body}</g>`;
    zoomLabel.textContent = `${Math.round(view.zoom * 100)}%`;
  }

  function scheduleDraw() {
    if (rafId) return;
    rafId = requestAnimationFrame(() => { rafId = 0; draw(); });
  }

  /* ---------------- viewport ---------------- */
  function fitView(redraw = true) {
    const b = computeBounds(graph, kind, 0);
    if (!b) { view.tx = 0; view.ty = 0; view.zoom = 1; }
    else {
      const pad = 70;
      const z = Math.min((VIEW_W - pad * 2) / Math.max(1, b.width), (VIEW_H - pad * 2) / Math.max(1, b.height), 1.35);
      view.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, z));
      view.tx = (VIEW_W - b.width * view.zoom) / 2 - b.minX * view.zoom;
      view.ty = (VIEW_H - b.height * view.zoom) / 2 - b.minY * view.zoom;
    }
    zoomLabel.textContent = `${Math.round(view.zoom * 100)}%`;
    if (redraw) draw();
  }

  function zoomAt(factor, userX = VIEW_W / 2, userY = VIEW_H / 2) {
    const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, view.zoom * factor));
    if (Math.abs(next - view.zoom) < 1e-4) return;
    const wx = (userX - view.tx) / view.zoom;
    const wy = (userY - view.ty) / view.zoom;
    view.zoom = next;
    view.tx = userX - wx * next;
    view.ty = userY - wy * next;
    draw();
  }

  function clientToUser(e) {
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  }
  function clientToWorld(e) {
    const u = clientToUser(e);
    return { x: (u.x - view.tx) / view.zoom, y: (u.y - view.ty) / view.zoom };
  }
  function viewCenterWorld() {
    return { x: (VIEW_W / 2 - view.tx) / view.zoom, y: (VIEW_H / 2 - view.ty) / view.zoom };
  }

  /* ---------------- selection & inspector ---------------- */
  function select(next) {
    selected = next;
    renderInspector();
    updateToolbar();
    draw();
  }

  function selectedNode() { return selected && selected.type === 'node' ? nodeById(selected.id) : null; }
  function selectedEdge() { return selected && selected.type === 'edge' ? edgeById(selected.id) : null; }

  function renderInspector() {
    const node = selectedNode();
    const edge = selectedEdge();
    if (!node && !edge) {
      selected = null;
      inspector.innerHTML = `
        <div class="inspector-card">
          <h4>Diagram overview</h4>
          <dl class="kv" style="grid-template-columns:96px minmax(0,1fr);gap:6px 10px">
            <dt>Type</dt><dd>${kind === 'mindmap' ? 'Mind map' : 'Flowchart'}</dd>
            <dt>Nodes</dt><dd>${graph.nodes.length} / ${MAX_NODES}</dd>
            <dt>Connections</dt><dd>${graph.edges.length} / ${MAX_EDGES}</dd>
            <dt>Layout</dt><dd>${esc(layoutSelect.options[layoutSelect.selectedIndex]?.textContent || '')}</dd>
          </dl>
        </div>
        <div class="inspector-card">
          <h4>How to edit</h4>
          <div class="inspector-tips">
            <div><b>Select</b> a node or connection to edit its text, shape and colour.</div>
            <div><b>Drag</b> nodes to move them, and drag empty canvas to pan.</div>
            <div><b>Scroll</b> or use the zoom buttons to zoom in and out.</div>
            <div><b>Connect</b> then click a source node and a target node to draw a new arrow.</div>
            <div><b>Delete</b> removes the selected node or connection. Press <b>Ctrl+S</b> to save.</div>
          </div>
        </div>`;
      updateToolbar();
      return;
    }

    if (node) {
      const color = node.color || '';
      const pickerValue = color || defaultNodeColor(kind, node.type);
      inspector.innerHTML = `
        <div class="inspector-card">
          <h4>Node <span class="badge badge-violet">${esc(TYPE_LABEL[node.type] || node.type)}</span></h4>
          <div class="field" data-field="node-label">
            <label for="insp-node-label">Label</label>
            <textarea id="insp-node-label" class="textarea" data-insp="label" rows="3" maxlength="240" placeholder="Node text">${esc(node.label || '')}</textarea>
            <div class="hint">Keep labels short so the diagram stays readable.</div>
          </div>
          <div class="field">
            <label for="insp-node-type">Node type</label>
            <select id="insp-node-type" class="select" data-insp="type">
              ${TYPES.map((t) => `<option value="${esc(t.key)}" ${t.key === node.type ? 'selected' : ''}>${esc(t.label)}</option>`).join('')}
            </select>
          </div>
          <div class="field">
            <label>Colour</label>
            <div class="swatches" data-insp="node-swatches">${swatchesHtml(color, NODE_COLORS, true)}</div>
            <div class="row-tight" style="margin-top:2px">
              <input type="color" data-insp="color" value="${esc(pickerValue)}" aria-label="Custom node colour" style="width:46px;height:34px;padding:3px;border-radius:9px;border:1px solid var(--border);background:rgba(8,10,19,.5);cursor:pointer" />
              <span class="hint">Pick any custom colour</span>
            </div>
          </div>
          <div class="row-tight" style="flex-wrap:wrap">
            <button type="button" class="btn btn-outline btn-sm" data-insp="start-connect">${icon('link', 14)}<span>Connect from here</span></button>
            <button type="button" class="btn btn-danger btn-sm" data-insp="delete">${icon('trash', 14)}<span>Delete node</span></button>
          </div>
        </div>
        <div class="inspector-card">
          <h4>Tips</h4>
          <div class="inspector-tips">
            <div>Drag the node on the canvas to reposition it.</div>
            <div>Changes are only stored on the server when you press <b>Save diagram</b>.</div>
          </div>
        </div>`;

      const labelEl = qs('[data-insp="label"]', inspector);
      const typeEl = qs('[data-insp="type"]', inspector);
      const sw = qs('[data-insp="node-swatches"]', inspector);
      const colorInput = qs('[data-insp="color"]', inspector);

      labelEl.addEventListener('input', () => {
        node.label = labelEl.value;
        setDirty(true);
        scheduleDraw();
      });
      typeEl.addEventListener('change', () => {
        node.type = typeEl.value;
        const badge = qs('.badge', inspector);
        if (badge) badge.textContent = TYPE_LABEL[node.type] || node.type;
        const pick = qs('[data-insp="color"]', inspector);
        if (pick && !node.color) pick.value = defaultNodeColor(kind, node.type);
        setDirty(true);
        draw();
        if (!node.color) { renderInspector(); }
      });
      sw.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-swatch]');
        if (!btn) return;
        node.color = btn.dataset.swatch || null;
        syncSwatches(sw, node.color);
        colorInput.value = node.color || defaultNodeColor(kind, node.type);
        setDirty(true);
        draw();
      });
      colorInput.addEventListener('input', () => {
        node.color = colorInput.value.toLowerCase();
        syncSwatches(sw, node.color);
        setDirty(true);
        scheduleDraw();
      });
      qs('[data-insp="start-connect"]', inspector).addEventListener('click', () => {
        tool = 'connect';
        connectFrom = node.id;
        selected = null;
        renderInspector();
        updateToolbar();
        draw();
      });
      qs('[data-insp="delete"]', inspector).addEventListener('click', () => deleteNode(node.id));
      return;
    }

    if (edge) {
      const fromNode = nodeById(edge.from); const toNode = nodeById(edge.to);
      const color = edge.color || '';
      const pickerValue = color || defaultEdgeColor();
      const opts = (current) => graph.nodes.map((n) => `<option value="${esc(n.id)}" ${n.id === current ? 'selected' : ''}>${esc((n.label || 'Untitled').slice(0, 60))}</option>`).join('');
      inspector.innerHTML = `
        <div class="inspector-card">
          <h4>Connection</h4>
          <div class="field">
            <label for="insp-edge-from">From node</label>
            <select id="insp-edge-from" class="select" data-insp="from">${opts(edge.from)}</select>
          </div>
          <div class="field">
            <label for="insp-edge-to">To node</label>
            <select id="insp-edge-to" class="select" data-insp="to">${opts(edge.to)}</select>
          </div>
          <div class="field">
            <label for="insp-edge-label">Label <span class="optional">(optional)</span></label>
            <input id="insp-edge-label" class="input" type="text" data-insp="label" maxlength="60" placeholder="e.g. Yes / No" value="${esc(edge.label || '')}" autocomplete="off" />
            <div class="hint">${esc((fromNode?.label || '…').slice(0, 34))} → ${esc((toNode?.label || '…').slice(0, 34))}</div>
          </div>
          <div class="field">
            <label>Connection colour</label>
            <div class="swatches" data-insp="edge-swatches">${swatchesHtml(color, EDGE_COLORS, true)}</div>
            <div class="row-tight" style="margin-top:2px">
              <input type="color" data-insp="color" value="${esc(pickerValue)}" aria-label="Custom connection colour" style="width:46px;height:34px;padding:3px;border-radius:9px;border:1px solid var(--border);background:rgba(8,10,19,.5);cursor:pointer" />
              <span class="hint">Pick any custom colour</span>
            </div>
          </div>
          <button type="button" class="btn btn-danger btn-sm" data-insp="delete">${icon('trash', 14)}<span>Remove connection</span></button>
        </div>
        <div class="inspector-card">
          <h4>Tips</h4>
          <div class="inspector-tips">
            <div>Use the label for branch conditions such as <b>Yes</b> or <b>No</b>.</div>
            <div>Reconnect to a different node with the From and To menus above.</div>
          </div>
        </div>`;

      const fromEl = qs('[data-insp="from"]', inspector);
      const toEl = qs('[data-insp="to"]', inspector);
      const labelEl = qs('[data-insp="label"]', inspector);
      const sw = qs('[data-insp="edge-swatches"]', inspector);
      const colorInput = qs('[data-insp="color"]', inspector);

      function reconnect(which) {
        const nextFrom = fromEl.value; const nextTo = toEl.value;
        const invalid = nextFrom === nextTo
          ? 'A node cannot be connected to itself.'
          : graph.edges.some((o) => o.id !== edge.id && o.from === nextFrom && o.to === nextTo)
            ? 'A connection between these two nodes already exists.'
            : '';
        if (invalid) {
          fromEl.value = edge.from; toEl.value = edge.to;
          toast(invalid, 'error');
          return;
        }
        if (nextFrom === edge.from && nextTo === edge.to) return;
        edge.from = nextFrom; edge.to = nextTo;
        setDirty(true);
        draw();
        renderInspector();
      }
      fromEl.addEventListener('change', reconnect);
      toEl.addEventListener('change', reconnect);
      labelEl.addEventListener('input', () => { edge.label = labelEl.value; setDirty(true); scheduleDraw(); });
      sw.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-swatch]');
        if (!btn) return;
        edge.color = btn.dataset.swatch || null;
        syncSwatches(sw, edge.color);
        colorInput.value = edge.color || defaultEdgeColor();
        setDirty(true);
        draw();
      });
      colorInput.addEventListener('input', () => {
        edge.color = colorInput.value.toLowerCase();
        syncSwatches(sw, edge.color);
        setDirty(true);
        scheduleDraw();
      });
      qs('[data-insp="delete"]', inspector).addEventListener('click', () => deleteEdge(edge.id));
    }
  }

  /* ---------------- mutations ---------------- */
  function deleteNode(id) {
    if (graph.nodes.length <= 1) {
      toast('A diagram needs at least one node. Add another node before deleting this one.', 'error');
      return;
    }
    const idx = graph.nodes.findIndex((n) => n.id === id);
    if (idx < 0) return;
    graph.nodes.splice(idx, 1);
    graph.edges = graph.edges.filter((e) => e.from !== id && e.to !== id);
    if (connectFrom === id) connectFrom = null;
    if (selected && selected.id === id) selected = null;
    setDirty(true);
    renderInspector();
    updateToolbar();
    draw();
  }

  function deleteEdge(id) {
    const idx = graph.edges.findIndex((e) => e.id === id);
    if (idx < 0) return;
    graph.edges.splice(idx, 1);
    if (selected && selected.id === id) selected = null;
    setDirty(true);
    renderInspector();
    updateToolbar();
    draw();
  }

  function deleteSelection() {
    if (!selected) return;
    if (selected.type === 'node') deleteNode(selected.id);
    else deleteEdge(selected.id);
  }

  function addNode() {
    if (graph.nodes.length >= MAX_NODES) { toast(`A diagram can contain at most ${MAX_NODES} nodes.`, 'error'); return; }
    const parent = selectedNode();
    const type = kind === 'mindmap' ? 'branch' : 'process';
    const center = viewCenterWorld();
    let x; let y;
    if (parent) {
      const outgoing = graph.edges.filter((e) => e.from === parent.id).length;
      x = parent.x + 250;
      y = parent.y + outgoing * 94;
      // Keep the new node from landing exactly on an existing node.
      let guard = 0;
      while (graph.nodes.some((n) => Math.abs(n.x - x) < 30 && Math.abs(n.y - y) < 30) && guard < 20) { y += 94; guard += 1; }
    } else {
      x = center.x + ((graph.nodes.length % 4) - 1.5) * 46;
      y = center.y + ((graph.nodes.length % 3) - 1) * 36;
    }
    x = Math.max(-99000, Math.min(99000, Math.round(x)));
    y = Math.max(-99000, Math.min(99000, Math.round(y)));
    const newNode = { id: nextNodeId(), label: NODE_DEFAULT_LABEL, type, color: null, x, y };
    graph.nodes.push(newNode);
    if (parent && graph.edges.length < MAX_EDGES && !graph.edges.some((e) => e.from === parent.id && e.to === newNode.id)) {
      graph.edges.push({ id: nextEdgeId(), from: parent.id, to: newNode.id, label: '', color: null });
    }
    selected = { type: 'node', id: newNode.id };
    connectFrom = null;
    setDirty(true);
    renderInspector();
    updateToolbar();
    draw();
    const labelEl = qs('[data-insp="label"]', inspector);
    if (labelEl) { labelEl.focus({ preventScroll: true }); labelEl.select(); }
  }

  function applyLayout() {
    const lay = layoutSelect.value;
    layoutGraph(graph, kind, lay);
    if (selected && selected.type === 'node' && !nodeById(selected.id)) selected = null;
    if (selected && selected.type === 'edge' && !edgeById(selected.id)) selected = null;
    connectFrom = null;
    setDirty(true);
    fitView(false);
    renderInspector();
    updateToolbar();
    draw();
    toast('Nodes re-arranged. Drag any node to fine-tune its position.', 'info');
  }

  /* ---------------- saving ---------------- */
  async function save() {
    if (saveBtn.classList.contains('is-loading')) return false;
    const title = titleInput.value.trim();
    if (!title) {
      toast('Give your diagram a title before saving.', 'error');
      titleInput.focus();
      return false;
    }
    if (!graph.nodes.length) { toast('A diagram needs at least one node.', 'error'); return false; }
    if (graph.nodes.length > MAX_NODES) { toast(`A diagram can contain at most ${MAX_NODES} nodes.`, 'error'); return false; }
    const empty = graph.nodes.find((n) => !String(n.label || '').trim());
    if (empty) {
      selected = { type: 'node', id: empty.id };
      connectFrom = null;
      renderInspector();
      updateToolbar();
      draw();
      const labelEl = qs('[data-insp="label"]', inspector);
      if (labelEl) labelEl.focus();
      toast('Every node needs a label before saving.', 'error');
      return false;
    }
    const payload = {
      title,
      is_saved: true,
      data: {
        version: 1,
        layout: graph.layout || defaultLayoutFor(kind),
        nodes: graph.nodes.map((n) => ({
          id: n.id, label: String(n.label).trim(), type: n.type, color: n.color || null,
          x: Math.round(Number(n.x) * 100) / 100, y: Math.round(Number(n.y) * 100) / 100,
        })),
        edges: graph.edges.map((e) => ({
          id: e.id, from: e.from, to: e.to, label: String(e.label || '').trim(), color: e.color || null,
        })),
      },
    };
    setLoading(saveBtn, true, 'Saving…');
    try {
      const data = await api(`/diagrams/${diagram.id}`, { method: 'PUT', body: payload });
      diagram = data.diagram;
      const fresh = diagram.data || {};
      graph.version = 1;
      graph.layout = fresh.layout || payload.data.layout;
      graph.nodes = (fresh.nodes || []).map((n) => ({ ...n, color: n.color || null }));
      graph.edges = (fresh.edges || []).map((e) => ({ ...e, label: e.label || '', color: e.color || null }));
      titleInput.value = diagram.title || title;
      if (selected && selected.type === 'node' && !nodeById(selected.id)) selected = null;
      if (selected && selected.type === 'edge' && !edgeById(selected.id)) selected = null;
      if (connectFrom && !nodeById(connectFrom)) connectFrom = null;
      setDirty(false);
      layoutSelect.value = graph.layout || defaultLayoutFor(kind);
      renderInspector();
      updateToolbar();
      draw();
      toast('Diagram saved to your library.', 'success');
      if (typeof onSaved === 'function') onSaved(diagram);
      return true;
    } catch (err) {
      toastError(err);
      return false;
    } finally {
      setLoading(saveBtn, false);
    }
  }

  /* ---------------- exports ---------------- */
  async function exportAs(fmt) {
    const title = titleInput.value.trim() || diagram.title || 'diagram';
    if (!graph.nodes.length) { toast('There is nothing to export yet.', 'error'); return; }
    const { svg: svgString, width, height } = exportSvg(graph, kind, { title });
    if (!svgString) { toast('There is nothing to export yet.', 'error'); return; }
    const base = slugify(title) + (kind === 'mindmap' ? '-mind-map' : '-flowchart');
    setLoading(downloadBtn, true, 'Exporting…');
    try {
      if (fmt === 'svg') {
        const filename = `${base}.svg`;
        triggerDownload(new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' }), filename);
        toast(`Downloaded ${filename}`, 'success');
      } else if (fmt === 'png') {
        const { blob } = await rasteriseSvg(svgString, width, height);
        const filename = `${base}.png`;
        triggerDownload(blob, filename);
        toast(`Downloaded ${filename}`, 'success');
      } else if (fmt === 'pdf') {
        const JsPDF = await loadJsPdf();
        const { dataUrl } = await rasteriseSvg(svgString, width, height);
        const factor = Math.min(0.75, 2000 / Math.max(width, height));
        const pw = Math.max(120, width * factor); const ph = Math.max(120, height * factor);
        const pdf = new JsPDF({ orientation: pw >= ph ? 'landscape' : 'portrait', unit: 'pt', format: [pw, ph], compress: true });
        pdf.addImage(dataUrl, 'PNG', 0, 0, pw, ph, undefined, 'FAST');
        const blob = pdf.output('blob');
        const filename = `${base}.pdf`;
        triggerDownload(blob, filename);
        toast(`Downloaded ${filename}`, 'success');
      }
    } catch (err) {
      toastError(err, 'The download could not be generated. Please try again.');
    } finally {
      setLoading(downloadBtn, false);
    }
  }

  /* ---------------- pointer interaction ---------------- */
  function onPointerDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0 && e.button !== 1) return;
    const nodeEl = e.target.closest ? e.target.closest('.diagram-node-svg') : null;
    const edgeEl = e.target.closest ? e.target.closest('.diagram-edge-hit') : null;
    if (nodeEl) {
      if (tool !== 'select' || e.button === 1) return;
      const node = nodeById(nodeEl.dataset.nodeId);
      if (!node) return;
      e.preventDefault();
      drag = {
        pointerId: e.pointerId, id: node.id, startWorld: clientToWorld(e),
        origX: node.x, origY: node.y, moved: false,
      };
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      return;
    }
    if (edgeEl) return;
    if (e.button === 0 || e.button === 1) {
      e.preventDefault();
      pan = { pointerId: e.pointerId, startUser: clientToUser(e), tx0: view.tx, ty0: view.ty, moved: false };
      canvas.style.cursor = 'grabbing';
      try { svg.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    }
  }

  function onPointerMove(e) {
    if (drag && drag.pointerId === e.pointerId) {
      const w = clientToWorld(e);
      const dx = w.x - drag.startWorld.x; const dy = w.y - drag.startWorld.y;
      if (!drag.moved && Math.hypot(dx, dy) * view.zoom > 3) drag.moved = true;
      if (drag.moved) {
        const node = nodeById(drag.id);
        if (node) {
          node.x = Math.max(-100000, Math.min(100000, Math.round((drag.origX + dx) * 100) / 100));
          node.y = Math.max(-100000, Math.min(100000, Math.round((drag.origY + dy) * 100) / 100));
          scheduleDraw();
        }
      }
      return;
    }
    if (pan && pan.pointerId === e.pointerId) {
      const u = clientToUser(e);
      const dx = u.x - pan.startUser.x; const dy = u.y - pan.startUser.y;
      if (!pan.moved && Math.hypot(dx, dy) > 3) pan.moved = true;
      if (pan.moved) {
        view.tx = pan.tx0 + dx; view.ty = pan.ty0 + dy;
        scheduleDraw();
      }
      return;
    }
    if (tool === 'connect' && connectFrom) {
      const src = nodeById(connectFrom);
      if (!src) return;
      const w = clientToWorld(e);
      preview = { x1: src.x, y1: src.y, x2: w.x, y2: w.y };
      scheduleDraw();
    }
  }

  function releaseCapture(pointerId) {
    try { svg.releasePointerCapture(pointerId); } catch (err) { /* ignore */ }
  }

  function onPointerUp(e) {
    if (drag && drag.pointerId === e.pointerId) {
      const moved = drag.moved; const id = drag.id;
      releaseCapture(e.pointerId);
      drag = null;
      // Pointer capture retargets the follow-up click to the <svg>, so selection is
      // handled here for a plain click (no movement) rather than in onClick().
      suppressClick = true;
      setTimeout(() => { suppressClick = false; }, 80);
      if (moved) {
        setDirty(true);
        renderInspector(); // keeps overview/selected states in sync; label input not focused during drag
        draw();
      } else if (tool === 'select' && nodeById(id)) {
        select({ type: 'node', id });
      }
      return;
    }
    if (pan && pan.pointerId === e.pointerId) {
      const moved = pan.moved;
      releaseCapture(e.pointerId);
      pan = null;
      canvas.style.cursor = '';
      if (!moved) {
        // Background click: clear selection / cancel connect source.
        if (selected || connectFrom) {
          selected = null; connectFrom = null; preview = null;
          renderInspector(); updateToolbar(); draw();
        }
      }
    }
  }

  function onPointerCancel(e) {
    if (drag && drag.pointerId === e.pointerId) { if (drag.moved) setDirty(true); drag = null; preview = null; draw(); }
    if (pan && pan.pointerId === e.pointerId) { pan = null; canvas.style.cursor = ''; }
  }

  function onPointerLeave() {
    if (tool === 'connect' && connectFrom && !drag && !pan) { preview = null; scheduleDraw(); }
  }

  function handleConnectClick(id) {
    if (!nodeById(id)) return;
    if (!connectFrom) {
      connectFrom = id;
      selected = null;
      renderInspector();
      updateToolbar();
      draw();
      return;
    }
    if (connectFrom === id) {
      connectFrom = null;
      updateToolbar();
      draw();
      return;
    }
    if (graph.edges.length >= MAX_EDGES) {
      toast(`A diagram can contain at most ${MAX_EDGES} connections.`, 'error');
      connectFrom = null; updateToolbar(); draw();
      return;
    }
    if (graph.edges.some((e) => e.from === connectFrom && e.to === id)) {
      toast('These nodes are already connected. Select the connection to edit it.', 'error');
      connectFrom = null; updateToolbar(); draw();
      return;
    }
    const edge = { id: nextEdgeId(), from: connectFrom, to: id, label: '', color: null };
    graph.edges.push(edge);
    connectFrom = null;
    selected = { type: 'edge', id: edge.id };
    preview = null;
    setDirty(true);
    renderInspector();
    updateToolbar();
    draw();
  }

  function onClick(e) {
    if (suppressClick) { suppressClick = false; return; }
    const nodeEl = e.target.closest ? e.target.closest('.diagram-node-svg') : null;
    if (nodeEl) {
      const id = nodeEl.dataset.nodeId;
      if (tool === 'connect') { handleConnectClick(id); return; }
      if (nodeById(id)) select({ type: 'node', id });
      return;
    }
    const hit = e.target.closest ? e.target.closest('.diagram-edge-hit') : null;
    if (hit) {
      const g = hit.closest('[data-edge-id]');
      const id = g && g.dataset.edgeId;
      if (!id || !edgeById(id) || tool !== 'select') return;
      connectFrom = null; preview = null;
      select({ type: 'edge', id });
    }
  }

  function onWheel(e) {
    e.preventDefault();
    const u = clientToUser(e);
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    zoomAt(factor, u.x, u.y);
  }

  /* ---------------- toolbar / header handlers ---------------- */
  qs('[data-ed="back"]', root).addEventListener('click', () => {
    window.location.hash = '#' + (backPath || (kind === 'mindmap' ? '/student/visual?tab=mindmap' : '/student/visual'));
  });
  titleInput.addEventListener('input', () => {
    if ((diagram.title || '') !== titleInput.value) setDirty(true);
    else refreshStatus();
  });
  saveBtn.addEventListener('click', () => { save(); });
  downloadBtn.addEventListener('click', () => {
    openMenu(downloadBtn, [
      { label: 'SVG — scalable vector', icon: 'file', onClick: () => exportAs('svg') },
      { label: 'PNG — high-resolution image', icon: 'file', onClick: () => exportAs('png') },
      { label: 'PDF — print-ready document', icon: 'file', onClick: () => exportAs('pdf') },
    ], { width: 252 });
  });
  selectBtn.addEventListener('click', () => { tool = 'select'; connectFrom = null; preview = null; updateToolbar(); draw(); });
  connectBtn.addEventListener('click', () => { tool = 'connect'; connectFrom = null; preview = null; updateToolbar(); draw(); });
  addBtn.addEventListener('click', addNode);
  deleteBtn.addEventListener('click', deleteSelection);
  relayoutBtn.addEventListener('click', applyLayout);
  layoutSelect.addEventListener('change', applyLayout);
  qs('[data-ed="zoom-in"]', root).addEventListener('click', () => zoomAt(1.2));
  qs('[data-ed="zoom-out"]', root).addEventListener('click', () => zoomAt(1 / 1.2));
  qs('[data-ed="fit"]', root).addEventListener('click', () => fitView(true));

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', onPointerUp);
  svg.addEventListener('pointercancel', onPointerCancel);
  svg.addEventListener('pointerleave', onPointerLeave);
  svg.addEventListener('click', onClick);
  svg.addEventListener('wheel', onWheel, { passive: false });

  function isTypingTarget(t) {
    if (!t || !t.tagName) return false;
    const tag = t.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || t.isContentEditable;
  }

  function onKeyDown(e) {
    if (destroyed) return;
    const modalRoot = document.getElementById('modal-root');
    if (modalRoot && modalRoot.children.length) return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && String(e.key).toLowerCase() === 's') {
      e.preventDefault();
      save();
      return;
    }
    if (isTypingTarget(e.target)) return;
    if (e.key === 'Escape') {
      if (connectFrom || tool === 'connect') {
        connectFrom = null; preview = null;
        tool = 'select';
        updateToolbar(); renderInspector(); draw();
      } else if (selected) {
        select(null);
      }
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (selected) { e.preventDefault(); deleteSelection(); }
      return;
    }
    if (e.key === '+' || e.key === '=') { zoomAt(1.15); return; }
    if (e.key === '-') { zoomAt(1 / 1.15); return; }
    if (e.key === '0') { fitView(true); return; }
    if (String(e.key).toLowerCase() === 'n') { addNode(); return; }
    if (String(e.key).toLowerCase() === 'c') {
      tool = tool === 'connect' ? 'select' : 'connect';
      connectFrom = null; preview = null; updateToolbar(); draw();
    }
  }

  const onBeforeUnload = (e) => {
    if (!dirty) return;
    e.preventDefault();
    e.returnValue = '';
    return '';
  };
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('beforeunload', onBeforeUnload);

  setGuard(async () => {
    if (!dirty) return true;
    const ok = await confirmDialog({
      title: 'Leave without saving?',
      message: 'You have unsaved changes to this diagram. If you leave now, your latest edits will be lost.',
      confirmLabel: 'Discard changes', cancelLabel: 'Keep editing', danger: true, iconName: 'alert',
    });
    return ok;
  });

  fitView(false);
  refreshStatus();
  updateToolbar();
  renderInspector();
  draw();

  return function cleanup() {
    destroyed = true;
    if (rafId) cancelAnimationFrame(rafId);
    clearGuard();
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('beforeunload', onBeforeUnload);
  };
}
