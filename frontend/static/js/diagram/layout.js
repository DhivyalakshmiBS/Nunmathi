// Diagram geometry: node sizing, text wrapping, DAG / radial layouts.
// Node positions are the CENTRE of each node in world coordinates.

export const FLOW_TYPES = [
  { key: 'start', label: 'Start' },
  { key: 'process', label: 'Process' },
  { key: 'decision', label: 'Decision' },
  { key: 'end', label: 'End' },
];
export const MIND_TYPES = [
  { key: 'center', label: 'Central idea' },
  { key: 'branch', label: 'Branch' },
  { key: 'leaf', label: 'Leaf' },
];

export const NODE_COLORS = ['#7c6bff', '#22d3ee', '#34d399', '#fbbf24', '#fb7185', '#e879f9', '#60a5fa', '#a3e635'];
export const EDGE_COLORS = ['#64748b', '#7c6bff', '#22d3ee', '#34d399', '#fbbf24', '#fb7185'];

const FONT_STACK = "'Plus Jakarta Sans', 'Segoe UI', system-ui, -apple-system, sans-serif";
let measureCtx = null;
function ctx() {
  if (measureCtx) return measureCtx;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  measureCtx = c.getContext('2d');
  return measureCtx;
}

function textWidth(text, fontSize, weight = 600) {
  const c = ctx();
  if (c && typeof c.measureText === 'function') {
    try {
      c.font = `${weight} ${fontSize}px ${FONT_STACK}`;
      return c.measureText(String(text)).width;
    } catch (e) { /* fall through */ }
  }
  return String(text).length * fontSize * 0.56;
}

/** Word-wrap a label into lines that fit maxWidth. Always returns at least one line. */
export function wrapLabel(label, maxWidth, fontSize, weight = 600, maxLines = 7) {
  const text = String(label == null ? '' : label).replace(/\s+/g, ' ').trim();
  if (!text) return [''];
  const lines = [];
  const words = text.split(' ');
  let line = '';
  const pushLine = () => { if (line) { lines.push(line); line = ''; } };
  const pushBroken = (word) => {
    let chunk = '';
    for (const ch of Array.from(word)) {
      if (chunk && textWidth(chunk + ch, fontSize, weight) > maxWidth) { lines.push(chunk); chunk = ch; }
      else chunk += ch;
    }
    line = chunk;
  };
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (textWidth(candidate, fontSize, weight) <= maxWidth) { line = candidate; continue; }
    pushLine();
    if (textWidth(word, fontSize, weight) <= maxWidth) line = word;
    else { line = ''; pushBroken(word); }
  }
  pushLine();
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && textWidth(last + '…', fontSize, weight) > maxWidth) last = last.slice(0, -1).trimEnd();
    kept[maxLines - 1] = last.replace(/[.,;:\s]+$/, '') + '…';
    return kept;
  }
  return lines.length ? lines : [''];
}

/** Measure and wrap a node. Returns size + wrapped lines. */
export function measureNode(node, kind, fontsReady = true) {
  const type = node.type || (kind === 'mindmap' ? 'branch' : 'process');
  const label = String(node.label == null ? '' : node.label);
  if (kind === 'mindmap') {
    const conf = type === 'center'
      ? { w: 228, fontSize: 16.5, weight: 700, lineHeight: 22, minH: 78, rx: 30 }
      : type === 'leaf'
        ? { w: 162, fontSize: 13, weight: 500, lineHeight: 18, minH: 48, rx: 14 }
        : { w: 188, fontSize: 14, weight: 600, lineHeight: 19, minH: 58, rx: 18 };
    const padX = type === 'center' ? 34 : 26;
    const padY = type === 'center' ? 24 : 18;
    const lines = wrapLabel(label, conf.w - padX * 2, conf.fontSize, conf.weight, 6);
    const h = Math.max(conf.minH, lines.length * conf.lineHeight + padY);
    return { w: conf.w, h: Math.round(h), lines, fontSize: conf.fontSize, weight: conf.weight, lineHeight: conf.lineHeight, rx: conf.rx, type };
  }
  // flowchart
  if (type === 'start' || type === 'end') {
    const w = 178; const fontSize = 14.5; const weight = 700; const lineHeight = 19;
    const lines = wrapLabel(label, w - 56, fontSize, weight, 3);
    return { w, h: Math.round(Math.max(54, lines.length * lineHeight + 26)), lines, fontSize, weight, lineHeight, rx: 999, type };
  }
  if (type === 'decision') {
    const w = 232; const fontSize = 13.5; const weight = 600; const lineHeight = 18;
    const lines = wrapLabel(label, w * 0.5, fontSize, weight, 5);
    const h = Math.max(116, Math.round(lines.length * lineHeight * 1.9 + 54));
    return { w, h, lines, fontSize, weight, lineHeight, rx: 0, type };
  }
  const w = 208; const fontSize = 14; const weight = 600; const lineHeight = 19;
  const lines = wrapLabel(label, w - 44, fontSize, weight, 6);
  return { w, h: Math.round(Math.max(58, lines.length * lineHeight + 26)), lines, fontSize, weight, lineHeight, rx: 14, type };
}

