// SVG renderer shared by the interactive editor, thumbnails and exported files.
import {
  measureNode, makeSizeMap, computeBounds, ensurePositions,
  normalizeHex, rgba, mixHex, textColorOn,
} from './layout.js';

export const FONT_STACK = "'Plus Jakarta Sans', 'Segoe UI', system-ui, -apple-system, sans-serif";

const FLOW_DEFAULTS = { start: '#10b981', process: '#5865f2', decision: '#f59e0b', end: '#f43f5e' };
const MIND_DEFAULTS = { center: '#7c6bff', branch: '#0ea5e9', leaf: '#334155' };
const EDGE_DEFAULT = '#8b97bd';

export function defaultNodeColor(kind, type) {
  return (kind === 'mindmap' ? MIND_DEFAULTS : FLOW_DEFAULTS)[type] || (kind === 'mindmap' ? MIND_DEFAULTS.branch : FLOW_DEFAULTS.process);
}
export function defaultEdgeColor() { return EDGE_DEFAULT; }

let prefixSeq = 0;
function nextPrefix() { prefixSeq += 1; return `dm${prefixSeq}`; }

function escXml(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeId(v) { return String(v || '').replace(/[^a-zA-Z0-9_-]/g, '_'); }

/** Distance from node centre to its boundary along unit vector (ux, uy). */
function boundaryDistance(size, type, ux, uy) {
  if (size.type === 'decision') {
    const denom = Math.abs(ux) / (size.w / 2) + Math.abs(uy) / (size.h / 2);
    return denom > 1e-6 ? 1 / denom : 0;
  }
  const tx = Math.abs(ux) > 1e-6 ? (size.w / 2) / Math.abs(ux) : Infinity;
  const ty = Math.abs(uy) > 1e-6 ? (size.h / 2) / Math.abs(uy) : Infinity;
  return Math.min(tx, ty);
}

function round2(n) { return Math.round(n * 100) / 100; }

function edgeGeometry(edge, byId, sizes, kind, reverse) {
  const a = byId.get(edge.from); const b = byId.get(edge.to);
  if (!a || !b) return null;
  const sa = sizes.get(a.id); const sb = sizes.get(b.id);
  const dx = b.x - a.x; const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return null;
  const ux = dx / len; const uy = dy / len;
  const da = boundaryDistance(sa, a.type, ux, uy) + 2;
  const db = boundaryDistance(sb, b.type, -ux, -uy) + (kind === 'mindmap' ? 2 : 9);
  let p1x = a.x + ux * Math.min(da, len / 2);
  let p1y = a.y + uy * Math.min(da, len / 2);
  let p2x = b.x - ux * Math.min(db, len / 2);
  let p2y = b.y - uy * Math.min(db, len / 2);

  let curve = kind === 'mindmap' ? 0.14 : 0;
  if (reverse) curve = 0.2;
  const mx = (p1x + p2x) / 2; const my = (p1y + p2y) / 2;
  const px = -uy; const py = ux;
  // A bidirectional pair automatically bulges to opposite sides because the
  // perpendicular flips with the direction of each edge.
  const cpx = mx + px * curve * len;
  const cpy = my + py * curve * len;
  const lx = 0.25 * p1x + 0.5 * cpx + 0.25 * p2x;
  const ly = 0.25 * p1y + 0.5 * cpy + 0.25 * p2y;

  // Shorten the arrow end so the marker tip touches the target boundary.
  let endX = p2x; let endY = p2y;
  if (curve) { endX -= ux * 1.5; endY -= uy * 1.5; }
  const d = curve
    ? `M ${round2(p1x)} ${round2(p1y)} Q ${round2(cpx)} ${round2(cpy)} ${round2(endX)} ${round2(endY)}`
    : `M ${round2(p1x)} ${round2(p1y)} L ${round2(endX)} ${round2(endY)}`;
  return { d, lx: round2(lx), ly: round2(ly), len };
}

function textBlock(node, size, fill) {
  const textFill = textColorOn(fill);
  const lines = size.lines && size.lines.length ? size.lines : [];
  const total = (lines.length - 1) * size.lineHeight;
  const startY = -total / 2;
  const tspans = lines.map((line, i) => `<tspan x="0" y="${round2(startY + i * size.lineHeight)}">${escXml(line)}</tspan>`).join('');
  return `<text class="diagram-node-label" text-anchor="middle" dominant-baseline="central" font-family="${FONT_STACK}" font-size="${size.fontSize}" font-weight="${size.weight}" fill="${textFill}" pointer-events="none">${tspans}</text>`;
}

/**
 * Build the scene markup (edges + nodes) for a graph.
 * opts: { prefix, interactive, selected: {type, id}|null, connectFrom, showLabels }
 */
export function buildScene(graph, kind, opts = {}) {
  const prefix = opts.prefix || nextPrefix();
  const interactive = !!opts.interactive;
  const byId = new Map((graph.nodes || []).map((n) => [n.id, n]));
  const sizes = makeSizeMap(graph, kind);
  const nodes = graph.nodes || [];
  const edges = (graph.edges || []).filter((e) => byId.has(e.from) && byId.has(e.to) && e.from !== e.to);
  const pairSet = new Set(edges.map((e) => `${e.from}\u0000${e.to}`));
  const colorSet = new Set([EDGE_DEFAULT]);
  for (const e of edges) colorSet.add(normalizeHex(e.color, EDGE_DEFAULT));
  const markerId = (color) => `arrow-${prefix}-${color.slice(1)}`;
  const defs = [...colorSet].map((color) => `<marker id="${markerId(color)}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto-start-reverse" markerUnits="userSpaceOnUse"><path d="M 0 0.7 L 9.6 5 L 0 9.3 z" fill="${color}"/></marker>`).join('');

  const selected = opts.selected || null;
  const selNode = selected && selected.type === 'node' ? selected.id : null;
  const selEdge = selected && selected.type === 'edge' ? selected.id : null;

  const edgesHtml = edges.map((e) => {
    const rev = pairSet.has(`${e.to}\u0000${e.from}`) ? { dir: String(e.from) < String(e.to) ? -1 : 1 } : null;
    const geom = edgeGeometry(e, byId, sizes, kind, rev);
    if (!geom) return '';
    const color = normalizeHex(e.color, EDGE_DEFAULT);
    const isSel = selEdge === e.id;
    const hit = interactive ? `<path class="diagram-edge-hit" data-edge-id="${escXml(e.id)}" d="${geom.d}" fill="none" stroke="transparent" stroke-width="18" stroke-linecap="round" pointer-events="stroke"/>` : '';
    const glow = isSel
      ? `<path d="${geom.d}" fill="none" stroke="${rgba('#ffffff', 0.22)}" stroke-width="9" stroke-linecap="round" pointer-events="none"/>`
      : '';
    const marker = kind === 'mindmap' ? '' : ` marker-end="url(#${markerId(color)})"`;
    const label = String(e.label || '').trim();
    let labelHtml = '';
    if (label) {
      const w = Math.min(280, Math.max(30, label.length * 6.7 + 20));
      labelHtml = `<g class="diagram-edge-label" pointer-events="none">
        <rect x="${round2(geom.lx - w / 2)}" y="${round2(geom.ly - 11)}" width="${round2(w)}" height="22" rx="11" fill="#0d1122" stroke="${rgba(color, 0.55)}" stroke-width="1"/>
        <text x="${round2(geom.lx)}" y="${round2(geom.ly + 0.5)}" text-anchor="middle" dominant-baseline="central" font-family="${FONT_STACK}" font-size="11.5" font-weight="600" fill="#dfe4ff">${escXml(label)}</text>
      </g>`;
    }
    return `<g class="diagram-edge${isSel ? ' selected' : ''}" data-edge-id="${escXml(e.id)}" ${interactive ? '' : `data-edge="${escXml(e.id)}"`}>
      ${glow}${hit}
      <path class="diagram-edge-line" d="${geom.d}" fill="none" stroke="${isSel ? '#ffffff' : color}" stroke-width="${isSel ? 2.8 : 2.2}" stroke-linecap="round"${marker} pointer-events="none"/>
      ${labelHtml}
    </g>`;
  }).join('');

  const nodesHtml = nodes.map((n) => {
    const s = sizes.get(n.id) || measureNode(n, kind);
    const fill = normalizeHex(n.color, defaultNodeColor(kind, n.type));
    const stroke = mixHex(fill, '#000000', 0.34);
    const x = Number.isFinite(n.x) ? n.x : 0; const y = Number.isFinite(n.y) ? n.y : 0;
    const w = s.w; const h = s.h;
    const isSel = selNode === n.id;
    const isFrom = opts.connectFrom && opts.connectFrom === n.id;
    let shape;
    if (kind === 'mindmap' && n.type === 'center') {
      shape = `<rect x="${round2(-w / 2 - 7)}" y="${round2(-h / 2 - 7)}" width="${w + 14}" height="${h + 14}" rx="${(s.rx || 30) + 7}" fill="none" stroke="${rgba(fill, 0.34)}" stroke-width="1.5" pointer-events="none"/>
        <rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${s.rx}" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`;
    } else if (n.type === 'decision' && kind === 'flowchart') {
      shape = `<polygon points="0,${-h / 2} ${w / 2},0 0,${h / 2} ${-w / 2},0" fill="${fill}" stroke="${stroke}" stroke-width="1.6" stroke-linejoin="round"/>`;
    } else {
      const rx = s.rx >= 900 ? h / 2 : Math.min(s.rx || 14, h / 2);
      shape = `<rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="1.6"/>`;
    }
    let rings = '';
    if (isFrom) {
      if (n.type === 'decision' && kind === 'flowchart') rings += `<polygon points="0,${-h / 2 - 7} ${w / 2 + 7},0 0,${h / 2 + 7} ${-w / 2 - 7},0" fill="none" stroke="#67e8f9" stroke-width="2.6" pointer-events="none"/>`;
      else rings += `<rect x="${-w / 2 - 6}" y="${-h / 2 - 6}" width="${w + 12}" height="${h + 12}" rx="${Math.min((s.rx >= 900 ? h / 2 : s.rx || 14) + 6, (h + 12) / 2)}" fill="none" stroke="#67e8f9" stroke-width="2.6" pointer-events="none"/>`;
    }
    if (isSel) {
      if (n.type === 'decision' && kind === 'flowchart') rings += `<polygon points="0,${-h / 2 - 8} ${w / 2 + 8},0 0,${h / 2 + 8} ${-w / 2 - 8},0" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-dasharray="6 5" pointer-events="none"/>`;
      else rings += `<rect x="${-w / 2 - 7}" y="${-h / 2 - 7}" width="${w + 14}" height="${h + 14}" rx="${Math.min((s.rx >= 900 ? h / 2 : s.rx || 14) + 7, (h + 14) / 2)}" fill="none" stroke="#ffffff" stroke-width="1.8" stroke-dasharray="6 5" pointer-events="none"/>`;
    }
    return `<g class="diagram-node-svg${interactive ? ' interactive' : ''}" data-node-id="${escXml(n.id)}" data-node-type="${escXml(n.type)}" transform="translate(${round2(x)} ${round2(y)})"${interactive ? ` style="cursor:${opts.connectFrom !== undefined && opts.connectFrom !== null ? 'crosshair' : 'grab'}"` : ''}>
      <title>${escXml(n.label)}</title>
      ${shape}${rings}${textBlock(n, s, fill)}
    </g>`;
  }).join('');

  let previewHtml = '';
  if (opts.preview) {
    const p = opts.preview;
    previewHtml = `<line x1="${round2(p.x1)}" y1="${round2(p.y1)}" x2="${round2(p.x2)}" y2="${round2(p.y2)}" stroke="#67e8f9" stroke-width="2.2" stroke-dasharray="7 5" stroke-linecap="round" pointer-events="none"/>`;
  }

  return { prefix, defs, body: `${edgesHtml}${previewHtml}${nodesHtml}`, sizes };
}

/**
 * Render a complete, standalone SVG document string.
 * opts: { padding=56, background=true, width='100%', height='100%', preserveAspectRatio='xMidYMid meet', prefix }
 */
export function exportSvg(graph, kind, opts = {}) {
  ensurePositions(graph, kind);
  const padding = opts.padding === undefined ? 56 : opts.padding;
  const bounds = computeBounds(graph, kind, 0);
  if (!bounds) return { svg: '', width: 0, height: 0 };
  const prefix = opts.prefix || nextPrefix();
  const { defs, body } = buildScene(graph, kind, { prefix, interactive: false });
  // Downloads carry the diagram title as a visible header (and as the SVG <title>),
  // so an exported file is self-describing. Thumbnails pass no title and stay compact.
  const title = String(opts.title || '').trim();
  const docTitle = title || (kind === 'mindmap' ? 'Mind map' : 'Flowchart');
  const titleFont = title ? 20 : 0;
  const titleBlock = title ? titleFont + 18 : 0;
  const vbX = round2(bounds.minX - padding); const vbY = round2(bounds.minY - padding - titleBlock);
  const w = Math.ceil(bounds.width + padding * 2); const h = Math.ceil(bounds.height + padding * 2 + titleBlock);
  const titleHtml = title
    ? `<text class="diagram-title" x="${round2(bounds.minX + bounds.width / 2)}" y="${round2(bounds.minY - padding - titleBlock + titleFont + 2)}" text-anchor="middle" font-family="${FONT_STACK}" font-size="${titleFont}" font-weight="700" fill="#f3f5ff" pointer-events="none">${escXml(title.length > 90 ? title.slice(0, 89) + '…' : title)}</text>`
    : '';
  const bg = opts.background === false ? '' : `
    <defs>
      <radialGradient id="bg-${prefix}" cx="50%" cy="0%" r="110%">
        <stop offset="0" stop-color="#1b2146"/><stop offset="0.55" stop-color="#0c1020"/><stop offset="1" stop-color="#080a14"/>
      </radialGradient>
      <pattern id="grid-${prefix}" width="32" height="32" patternUnits="userSpaceOnUse">
        <circle cx="1" cy="1" r="1" fill="#8fa0d6" opacity="0.12"/>
      </pattern>
    </defs>
    <rect x="${vbX}" y="${vbY}" width="${w}" height="${h}" fill="url(#bg-${prefix})"/>
    <rect x="${vbX}" y="${vbY}" width="${w}" height="${h}" fill="url(#grid-${prefix})"/>`;
  const widthAttr = opts.width || '100%';
  const heightAttr = opts.height || '100%';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${widthAttr}" height="${heightAttr}" viewBox="${vbX} ${vbY} ${w} ${h}" preserveAspectRatio="${opts.preserveAspectRatio || 'xMidYMid meet'}" role="img" aria-label="${escXml(docTitle)}">
    <title>${escXml(docTitle)}</title>
    ${bg}
    <defs>${defs}</defs>
    ${titleHtml}
    <g class="diagram-scene">${body}</g>
  </svg>`;
  return { svg, width: w, height: h };
}

/** Compact thumbnail SVG for cards and lists. */
export function thumbnailSvg(graph, kind) {
  return exportSvg(graph, kind, { padding: 30, background: false, width: '100%', height: '100%', prefix: nextPrefix() }).svg;
}
