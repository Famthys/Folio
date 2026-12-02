import { button, el, empty, icon, kindIcon, uuid } from './ui.mjs';
import { mountContent, pointerDrag } from './content.mjs';
import { anchor, arrowAt, collapsedHeight, connectionLayer, connectionPath, curve, isCollapsed, route, wireElement } from './connections.mjs';
import { applyCardTypography } from './typography.mjs';

const limit = (value, min, max) => Math.max(min, Math.min(max, value));
const minZoom = .02;
const maxZoom = 12;
const minimumCardSize = [180, 116];
const imageCardBorders = 2;
const imageCardChrome = 43 + imageCardBorders;
const cardBodyControls = 'button,a[href],input,textarea,select,label,summary,audio,video,[contenteditable],.markdown,.chapter-reader,.design-readonly,.body-model canvas';
const defaults = {
  image: minimumCardSize, model: [445, 340], text: [376, 158], video: [525, 333], audio: [360, 154], pdf: [375, 442], deck: [510, 357],
  chapter: [470, 360], design: [650, 388], mind: [560, 335], link: [294, 180], file: [290, 179], workspace: [300, 130]
};

function imageAspect(ratio) {
  return Number.isFinite(ratio) && ratio > 0 ? limit(ratio, .35, 12) : null;
}

function imageCardSize(width, aspect) {
  return [width, imageCardChrome + (width - imageCardBorders) / aspect];
}

export function cardSize(asset) {
  const aspect = asset.type === 'image' && imageAspect(asset.imageAspect);
  return aspect ? imageCardSize(minimumCardSize[0], aspect) : defaults[asset.type] || defaults.file;
}

export function fileNameSuffix(asset) {
  if (!asset.url || !asset.ext || !['image', 'model', 'video', 'audio', 'pdf', 'deck', 'text', 'chapter'].includes(asset.type)) return '';
  const suffix = `.${asset.ext}`;
  return asset.name.length > suffix.length && asset.name.toLowerCase().endsWith(suffix.toLowerCase())
    ? asset.name.slice(-suffix.length) : '';
}

export function cardName(asset) {
  const suffix = fileNameSuffix(asset);
  return suffix ? asset.name.slice(0, -suffix.length) : asset.name;
}

function cardBounds(view) {
  const { x, y, w, h, angle } = view.card;
  const height = isCollapsed(view) ? collapsedHeight : h;
  const theta = angle * Math.PI / 180;
  const halfWidth = (Math.abs(Math.cos(theta)) * w + Math.abs(Math.sin(theta)) * height) / 2;
  const halfHeight = (Math.abs(Math.sin(theta)) * w + Math.abs(Math.cos(theta)) * height) / 2;
  return [x + w / 2 - halfWidth, y + height / 2 - halfHeight, x + w / 2 + halfWidth, y + height / 2 + halfHeight];
}

function combinedBounds(views) {
  const bounds = views.map(cardBounds);
  return [
    Math.min(...bounds.map(box => box[0])), Math.min(...bounds.map(box => box[1])),
    Math.max(...bounds.map(box => box[2])), Math.max(...bounds.map(box => box[3]))
  ];
}

function alignmentMatch(moving, targets, axis, scale) {
  const cross = 1 - axis;
  const anchors = box => [box[axis], (box[axis] + box[axis + 2]) / 2, box[axis + 2]];
  const values = anchors(moving);
  let best;
  for (const box of targets) {
    if ((Math.max(moving[cross], box[cross]) - Math.min(moving[cross + 2], box[cross + 2])) * scale > 220) continue;
    const candidates = anchors(box);
    for (let from = 0; from < values.length; from++) {
      for (let to = 0; to < candidates.length; to++) {
        if ((from === 1) !== (to === 1)) continue;
        const delta = candidates[to] - values[from];
        if (Math.abs(delta) * scale > 5 || (best && Math.abs(delta) >= Math.abs(best.delta))) continue;
        best = { delta, at: candidates[to], moving: [moving[cross], moving[cross + 2]], target: [box[cross], box[cross + 2]] };
      }
    }
  }
  return best;
}

function guideSpan([movingStart, movingEnd], [targetStart, targetEnd], edge) {
  const gapStart = Math.min(movingEnd, targetEnd);
  const gapEnd = Math.max(movingStart, targetStart);
  if (gapEnd - gapStart >= 7) return [gapStart + 2, gapEnd - 2];
  const before = Math.min(movingStart, targetStart) - 3;
  const after = Math.max(movingEnd, targetEnd) + 3;
  return before >= 9 ? [before - 9, before] : [after, Math.min(after + 9, edge)];
}

export class Board {
  constructor(host, project, options) {
    this.host = host;
    this.project = project;
    this.options = options;
    this.scope = options.scope;
    const canvas = this.canvas = this.scope?.canvas || project;
    canvas.groups ??= [];
    canvas.connections ??= [];
    this.camera = canvas.camera ? { ...canvas.camera } : { x: 0, y: 0, k: 1 };
    this.cards = new Map();
    this.frames = new Map();
    this.selection = new Set();
    this.boxSelected = false;
    this.zoomListeners = new Set();
    this.space = false;
    this.assets = new Map(project.assets.map(asset => [asset.id, asset]));
    this.world = el('div', { class: 'world' });
    this.connectionLayer = connectionLayer();
    this.world.append(this.connectionLayer);
    this.label = button('恢复实际大小', null, () => this.zoom(1), 'zoom-label');
    this.toolbar = el('div', { class: 'zoom-toolbar' },
      button('缩小画布', 'minus', () => this.zoomBy(-Math.log(1.18)), 'icon-button', true), this.label,
      button('放大画布', 'plus', () => this.zoomBy(Math.log(1.18)), 'icon-button', true),
      el('span', { class: 'toolbar-sep' }), button('适应画布', 'fit', () => this.fit(), 'icon-button', true));
    this.marquee = el('div', { class: 'marquee', hidden: '', 'aria-hidden': 'true' });
    this.guides = ['vertical', 'horizontal'].map(axis =>
      el('span', { class: `alignment-guide ${axis}`, hidden: '', 'aria-hidden': 'true' }));
    this.root = el('div', { class: 'canvas', tabindex: '-1', 'aria-label': '混合画布', onpointerdown: event => this.pointer(event),
      oncontextmenu: event => this.context(event), ondragover: event => this.dragFiles(event),
      ondragleave: event => { if (!this.root.contains(event.relatedTarget)) this.root.classList.remove('drag-files'); },
      ondrop: event => this.drop(event) }, this.guides, this.world, this.marquee, this.toolbar,
      this.scope && button('退出子工作区', 'close', options.commands.exit, 'icon-button workspace-exit', true));
    this.root.addEventListener('wheel', event => {
      if (event.ctrlKey) this.wheel(event);
    }, { capture: true, passive: false });
    this.root.addEventListener('wheel', event => {
      if (!event.ctrlKey) this.wheel(event);
    }, { passive: false });
    host.replaceChildren(this.root);
    for (const card of canvas.cards) {
      const asset = this.assets.get(card.asset);
      if (asset) this.mountCard(card, asset);
    }
    this.renderGroups();
    this.renderConnections();
    this.refreshEmpty();
    if (canvas.camera) this.transform();
    else {
      this.fit(false);
      canvas.camera = { ...this.camera };
    }
  }