/** Size cache keyed by node id + label + type so rendering stays cheap. */
export function makeSizeMap(graph, kind) {
  const map = new Map();
  for (const n of graph.nodes || []) map.set(n.id, measureNode(n, kind));
  return map;
}

/** Bounds (world coords) of all nodes. Returns null for an empty graph. */
export function computeBounds(graph, kind, pad = 0) {
  if (!graph || !graph.nodes || !graph.nodes.length) return null;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const n of graph.nodes) {
    const s = measureNode(n, kind);
    const x = Number.isFinite(n.x) ? n.x : 0;
    const y = Number.isFinite(n.y) ? n.y : 0;
    minX = Math.min(minX, x - s.w / 2); maxX = Math.max(maxX, x + s.w / 2);
    minY = Math.min(minY, y - s.h / 2); maxY = Math.max(maxY, y + s.h / 2);
  }
  return { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad, width: (maxX - minX) + pad * 2, height: (maxY - minY) + pad * 2 };
}

export function defaultLayoutFor(kind) { return kind === 'mindmap' ? 'radial' : 'vertical'; }

/**
 * Compute fresh positions for every node and write x/y back onto the graph.
 * Mutates graph.nodes and graph.layout. Returns bounds (with no padding).
 */
export function layoutGraph(graph, kind, layout = null) {
  const lay = layout || (graph.layout && ['vertical', 'horizontal', 'radial'].includes(graph.layout) ? graph.layout : defaultLayoutFor(kind));
  graph.layout = lay;
  const nodes = graph.nodes || [];
  if (!nodes.length) return null;
  const edges = (graph.edges || []).filter((e) => nodes.some((n) => n.id === e.from) && nodes.some((n) => n.id === e.to) && e.from !== e.to);
  const sizes = makeSizeMap(graph, kind);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  if (lay === 'radial') radialLayout(nodes, edges, byId, sizes, kind);
  else layeredLayout(nodes, edges, byId, sizes, lay);
  return computeBounds(graph, kind, 0);
}

function hasCoords(graph) {
  return !!graph && Array.isArray(graph.nodes) && graph.nodes.length > 0 && graph.nodes.every((n) => Number.isFinite(n.x) && Number.isFinite(n.y));
}

/** Ensure every node has coordinates, laying the graph out if any are missing. */
export function ensurePositions(graph, kind) {
  if (!hasCoords(graph)) layoutGraph(graph, kind, graph.layout || defaultLayoutFor(kind));
  return graph;
}

