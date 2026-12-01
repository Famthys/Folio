const sides = ['left', 'right'];
const portOffset = 8;

export function anchor(view, side) {
  const { x, y, w, h, angle } = view.card;
  const height = view.asset.type === 'chapter' && !view.card.expanded ? 40 : h;
  const theta = (angle || 0) * Math.PI / 180;
  const sign = side === 'right' ? 1 : -1;
  const nx = Math.cos(theta) * sign, ny = Math.sin(theta) * sign;
  const reach = w / 2 + portOffset;
  return { x: x + w / 2 + nx * reach, y: y + height / 2 + ny * reach, nx, ny };
}

export function curve(from, to) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const reach = Math.max(27, Math.min(175, distance * .46));
  return `M ${from.x} ${from.y} C ${from.x + from.nx * reach} ${from.y + from.ny * reach}, ${to.x + to.nx * reach} ${to.y + to.ny * reach}, ${to.x} ${to.y}`;
}

export function route(first, second, sourceSide, targetSide) {
  let best;
  for (const a of sourceSide ? [sourceSide] : sides) for (const b of targetSide ? [targetSide] : sides) {
    const from = anchor(first, a), to = anchor(second, b);
    const x = to.x - from.x, y = to.y - from.y;
    const distance = Math.hypot(x, y);
    const penalty = Math.max(0, -(x * from.nx + y * from.ny)) + Math.max(0, x * to.nx + y * to.ny);
    const score = distance + 2 * penalty;
    if (!best || score < best.score) best = { score, from, to };
  }
  return curve(best.from, best.to);
}

export function connectionLayer() {
  const layer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  layer.classList.add('board-connections');
  layer.setAttribute('aria-hidden', 'true');
  return layer;
}

export function connectionPath(layer, className) {
  const path = document.createElementNS(layer.namespaceURI, 'path');
  path.setAttribute('class', className);
  layer.append(path);
  return path;
}