  destroy() {
    this.cancelCardDrag?.();
    cancelAnimationFrame(this.connectionFrame);
    cancelAnimationFrame(this.cardDragFrame);
    if (this.wheelFrame) {
      cancelAnimationFrame(this.wheelFrame);
      this.canvas.camera = { ...this.camera };
      this.options.save();
    }
    for (const view of this.cards.values()) view.dispose();
    this.root.remove();
  }

  transform(record = false) {
    const { x, y, k } = this.camera;
    this.world.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${k})`;
    this.root.style.setProperty('--grid-pitch', `${limit(46 * k, 36, 82)}px`);
    this.root.style.setProperty('--grid-x', `${x}px`);
    this.root.style.setProperty('--grid-y', `${y}px`);
    const percent = k * 100;
    this.label.textContent = `${percent < 10 ? Number(percent.toFixed(1)) : Math.round(percent)}%`;
    if (this.lastScale !== k) {
      this.lastScale = k;
      for (const listener of this.zoomListeners) listener();
      this.updateConnections();
    }
    if (record) {
      this.canvas.camera = { ...this.camera };
      this.options.save();
    }
  }

  size() {
    return { x: this.root.clientWidth, y: this.root.clientHeight };
  }

  point(clientX, clientY) {
    const bounds = this.root.getBoundingClientRect();
    const { x, y, k } = this.camera;
    return { x: (clientX - bounds.left - x) / k, y: (clientY - bounds.top - y) / k };
  }

  center() {
    const bounds = this.root.getBoundingClientRect();
    return this.point(bounds.left + bounds.width * .42, bounds.top + bounds.height * .38);
  }

  zoom(scale, pivot, defer = false) {
    if (this.cardDragActive) return;
    const anchor = pivot || { x: this.root.clientWidth * .48, y: this.root.clientHeight * .48 };
    const { x, y, k } = this.camera;
    const next = limit(scale, minZoom, maxZoom);
    if (next === k) return;
    this.camera = { x: anchor.x - (anchor.x - x) * next / k, y: anchor.y - (anchor.y - y) * next / k, k: next };
    if (defer) this.scheduleWheelTransform();
    else this.transform(true);
  }

  zoomBy(step, pivot, defer = false) {
    const scale = this.camera.k;
    const range = step < 0 ? (scale - minZoom) / (.12 - minZoom) : (maxZoom - scale) / (maxZoom - 4);
    const speed = .3 + .7 * limit(range, 0, 1);
    this.zoom(scale * Math.exp(step * speed), pivot, defer);
  }

  fit(record = true) {
    const size = this.size();
    const cards = [...this.cards.values()];
    if (!cards.length) {
      this.camera = { x: Math.round(size.x * .11), y: Math.round(size.y * .15), k: 1 };
      this.transform(record);
      return;
    }
    const [minX, minY, maxX, maxY] = combinedBounds(cards);
    const width = maxX - minX;
    const height = maxY - minY;
    const left = Math.min(95, size.x * .068);
    const canReserve = this.options.reserve() && size.x > 1080;
    const top = Math.min(150, size.y * .172);
    const scale = limit(Math.min((size.x - left - (canReserve ? 335 : 42)) / width, (size.y - top - 52) / height, 1.12), minZoom, 1.12);
    this.camera = { x: Math.round(left - minX * scale), y: Math.round(top - minY * scale), k: scale };
    this.transform(record);
  }

  focusSelection() {
    const selected = this.selectedViews();
    if (!selected.length || this.cardDragActive || this.areaActive) return false;
    const [left, top, right, bottom] = combinedBounds(selected);
    const size = this.size();
    const k = limit(Math.min(size.x * .76 / (right - left), size.y * .76 / (bottom - top)), minZoom, maxZoom);
    this.camera = { x: (size.x - (left + right) * k) / 2, y: (size.y - (top + bottom) * k) / 2, k };
    this.transform(true);
    return true;
  }

  select(card, add = false) {
    this.selectConnection(null);
    this.boxSelected = false;
    if (!card) this.selection.clear();
    else if (add && this.selection.has(card.id)) this.selection.delete(card.id);
    else if (add) this.selection.add(card.id);
    else this.selection = new Set([card.id]);
    this.updateSelection();
  }

  selectAll() {
    if (this.areaActive || this.cardDragActive) return;
    this.selectConnection(null);
    this.boxSelected = false;
    this.selection = new Set(this.cards.keys());
    this.updateSelection();
    this.root.focus({ preventScroll: true });
  }

  updateSelection() {
    for (const [key, view] of this.cards) view.element.classList.toggle('selected', this.selection.has(key));
    for (const { group, frame } of this.frames.values()) frame.classList.toggle('selected', group.members.every(id => this.selection.has(id)));
  }

  selectedViews() {
    return [...this.selection].map(id => this.cards.get(id)).filter(Boolean);
  }

  connectionBetween(first, second) {
    return this.canvas.connections.find(wire =>
      (wire.from === first && wire.to === second) || (wire.to === first && wire.from === second));
  }

  selectConnection(id) {
    this.selectedConnection = id;
    for (const { wire, group } of this.connectionPaths || []) group.classList.toggle('is-selected', wire.id === id);
    if (!id) return;
    this.selection.clear();
    this.boxSelected = false;
    this.updateSelection();
  }

  connect(first, second, fromSide, toSide) {
    if (!first || !second || first === second || this.connectionBetween(first, second)) return;
    const wire = { id: uuid(), from: first, to: second };
    if (fromSide) wire.fromSide = fromSide;
    if (toSide) wire.toSide = toSide;
    const done = this.options.track('连接卡片', [['connections', wire.id]]);
    this.canvas.connections.push(wire);
    this.renderConnections();
    done();
  }

  removeConnection(wire) {
    const done = this.options.track('移除连线', [['connections', wire.id]]);
    this.canvas.connections = this.canvas.connections.filter(item => item.id !== wire.id);
    this.renderConnections();
    done();
  }

  renderConnections() {
    this.connectionLayer.replaceChildren();
    this.connectionPaths = this.canvas.connections.flatMap(wire => {
      if (!this.cards.has(wire.from) || !this.cards.has(wire.to)) return [];
      const group = wireElement(this.connectionLayer, 'g', 'wire-interaction');
      group.dataset.wire = wire.id;
      group.setAttribute('tabindex', '0');
      group.setAttribute('role', 'button');
      group.setAttribute('aria-label', wire.label || `连接 ${cardName(this.cards.get(wire.from).asset)} 和 ${cardName(this.cards.get(wire.to).asset)}`);
      group.classList.toggle('is-dashed', wire.style === 'dashed');
      group.classList.toggle('is-selected', wire.id === this.selectedConnection);
      const path = connectionPath(group, 'card-wire');
      path.dataset.connection = wire.id;
      const hit = connectionPath(group, 'wire-hit');
      const arrow = wire.direction && wire.direction !== 'none' ? connectionPath(group, 'wire-arrow') : null;
      const startDot = wireElement(group, 'circle', 'wire-endpoint');
      const endDot = wireElement(group, 'circle', 'wire-endpoint');
      const label = wire.label && wireElement(group, 'g', 'wire-caption');
      if (label) {
        const badge = wireElement(label, 'rect', 'wire-caption-bg');
        const text = wireElement(label, 'text', 'wire-caption-text');
        text.textContent = wire.label;
        text.setAttribute('text-anchor', 'middle');
        text.setAttribute('dominant-baseline', 'central');
        const width = text.getComputedTextLength() + 14;
        badge.setAttribute('x', -width / 2);
        badge.setAttribute('y', -10);
        badge.setAttribute('width', width);
        badge.setAttribute('height', 20);
        badge.setAttribute('rx', 5);
      }
      group.addEventListener('click', () => {
        this.selectConnection(wire.id);
        group.focus({ preventScroll: true });
      });
      group.addEventListener('dblclick', () => this.options.commands.editConnection(wire));
      group.addEventListener('keydown', event => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          this.options.commands.editConnection(wire);
        } else if (event.key === 'Delete' || (event.key.toLowerCase() === 'x' && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey)) {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat && !event.isComposing) this.options.commands.deleteConnection(wire);
        }
      });
      return [{ wire, group, path, hit, arrow, startDot, endDot, label }];
    });
    if (!this.connectionPaths.some(({ wire }) => wire.id === this.selectedConnection)) this.selectedConnection = null;
    this.updateConnections();
  }

  updateConnections() {
    const k = this.camera.k;
    this.connectionSides = new Map();
    this.connectionLayer.classList.toggle('wire-overview', k < .38);
    for (const { wire, path, hit, arrow, startDot, endDot, label } of this.connectionPaths || []) {
      const from = this.cards.get(wire.from), to = this.cards.get(wire.to);
      if (!from || !to) continue;
      const fromSides = this.connectionSides.get(wire.from) || {};
      const toSides = this.connectionSides.get(wire.to) || {};
      const geometry = route(from, to, wire.fromSide, wire.toSide, fromSides, toSides);
      fromSides[geometry.fromSide] = (fromSides[geometry.fromSide] || 0) + 1;
      toSides[geometry.toSide] = (toSides[geometry.toSide] || 0) + 1;
      this.connectionSides.set(wire.from, fromSides);
      this.connectionSides.set(wire.to, toSides);
      path.setAttribute('d', geometry.d);
      hit.setAttribute('d', geometry.d);
      if (label) label.setAttribute('transform', `translate(${geometry.x} ${geometry.y}) scale(${1 / Math.max(k, .38)})`);
      for (const [dot, point, directed] of [
        [startDot, geometry.from, ['backward', 'both'].includes(wire.direction)],
        [endDot, geometry.to, ['forward', 'both'].includes(wire.direction)]
      ]) {
        dot.setAttribute('cx', point.x);
        dot.setAttribute('cy', point.y);
        dot.setAttribute('r', directed ? 0 : 2.05 / k);
      }
      if (arrow) {
        const atStart = ['backward', 'both'].includes(wire.direction) ? arrowAt(geometry.from, k) : '';
        const atEnd = ['forward', 'both'].includes(wire.direction) ? arrowAt(geometry.to, k) : '';
        arrow.setAttribute('d', `${atStart} ${atEnd}`);
      }
    }
  }

  dragConnection(event, view, side) {
    if (event.button !== 0 || this.space) return;
    event.preventDefault();
    event.stopPropagation();
    const line = connectionPath(this.connectionLayer, 'card-wire is-preview');
    let target;
    let targetSide;
    this.root.classList.add('connecting');
    const locate = pointer => {
      const hit = document.elementFromPoint(pointer.clientX, pointer.clientY);
      const card = hit?.closest('[data-card]');
      const next = card && card !== view.element ? this.cards.get(card.dataset.card) : undefined;
      if (next !== target) {
        target?.element.classList.remove('connection-target');
        target = next;
        target?.element.classList.add('connection-target');
      }
      targetSide = hit?.closest('.card-connect')?.dataset.side;
    };
    pointerDrag(event, this.root, (_dx, _dy, move) => {
      locate(move);
      if (target) line.setAttribute('d', route(view, target, side, targetSide,
        this.connectionSides.get(view.card.id), this.connectionSides.get(target.card.id)).d);
      else {
        const { x, y } = this.point(move.clientX, move.clientY);
        line.setAttribute('d', curve(anchor(view, side), { x, y, nx: 0, ny: 0 }).d);
      }
    }, end => {
      if (end.type === 'pointerup') locate(end);
      this.root.classList.remove('connecting');
      target?.element.classList.remove('connection-target');
      line.remove();
      if (end.type === 'pointerup' && target) {
        const existing = this.connectionBetween(view.card.id, target.card.id);
        if (existing) this.selectConnection(existing.id);
        else this.connect(view.card.id, target.card.id, side, targetSide);
      }
    });
  }

  groupMatchesSelection(group) {
    return group && group.members.length === this.selection.size && group.members.every(id => this.selection.has(id));
  }

  createGroup(name, members, border) {
    const selected = new Set(members.filter(id => this.cards.has(id)));
    if (selected.size < 2) return;
    const done = this.options.track('新建分组', [['groups']]);
    this.canvas.groups = this.canvas.groups.map(group => ({ ...group, members: group.members.filter(id => !selected.has(id)) }))
      .filter(group => group.members.length >= 2);
    this.canvas.groups.push({ id: uuid(), name, members: [...selected], border });
    this.selection = selected;
    this.renderGroups();
    done();
  }

  ungroup(group) {
    const done = this.options.track('取消分组', [['groups']]);
    this.canvas.groups = this.canvas.groups.filter(item => item.id !== group.id);
    this.renderGroups();
    done();
  }

  renderGroups() {
    for (const { frame } of this.frames.values()) frame.remove();
    this.frames.clear();
    for (const group of this.canvas.groups) {
      const title = el('button', { type: 'button', class: 'group-title', 'aria-label': `选择分组 ${group.name}`, title: '拖动分组',
        onpointerdown: event => this.moveGroup(event, group), onclick: event => {
          if (!event.detail) this.selectGroup(group, event.ctrlKey || event.shiftKey);
        } }, group.name);
      const frame = el('div', { class: 'board-group', data: { group: group.id } }, title);
      const { style, color, width } = group.border || {};
      if (['solid', 'dashed', 'dotted'].includes(style)) frame.style.setProperty('--group-border-style', style);
      if (/^#[0-9a-f]{6}$/i.test(color || '')) frame.style.setProperty('--group-border-color', color);
      if ([1, 2, 3].includes(width)) frame.style.setProperty('--group-border-width', `${width}px`);
      this.frames.set(group.id, { group, frame });
      this.world.prepend(frame);
    }
    this.updateGroups();
    this.updateSelection();
  }

  updateGroups() {
    for (const { group, frame } of this.frames.values()) {
      const bounds = group.members.map(id => this.cards.get(id)).filter(Boolean).map(cardBounds);
      if (!bounds.length) { frame.hidden = true; continue; }
      const left = Math.min(...bounds.map(box => box[0])) - 13;
      const top = Math.min(...bounds.map(box => box[1])) - 20;
      const right = Math.max(...bounds.map(box => box[2])) + 13;
      const bottom = Math.max(...bounds.map(box => box[3])) + 13;
      frame.style.transform = `translate(${left}px, ${top}px)`;
      frame.style.width = `${right - left}px`;
      frame.style.height = `${bottom - top}px`;
    }
  }

  selectGroup(group, add = false) {
    this.selectConnection(null);
    this.boxSelected = false;
    this.selection = new Set([...(add ? this.selection : []), ...group.members]);
    this.updateSelection();
  }

  moveGroup(event, group) {
    if (event.button !== 0 || this.space) return;
    event.preventDefault();
    event.stopPropagation();
    this.selectGroup(group, event.ctrlKey || event.shiftKey);
    this.dragCards(event, group.members.map(id => this.cards.get(id)).filter(Boolean), '移动分组');
  }

  addAsset(asset, point = this.center(), action = '添加卡片') {
    return this.addAssets([{ asset, point }], action)[0];
  }

  addAssets(assets, action) {
    const maxZ = this.topLayer();
    const entries = assets.map(({ asset, point }, index) => {
      const [w, h] = cardSize(asset);
      const card = { id: uuid(), asset: asset.id, x: Math.round(point.x), y: Math.round(point.y), w, h, angle: 0, z: maxZ + index + 1 };
      return { asset, card };
    });
    // A board can be detached while a picker is open, so use the shared data to find existing assets.
    const knownAssets = new Set(this.project.assets.map(asset => asset.id));
    const newAssets = new Map(entries.filter(({ asset }) => !knownAssets.has(asset.id)).map(({ asset }) => [asset.id, asset]));
    const done = this.options.track(action, [...[...newAssets.keys()].map(id => ['assets', id]), ...entries.map(({ card }) => ['cards', card.id])]);
    for (const asset of newAssets.values()) {
      this.assets.set(asset.id, asset);
      this.project.assets.push(asset);
    }
    const views = [];
    for (const { asset, card } of entries) {
      this.canvas.cards.push(card);
      if (this.root.isConnected) {
        this.mountCard(card, asset);
        views.push(this.cards.get(card.id));
      }
    }
    if (views.length) {
      this.select(views.at(-1).card);
      this.refreshEmpty();
    }
    done();
    return views;
  }

  removeCards(ids) {
    const selected = new Set(ids.filter(id => this.cards.has(id)));
    if (!selected.size) return 0;
    const grouped = this.canvas.groups.some(group => group.members.some(id => selected.has(id)));
    const connected = wire => selected.has(wire.from) || selected.has(wire.to);
    const hasWires = this.canvas.connections.some(connected);
    const cardPaths = this.canvas.cards.filter(card => selected.has(card.id)).reverse().map(card => ['cards', card.id]);
    const done = this.options.track(selected.size === 1 ? '删除卡片' : `删除 ${selected.size} 张卡片`, [
      ...cardPaths, ...(grouped ? [['groups']] : []),
      ...(hasWires ? [['connections']] : [])]);
    for (const id of selected) {
      this.unmount(this.cards.get(id));
      this.selection.delete(id);
    }
    this.boxSelected = this.boxSelected && this.selection.size >= 2;
    this.canvas.cards = this.canvas.cards.filter(card => !selected.has(card.id));
    if (hasWires) {
      this.canvas.connections = this.canvas.connections.filter(wire => !connected(wire));
      this.renderConnections();
    }
    if (grouped) {
      for (const group of this.canvas.groups) group.members = group.members.filter(id => !selected.has(id));
      this.canvas.groups = this.canvas.groups.filter(group => group.members.length >= 2);
      this.renderGroups();
    }
    this.refreshEmpty();
    done();
    return selected.size;
  }

  refreshEmpty() {
    this.empty?.remove();
    if (this.cards.size) return;
    const where = () => this.center();
    this.empty = el('div', { class: 'empty-board' }, empty('board', '空白画布', '拖入文件，或在画布上右键添加内容',
      button('导入文件', 'upload', () => this.options.commands.pick(where()), 'button primary')));
    this.root.append(this.empty);
  }

  topLayer() {
    return Math.max(0, ...this.canvas.cards.map(card => card.z || 0));
  }

  raise(view) {
    const top = this.topLayer();
    if (view.card.z >= top) return;
    view.card.z = top + 1;
    view.element.style.zIndex = view.card.z;
    this.options.save();
  }

  update(view) {
    const { x, y, w, h, angle } = view.card;
    const collapsed = isCollapsed(view);
    view.element.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${angle}deg)`;
    view.element.style.width = `${w}px`;
    view.element.style.height = `${collapsed ? collapsedHeight : h}px`;
    view.element.classList.toggle('card-collapsed', collapsed);
    view.handle.hidden = collapsed;
    applyCardTypography(view.element, view.card, view.asset);
    if (this.connectionPaths?.length && !this.connectionFrame) {
      this.connectionFrame = requestAnimationFrame(() => {
        this.connectionFrame = undefined;
        this.updateConnections();
      });
    }
  }

  syncHistory(patches) {
    const roots = new Set(patches.map(patch => patch.path[0]));
    const structure = patches.some(({ path }) => path[0] === 'cards' || (path[0] === 'assets' && !['text', 'profile'].includes(path[2])));
    if (structure) {
      this.assets = new Map(this.project.assets.map(asset => [asset.id, asset]));
      const wanted = new Set(this.canvas.cards.map(card => card.id));
      for (const [id, view] of this.cards) if (!wanted.has(id)) this.unmount(view);
      for (const card of this.canvas.cards) {
        const asset = this.assets.get(card.asset);
        if (!asset) continue;
        const view = this.cards.get(card.id);
        if (!view || view.renderedType !== asset.type) {
          if (view) this.unmount(view);
          this.mountCard(card, asset);
          continue;
        }
        view.card = card;
        view.asset = asset;
        view.element.style.zIndex = card.z;
        this.syncTitle(view);
        this.syncCollapseButton(view);
        this.update(view);
        if (view.contentKey !== this.contentKey(view) || patches.some(({ path }) => path[0] === 'assets' && path[1] === asset.id && path[2] === 'nodes')) this.remount(view);
      }
      this.cards = new Map(this.canvas.cards.filter(card => this.cards.has(card.id)).map(card => [card.id, this.cards.get(card.id)]));
      this.selection = new Set([...this.selection].filter(id => this.cards.has(id)));
      this.refreshEmpty();
    }
    if (roots.has('groups')) this.renderGroups();
    else if (structure) { this.updateGroups(); this.updateSelection(); }
    if (structure || roots.has('connections')) this.renderConnections();
  }

  unmount(view) {
    view.dispose();
    view.element.remove();
    this.cards.delete(view.card.id);
  }

  contentKey(view) {
    return [view.asset.type, view.card.mode, view.card.expanded, view.asset.photo?.url, view.asset.synopsis].join('|');
  }

  syncCollapseButton(view) {
    if (!view.collapseToggle) return;
    const collapsed = isCollapsed(view);
    const part = view.asset.type === 'workspace' ? '梗概' : '正文';
    view.collapseToggle.setAttribute('aria-expanded', String(!collapsed));
    view.collapseToggle.title = (collapsed ? '展开' : '折叠') + part;
    view.collapseToggle.setAttribute('aria-label', view.collapseToggle.title);
  }

  syncTitle(view) {
    const name = cardName(view.asset);
    view.title.textContent = name;
    view.title.title = name;
    view.element.setAttribute('aria-label', name);
  }

  remount(view) {
    view.dispose?.();
    view.body.replaceChildren();
    this.syncTitle(view);
    view.contentKey = this.contentKey(view);
    if (isCollapsed(view)) {
      view.dispose = () => {};
      return;
    }
    view.dispose = mountContent(view.body, view.asset, view.card, {
      save: this.options.save, modal: this.options.modal, getScale: () => this.camera.k,
      onZoom: listener => { this.zoomListeners.add(listener); return () => this.zoomListeners.delete(listener); },
      onImageLoad: ratio => { view.imageAspect = imageAspect(ratio); },
      confirmRemoval: this.options.confirmRemoval,
      track: this.options.track, separate: this.options.separate, getAsset: this.options.getAsset,
      choosePhoto: files => this.options.commands.photo(this.project, files), syncAsset: this.options.syncAsset, syncContent: this.options.syncContent,
      openFocus: () => this.options.commands.focus(view)
    });
    if (view.asset.type === 'chapter' && view.chapterScroll) view.body.querySelector('textarea').scrollTop = view.chapterScroll;
  }

  toggleCard(view) {
    const collapsed = isCollapsed(view);
    const kind = view.asset.type === 'workspace' ? '子工作区卡片' : '章节';
    const done = this.options.track((collapsed ? '展开' : '折叠') + kind, [['cards', view.card.id, 'expanded']]);
    view.chapterScroll = view.body.querySelector('textarea')?.scrollTop ?? view.chapterScroll;
    view.card.expanded = collapsed;
    this.syncCollapseButton(view);
    this.update(view);
    this.remount(view);
    this.updateGroups();
    done();
  }

  changeTextType(asset, type) {
    const matching = [...this.cards.values()].filter(view => view.asset === asset);
    const done = this.options.track('转换文本类型', [['assets', asset.id, 'type'], ...matching.map(view => ['cards', view.card.id])]);
    asset.type = type;
    for (const view of matching) {
      view.dispose();
      view.element.remove();
      view.card.h = Math.max(view.card.h, defaults[type][1]);
      if (type === 'chapter') view.card.expanded = false;
      else delete view.card.expanded;
      this.mountCard(view.card, asset);
    }
    this.updateGroups();
    this.updateSelection();
    done();
  }

  editTitle(view) {
    const { title, asset } = view;
    const editor = el('input', { class: 'card-title-input', value: cardName(asset), maxlength: 120, 'aria-label': '卡片名称' });
    let finished = false;
    const finish = accept => {
      if (finished) return;
      finished = true;
      if (!editor.isConnected) return;
      editor.replaceWith(title);
      if (accept) this.options.commands.rename(view, editor.value);
    };
    editor.addEventListener('pointerdown', event => event.stopPropagation());
    editor.addEventListener('blur', () => finish(true));
    editor.addEventListener('keydown', event => {
      if (event.isComposing || !['Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key === 'Enter');
      title.focus({ preventScroll: true });
    });
    title.replaceWith(editor);
    editor.focus();
    editor.select();
  }

  mountCard(card, asset) {
    const title = el('button', { type: 'button', class: 'card-title', onclick: event => {
      if (!event.detail) this.editTitle(view);
    } });
    const body = el('div', { class: `card-body body-${asset.type}` });
    const view = { card, asset, body, title, renderedType: asset.type };
    if (['chapter', 'workspace'].includes(asset.type)) {
      view.collapseToggle = button('', 'right', () => this.toggleCard(view), 'icon-button card-fold-toggle', true);
      this.syncCollapseButton(view);
    }
    const actions = el('div', { class: 'card-actions' },
      view.collapseToggle,
      el('span', { class: 'drag-cue', title: '拖动卡片' }, icon('grip', 15)),
      button('卡片操作', 'more', event => {
        const bounds = event.currentTarget.getBoundingClientRect();
        this.options.commands.menu({ clientX: bounds.left, clientY: bounds.bottom + 4 }, view, this.center());
      }, 'icon-button', true));
    const header = el('div', { class: 'card-header', tabindex: '0', title: asset.type === 'workspace' ? '双击或按 Enter 进入子工作区' : '双击或按 Enter 全画布查看',
      onpointerdown: event => this.moveCard(event, view), onkeydown: event => {
        if (event.target !== header || event.key !== 'Enter') return;
        event.preventDefault();
        this.options.commands.focus(view);
      } },
      icon(kindIcon[asset.type] || 'map', 16), title, actions);
    const handle = el('div', { class: 'resize-handle', title: '拖动调整大小', 'aria-hidden': 'true',
      onpointerdown: event => this.resizeCard(event, view) });
    view.header = header;
    view.handle = handle;
    view.element = el('article', { class: `board-card card-${asset.type}`, data: { card: card.id, kind: asset.type },
      ondblclick: event => {
        if (event.target.closest('input,textarea,select,button,a,audio,[contenteditable],.resize-handle')) return;
        if (event.target.matches('video') && event.target.getBoundingClientRect().bottom - event.clientY < 58 * this.camera.k) return;
        this.options.commands.focus(view);
      },
      onpointerdown: event => {
        if (event.button !== 0 || this.space || event.target.closest('.card-header,.resize-handle')) return;
        const target = event.target;
        if (!body.contains(target)) return;
        const scrollbar = target.matches('.map-scroll,.document-stage') &&
          (event.offsetX >= target.clientWidth || event.offsetY >= target.clientHeight);
        if (scrollbar || target.closest(cardBodyControls)) this.select(card, event.ctrlKey || event.shiftKey);
        else this.moveCard(event, view, body);
      } }, header, body, handle, ['left', 'right'].map(side => el('button', { type: 'button',
        class: 'card-connect', tabindex: '-1', data: { side }, 'aria-label': side === 'left' ? '从左侧拖出连线' : '从右侧拖出连线',
        onpointerdown: event => this.dragConnection(event, view, side) })));
    view.element.style.zIndex = card.z;
    view.element.addEventListener('pointerdown', event => {
      if (event.button === 0 && !this.space && !this.cardDragActive) this.raise(view);
    }, { capture: true });
    this.cards.set(card.id, view);
    this.update(view);
    this.world.append(view.element);
    this.remount(view);
  }

  moveCard(event, view, capture = view.header) {
    const title = event.target.closest('.card-title');
    if (event.button !== 0 || this.space || (event.target.closest('button') && !title)) return;
    if (capture === view.header) event.preventDefault();
    event.stopPropagation();
    const multiple = event.ctrlKey || event.shiftKey;
    if (multiple || !this.selection.has(view.card.id)) this.select(view.card, multiple);
    const selected = this.selection.has(view.card.id) ? this.selectedViews() : [];
    const rename = title && !multiple ? up => {
      if (title.contains(document.elementFromPoint(up.clientX, up.clientY))) this.editTitle(view);
    } : null;
    this.dragCards(event, selected, '移动卡片', capture, rename);
  }

  dragCards(event, views, label, capture = this.root, onTap) {
    if (!views.length || this.cardDragActive) return;
    const origins = views.map(item => ({ item, x: item.card.x, y: item.card.y }));
    const paths = views.flatMap(view => ['x', 'y'].map(field => ['cards', view.card.id, field]));
    const originBounds = combinedBounds(views);
    const dragged = new Set(views);
    const targets = [...this.cards.values()].filter(view => !dragged.has(view)).map(cardBounds);
    const { x: startX, y: startY, k } = this.camera;
    const bounds = this.root.getBoundingClientRect();
    const edge = 44;
    const edgeSpeed = (position, start, end) =>
      limit((start + edge - position) / edge, 0, 1) - limit((position - end + edge) / edge, 0, 1);
    let dx = 0, dy = 0, speedX = 0, speedY = 0, lastFrame = 0;
    let freeMove = event.altKey;
    let done;
    this.cardDragActive = true;
    const moveCards = () => {
      const xOffset = (dx + startX - this.camera.x) / k;
      const yOffset = (dy + startY - this.camera.y) / k;
      const movingBounds = originBounds.map((value, index) => value + (index % 2 ? yOffset : xOffset));
      const horizontalPosition = freeMove ? null : alignmentMatch(movingBounds, targets, 0, k);
      const verticalPosition = freeMove ? null : alignmentMatch(movingBounds, targets, 1, k);
      this.showAlignment([horizontalPosition, verticalPosition], bounds);
      for (const { item, x, y } of origins) {
        item.card.x = Math.round((x + xOffset + (horizontalPosition?.delta || 0)) * 100) / 100;
        item.card.y = Math.round((y + yOffset + (verticalPosition?.delta || 0)) * 100) / 100;
        this.update(item);
      }
      if (this.frames.size) this.updateGroups();
    };
    const drawDrag = time => {
      this.cardDragFrame = 0;
      if (speedX || speedY) {
        const elapsed = lastFrame ? Math.min(time - lastFrame, 32) : 16;
        lastFrame = time;
        this.camera.x += speedX * elapsed * .65;
        this.camera.y += speedY * elapsed * .65;
        this.transform();
        this.cardDragFrame = requestAnimationFrame(drawDrag);
      } else lastFrame = 0;
      moveCards();
    };
    this.cancelCardDrag = pointerDrag(event, capture, (nextX, nextY, move) => {
      if (!done) {
        if (Math.hypot(nextX, nextY) < 3) return;
        done = this.options.track(label, paths, { lock: true });
        for (const item of views) item.element.classList.add('moving');
      }
      dx = nextX;
      dy = nextY;
      freeMove = move.altKey;
      speedX = edgeSpeed(move.clientX, bounds.left, bounds.right);
      speedY = edgeSpeed(move.clientY, bounds.top, bounds.bottom);
      this.cardDragFrame ||= requestAnimationFrame(drawDrag);
    }, eventDone => {
      this.cancelCardDrag = undefined;
      this.cardDragActive = false;
      cancelAnimationFrame(this.cardDragFrame);
      this.cardDragFrame = 0;
      if (done && eventDone.type === 'pointerup') {
        dx = eventDone.clientX - event.clientX;
        dy = eventDone.clientY - event.clientY;
        freeMove = eventDone.altKey;
        moveCards();
      }
      this.showAlignment([]);
      for (const item of views) item.element.classList.remove('moving');
      if (!done) {
        if (eventDone.type === 'pointerup') onTap?.(eventDone);
        return;
      }
      const cancel = eventDone.type !== 'pointerup';
      done({ cancel });
      if (cancel) this.syncHistory(paths.map(path => ({ path })));
      if (this.camera.x !== startX || this.camera.y !== startY) this.transform(true);
    }, { captureAfter: capture.classList.contains('card-body') ? 3 : 0 });
  }

  showAlignment(matches, viewport) {
    const { x, y, k } = this.camera;
    for (let axis = 0; axis < this.guides.length; axis++) {
      const guide = this.guides[axis];
      const match = matches[axis];
      if (!match) { guide.hidden = true; continue; }
      const at = match.at * k + (axis ? y : x);
      const crossOffset = axis ? x : y;
      const crossSnap = matches[1 - axis]?.delta || 0;
      const moving = match.moving.map(value => (value + crossSnap) * k + crossOffset);
      const target = match.target.map(value => value * k + crossOffset);
      const extent = axis ? viewport.width : viewport.height;
      const gap = guideSpan(moving, target, extent);
      const start = Math.max(0, gap[0]);
      const span = Math.min(extent, gap[1]) - start;
      guide.hidden = span < 3;
      if (guide.hidden) continue;
      guide.classList.toggle('is-short', span < 13);
      Object.assign(guide.style, axis
        ? { top: `${Math.round(at)}px`, left: `${start}px`, width: `${span}px` }
        : { left: `${Math.round(at)}px`, top: `${start}px`, height: `${span}px` });
    }
  }

  resizeCard(event, view) {
    if (event.button !== 0 || this.space) return;
    event.preventDefault();
    event.stopPropagation();
    this.select(view.card);
    const { w, h, angle, x, y } = view.card;
    const theta = angle * Math.PI / 180;
    const cos = Math.cos(theta), sin = Math.sin(theta), k = this.camera.k;
    const aspect = view.asset.type === 'image' &&
      (imageAspect(view.asset.imageAspect) || view.imageAspect || imageAspect((w - imageCardBorders) / (h - imageCardChrome)));
    let done;
    pointerDrag(event, this.root, (dx, dy, move) => {
      if (!done) {
        if (Math.hypot(dx, dy) < 3) return;
        done = this.options.track('调整卡片大小', ['x', 'y', 'w', 'h'].map(field => ['cards', view.card.id, field]), { lock: true });
      }
      const minHeight = view.asset.type === 'design' ? 235 : view.asset.type === 'mind' ? 200 : minimumCardSize[1];
      const minWidth = view.asset.type === 'design' ? 360 : minimumCardSize[0];
      const localX = (dx * cos + dy * sin) / k;
      const localY = (-dx * sin + dy * cos) / k;
      if (aspect) {
        const slope = 1 / aspect;
        const delta = (localX + slope * localY) / (1 + slope * slope);
        [view.card.w, view.card.h] = imageCardSize(Math.max(minWidth, Math.round(w + delta)), aspect);
      } else {
        view.card.w = Math.max(minWidth, Math.round(w + localX));
        view.card.h = move.shiftKey ? Math.max(minHeight, Math.round(h * view.card.w / w)) : Math.max(minHeight, Math.round(h + localY));
      }
      const halfWidth = (view.card.w - w) / 2, halfHeight = (view.card.h - h) / 2;
      view.card.x = Math.round(x + halfWidth * cos - halfHeight * sin - halfWidth);
      view.card.y = Math.round(y + halfWidth * sin + halfHeight * cos - halfHeight);
      this.update(view);
      if (this.frames.size) this.updateGroups();
    }, eventDone => {
      if (!done) return;
      const cancel = eventDone.type !== 'pointerup';
      done({ cancel });
      if (cancel) this.syncHistory([{ path: ['cards', view.card.id] }]);
    });
  }

  pointer(event) {
    const blank = event.target === this.root || event.target === this.world;
    if (event.target.closest('.zoom-toolbar')) return;
    if (event.button === 0 && blank && !this.space) { this.selectArea(event); return; }
    if (event.button !== 1 && !(event.button === 0 && this.space)) return;
    event.preventDefault();
    const { x, y } = this.camera;
    this.root.classList.add('panning');
    pointerDrag(event, this.root, (dx, dy) => {
      this.camera.x = x + dx;
      this.camera.y = y + dy;
      this.transform();
    }, () => {
      this.root.classList.remove('panning');
      this.transform(true);
    });
  }

  selectArea(event) {
    event.preventDefault();
    this.root.focus({ preventScroll: true });
    this.selectConnection(null);
    const bounds = this.root.getBoundingClientRect();
    const startX = event.clientX - bounds.left;
    const startY = event.clientY - bounds.top;
    const { x, y, k } = this.camera;
    const previous = new Set(this.selection);
    const previousBox = this.boxSelected;
    const initial = event.shiftKey || event.ctrlKey ? previous : new Set();
    const targets = [...this.cards.values()].map(view => [view.card.id, cardBounds(view)]);
    let moved = false;
    this.areaActive = true;
    pointerDrag(event, this.root, (dx, dy) => {
      if (!moved && Math.hypot(dx, dy) < 4) return;
      moved = true;
      const left = startX + Math.min(dx, 0), top = startY + Math.min(dy, 0);
      const width = Math.abs(dx), height = Math.abs(dy);
      Object.assign(this.marquee.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
      this.marquee.hidden = false;
      const rectangle = [(left - x) / k, (top - y) / k, (left + width - x) / k, (top + height - y) / k];
      this.selection = new Set(initial);
      for (const [id, [minX, minY, maxX, maxY]] of targets) {
        if (minX <= rectangle[2] && maxX >= rectangle[0] && minY <= rectangle[3] && maxY >= rectangle[1]) this.selection.add(id);
      }
      this.updateSelection();
    }, done => {
      this.areaActive = false;
      this.marquee.hidden = true;
      if (done.type !== 'pointerup') this.selection = previous;
      else if (!moved) this.selection = initial;
      this.boxSelected = done.type === 'pointerup' ? moved && this.selection.size >= 2 : previousBox;
      this.updateSelection();
    });
  }

  scheduleWheelTransform() {
    this.wheelFrame ||= requestAnimationFrame(() => {
      this.wheelFrame = 0;
      this.wheelBounds = null;
      this.transform(true);
    });
  }

  wheel(event) {
    const mode = event.deltaMode;
    if (event.ctrlKey) {
      event.preventDefault();
      event.stopPropagation();
    } else if (event.target.closest('.zoom-toolbar')) return;
    if (this.areaActive || this.cardDragActive) { event.preventDefault(); return; }
    if (!event.ctrlKey && event.target.closest('textarea,.markdown,.map-scroll,.body-model,.design-fields,audio,video')) return;
    event.preventDefault();
    const multiplier = mode === 1 ? 16 : mode === 2 ? this.root.clientHeight : 1;
    if (event.ctrlKey) {
      const bounds = this.wheelBounds || this.root.getBoundingClientRect();
      this.zoomBy(limit(-event.deltaY * multiplier * .002, -.55, .55),
        { x: event.clientX - bounds.left, y: event.clientY - bounds.top }, true);
      if (this.wheelFrame) this.wheelBounds = bounds;
    } else {
      this.camera.x -= (event.shiftKey ? event.deltaY : event.deltaX) * multiplier;
      this.camera.y -= (event.shiftKey ? 0 : event.deltaY) * multiplier;
      this.scheduleWheelTransform();
    }
  }

  context(event) {
    if (event.target.closest('.zoom-toolbar')) return;
    event.preventDefault();
    const line = event.target.closest('[data-wire]');
    const wire = line && this.canvas.connections.find(item => item.id === line.dataset.wire);
    if (wire) {
      this.selectConnection(wire.id);
      this.options.commands.menu(event, null, this.point(event.clientX, event.clientY), null, wire);
      return;
    }
    const target = event.target.closest('[data-card]');
    const view = target && this.cards.get(target.dataset.card);
    const groupElement = event.target.closest('[data-group]');
    const group = groupElement && this.frames.get(groupElement.dataset.group)?.group;
    if (group && !this.groupMatchesSelection(group)) this.selectGroup(group);
    if (view && !this.selection.has(view.card.id)) this.select(view.card);
    this.options.commands.menu(event, view, this.point(event.clientX, event.clientY), group);
  }

  dragFiles(event) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    this.root.classList.add('drag-files');
  }

  drop(event) {
    event.preventDefault();
    this.root.classList.remove('drag-files');
    const files = [...event.dataTransfer.files];
    if (files.length) this.options.commands.import(files, this.point(event.clientX, event.clientY));
  }
}