/* ---------------- layered DAG (vertical / horizontal) ---------------- */
function layeredLayout(nodes, edges, byId, sizes, direction) {
  // Build a processing order that tolerates cycles: Kahn's algorithm, breaking
  // cycles by picking the earliest remaining node when no zero-indegree node exists.
  const adj = new Map(nodes.map((n) => [n.id, []]));
  const indeg = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    if (!adj.has(e.from) || !adj.has(e.to)) continue;
    adj.get(e.from).push(e.to);
    indeg.set(e.to, (indeg.get(e.to) || 0) + 1);
  }
  const order = [];
  const done = new Set();
  const indegWork = new Map(indeg);
  while (order.length < nodes.length) {
    let next = nodes.find((n) => !done.has(n.id) && (indegWork.get(n.id) || 0) <= 0);
    if (!next) next = nodes.find((n) => !done.has(n.id));
    done.add(next.id);
    order.push(next.id);
    for (const v of adj.get(next.id) || []) indegWork.set(v, (indegWork.get(v) || 0) - 1);
  }
  const rank = new Map(nodes.map((n) => [n.id, 0]));
  for (const u of order) {
    const ru = rank.get(u);
    for (const v of adj.get(u) || []) {
      // Only push nodes that come later in the processing order (ignores backedges).
      if (order.indexOf(v) > order.indexOf(u)) rank.set(v, Math.max(rank.get(v), Math.min(ru + 1, nodes.length - 1)));
    }
  }
  const layers = [];
  for (const n of nodes) {
    const r = rank.get(n.id) || 0;
    if (!layers[r]) layers[r] = [];
    layers[r].push(n);
  }
  const compact = layers.filter(Boolean);
  const gapMain = 78;      // between layers along the main axis
  const gapCross = 34;     // between siblings within a layer
  const pad = 64;

  if (direction === 'horizontal') {
    // Columns are layers; nodes stack vertically inside a column.
    let cursorX = 0;
    let maxHeight = 0;
    const colHeights = compact.map((layer) => layer.reduce((sum, n) => sum + sizes.get(n.id).h, 0) + gapCross * (layer.length - 1));
    maxHeight = Math.max(...colHeights);
    for (let li = 0; li < compact.length; li++) {
      const layer = compact[li];
      const colW = Math.max(...layer.map((n) => sizes.get(n.id).w));
      const totalH = colHeights[li];
      let y = (maxHeight - totalH) / 2;
      for (const n of layer) {
        const s = sizes.get(n.id);
        n.x = Math.round(cursorX + colW / 2 + pad);
        n.y = Math.round(y + s.h / 2 + pad);
        y += s.h + gapCross;
      }
      cursorX += colW + gapMain;
    }
  } else {
    // Rows are layers; nodes sit side by side inside a row.
    const rowWidths = compact.map((layer) => layer.reduce((sum, n) => sum + sizes.get(n.id).w, 0) + gapCross * (layer.length - 1));
    const maxWidth = Math.max(...rowWidths);
    let cursorY = 0;
    for (let li = 0; li < compact.length; li++) {
      const layer = compact[li];
      const rowH = Math.max(...layer.map((n) => sizes.get(n.id).h));
      let x = (maxWidth - rowWidths[li]) / 2;
      for (const n of layer) {
        const s = sizes.get(n.id);
        n.x = Math.round(x + s.w / 2 + pad);
        n.y = Math.round(cursorY + rowH / 2 + pad);
        x += s.w + gapCross;
      }
      cursorY += rowH + gapMain;
    }
  }
}

