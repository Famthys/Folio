const normals = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };
const sides = Object.keys(normals);
const portOffset = 8;
export const collapsedHeight = 46;

export function isCollapsed({ asset, card }) {
  return asset.type === 'chapter' ? !card.expanded : asset.type === 'workspace' && card.expanded === false;
}

export function anchor(view, side) {
  const { x, y, w, h, angle } = view.card;
  const height = isCollapsed(view) ? collapsedHeight : h;
  const theta = (angle || 0) * Math.PI / 180;
  const [dx, dy] = normals[side];
  const nx = dx * Math.cos(theta) - dy * Math.sin(theta);
  const ny = dx * Math.sin(theta) + dy * Math.cos(theta);
  const reach = (dx ? w : height) / 2 + portOffset;
  return { x: x + w / 2 + nx * reach, y: y + height / 2 + ny * reach, nx, ny };
}

export function curve(from, to) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const reach = Math.min(140, distance * .43);
  const a = { x: from.x + from.nx * reach, y: from.y + from.ny * reach };
  const b = { x: to.x + to.nx * reach, y: to.y + to.ny * reach };
  return {
    d: `M ${from.x} ${from.y} C ${a.x} ${a.y}, ${b.x} ${b.y}, ${to.x} ${to.y}`,
    x: (from.x + 3 * a.x + 3 * b.x + to.x) / 8,
    y: (from.y + 3 * a.y + 3 * b.y + to.y) / 8,
    from, to
  };
}

export function route(first, second, sourceSide, targetSide, usedFrom, usedTo) {
  let best;
  const starts = sides.map(side => [side, anchor(first, side)]);
  const ends = sides.map(side => [side, anchor(second, side)]);
  for (const [a, from] of starts) for (const [b, to] of ends) {
    const x = to.x - from.x, y = to.y - from.y;
    const distance = Math.hypot(x, y);
    const departure = x * from.nx + y * from.ny;
    const arrival = -(x * to.nx + y * to.ny);
    const penalty = Math.max(0, -departure) + Math.max(0, -arrival);
    const turn = Math.max(0, .28 - Math.min(departure, arrival) / Math.max(1, distance));
    const preferred = Number(Boolean(sourceSide && a !== sourceSide)) + Number(Boolean(targetSide && b !== targetSide));
    const shared = (usedFrom?.[a] || 0) + (usedTo?.[b] || 0);
    const score = distance + 2.2 * penalty + turn * 135 + preferred * 26 + Math.min(2, shared) * 75;
    if (!best || score < best.score) best = { score, from, to, fromSide: a, toSide: b };
  }
  return { ...curve(best.from, best.to), fromSide: best.fromSide, toSide: best.toSide };
}

export function arrowAt({ x, y, nx, ny }, scale) {
  const length = 8 / scale;
  const wing = 4 / scale;
  return `M ${x + nx * length - ny * wing} ${y + ny * length + nx * wing} L ${x} ${y} L ${x + nx * length + ny * wing} ${y + ny * length - nx * wing}`;
}

export function wireElement(layer, tag, className) {
  const element = document.createElementNS(layer.namespaceURI, tag);
  element.setAttribute('class', className);
  layer.append(element);
  return element;
}

export function connectionLayer() {
  const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  layer.classList.add('board-connections');
  return layer;
}

export function connectionPath(layer, className) {
  return wireElement(layer, 'path', className);
}