/* ---------------- radial tree (mind maps) ---------------- */
function radialLayout(nodes, edges, byId, sizes, kind) {
  // Undirected spanning tree rooted at the "center" node (or the first node).
  const root = nodes.find((n) => n.type === 'center') || nodes.find((n) => n.id === nodes[0].id) || nodes[0];
  const adj = new Map(nodes.map((n) => [n.id, []]));
  for (const e of edges) {
    if (!adj.has(e.from) || !adj.has(e.to)) continue;
    adj.get(e.from).push(e.to);
    adj.get(e.to).push(e.from);
  }
  const children = new Map(nodes.map((n) => [n.id, []]));
  const seen = new Set([root.id]);
  const queue = [root.id];
  while (queue.length) {
    const u = queue.shift();
    for (const v of adj.get(u) || []) {
      if (seen.has(v)) continue;
      seen.add(v);
      children.get(u).push(v);
      queue.push(v);
    }
  }
  // Any nodes not reachable from the root (disconnected components) hang off the root.
  for (const n of nodes) {
    if (!seen.has(n.id)) { seen.add(n.id); children.get(root.id).push(n.id); queue.push(n.id); }
  }

  const leafCount = new Map();
  function countLeaves(id) {
    const kids = children.get(id) || [];
    if (!kids.length) { leafCount.set(id, 1); return 1; }
    let sum = 0;
    for (const k of kids) sum += countLeaves(k);
    leafCount.set(id, Math.max(1, sum));
    return leafCount.get(id);
  }
  countLeaves(root.id);

  const pos = new Map();
  const isTree = (id, parent) => {
    // detect nodes already placed through another path (should not happen with BFS tree)
    if (pos.has(id)) return false;
    pos.set(id, { x: 0, y: 0 });
    return true;
  };
  const ringGap = 255;
  const rootSize = sizes.get(root.id);
  pos.set(root.id, { x: 0, y: 0 });

  function place(id, depth, start, end) {
    const kids = (children.get(id) || []).filter((k) => !pos.has(k) || k === root.id);
    if (!kids.length) return;
    const total = kids.reduce((s, k) => s + (leafCount.get(k) || 1), 0) || 1;
    let a = start;
    for (const k of kids) {
      if (pos.has(k)) continue;
      const share = ((leafCount.get(k) || 1) / total) * (end - start);
      const kStart = a; const kEnd = a + share;
      const mid = (kStart + kEnd) / 2;
      // Push the radius out a little for wide centre nodes at depth 1.
      const base = depth === 1 ? Math.max(ringGap, (rootSize.w + sizes.get(k).w) / 2 + 92) : ringGap;
      const r = base * depth + (depth > 1 ? 24 * (depth - 1) : 0);
      pos.set(k, { x: Math.cos(mid) * r, y: Math.sin(mid) * r });
      place(k, depth + 1, kStart, kEnd);
      a = kEnd;
    }
  }
  // Start at the top (-90°) and go clockwise.
  place(root.id, 1, -Math.PI / 2, (Math.PI * 3) / 2);

  // Any node that still has no position (e.g. reached via a cycle) gets placed on an outer ring.
  let extra = 0;
  for (const n of nodes) {
    if (!pos.has(n.id)) {
      const angle = (extra / Math.max(1, nodes.length)) * Math.PI * 2;
      pos.set(n.id, { x: Math.cos(angle) * ringGap * 1.6, y: Math.sin(angle) * ringGap * 1.6 });
      extra += 1;
    }
  }

  // Normalise into positive coordinates.
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const n of nodes) {
    const p = pos.get(n.id); const s = sizes.get(n.id);
    minX = Math.min(minX, p.x - s.w / 2); maxX = Math.max(maxX, p.x + s.w / 2);
    minY = Math.min(minY, p.y - s.h / 2); maxY = Math.max(maxY, p.y + s.h / 2);
  }
  const pad = 64;
  const shiftX = pad - minX; const shiftY = pad - minY;
  for (const n of nodes) {
    const p = pos.get(n.id) || { x: 0, y: 0 };
    n.x = Math.round((p.x + shiftX) * 100) / 100;
    n.y = Math.round((p.y + shiftY) * 100) / 100;
  }
}

/* ---------------- colour helpers ---------------- */
export function normalizeHex(color, fallback) {
  if (typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color)) return color.toLowerCase();
  return fallback;
}

export function hexToRgb(hex) {
  const h = normalizeHex(hex, '#7c6bff').slice(1);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function rgba(hex, alpha) {
  const [r, g, b] = hexToRgb(hex);
  return `rgba(${r},${g},${b},${alpha})`;
}
export function mixHex(a, b, ratio) {
  const A = hexToRgb(a); const B = hexToRgb(b);
  const c = A.map((v, i) => Math.round(v + (B[i] - v) * ratio));
  return '#' + c.map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
}
/** Pick a readable text colour on a coloured fill. */
export function textColorOn(fill) {
  const [r, g, b] = hexToRgb(fill).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.42 ? '#0b1020' : '#ffffff';
}
