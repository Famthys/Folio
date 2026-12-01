import { button, el, empty, icon, kindIcon, uuid } from './ui.mjs';
import { mountContent, pointerDrag } from './content.mjs';
import { anchor, connectionLayer, connectionPath, curve, route } from './connections.mjs';
import { applyCardTypography } from './typography.mjs';

const limit = (value, min, max) => Math.max(min, Math.min(max, value));
const defaults = {
  image: [405, 328], model: [445, 340], text: [376, 158], video: [525, 333], audio: [360, 154], pdf: [375, 442], deck: [510, 357],
  chapter: [470, 360], design: [650, 388], mind: [560, 335], link: [294, 180], file: [290, 179]
};
const collapsedHeight = 40;

function cardBounds(view) {
  const { x, y, w, h, angle } = view.card;
  const height = view.asset.type === 'chapter' && !view.card.expanded ? collapsedHeight : h;
  const theta = angle * Math.PI / 180;
  const halfWidth = (Math.abs(Math.cos(theta)) * w + Math.abs(Math.sin(theta)) * height) / 2;
  const halfHeight = (Math.abs(Math.sin(theta)) * w + Math.abs(Math.cos(theta)) * height) / 2;
  return [x + w / 2 - halfWidth, y + height / 2 - halfHeight, x + w / 2 + halfWidth, y + height / 2 + halfHeight];
}

export class Board {
  constructor(host, project, options) {
    this.host = host;
    this.project = project;
    this.options = options;
    project.groups ??= [];
    project.connections ??= [];
    this.camera = project.camera ? { ...project.camera } : { x: 0, y: 0, k: 1 };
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
      button('缩小画布', 'minus', () => this.zoom(this.camera.k / 1.18), 'icon-button', true), this.label,
      button('放大画布', 'plus', () => this.zoom(this.camera.k * 1.18), 'icon-button', true),
      el('span', { class: 'toolbar-sep' }), button('适应画布', 'fit', () => this.fit(), 'icon-button', true));
    this.marquee = el('div', { class: 'marquee', hidden: '', 'aria-hidden': 'true' });
    this.root = el('div', { class: 'canvas', tabindex: '-1', 'aria-label': '混合画布', onpointerdown: event => this.pointer(event),
      oncontextmenu: event => this.context(event), ondragover: event => this.dragFiles(event),
      ondragleave: event => { if (!this.root.contains(event.relatedTarget)) this.root.classList.remove('drag-files'); },
      ondrop: event => this.drop(event) }, this.world, this.marquee, this.toolbar);
    this.root.addEventListener('wheel', event => this.wheel(event), { passive: false });
    host.replaceChildren(this.root);
    for (const card of project.cards) {
      const asset = this.assets.get(card.asset);
      if (asset) this.mountCard(card, asset);
    }
    this.renderGroups();
    this.renderConnections();
    this.refreshEmpty();
    if (project.camera) this.transform();
    else {
      this.fit(false);
      project.camera = { ...this.camera };
    }
  }

  destroy() {
    cancelAnimationFrame(this.connectionFrame);
    for (const view of this.cards.values()) view.dispose();
    this.root.remove();
  }

  transform(record = false) {
    const { x, y, k } = this.camera;
    this.world.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${k})`;
    this.root.style.setProperty('--grid-pitch', `${Math.max(9, 21 * k)}px`);
    this.root.style.setProperty('--grid-x', `${x}px`);
    this.root.style.setProperty('--grid-y', `${y}px`);
    this.label.textContent = `${Math.round(k * 100)}%`;
    if (this.lastScale !== k) {
      this.lastScale = k;
      for (const listener of this.zoomListeners) listener();
    }
    if (record) {
      this.project.camera = { ...this.camera };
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

  zoom(scale, pivot) {
    const size = this.size();
    const anchor = pivot || { x: size.x * .48, y: size.y * .48 };
    const { x, y, k } = this.camera;
    const next = limit(scale, .15, 3.5);
    this.camera = { x: anchor.x - (anchor.x - x) * next / k, y: anchor.y - (anchor.y - y) * next / k, k: next };
    this.transform(true);
  }

  fit(record = true) {
    const size = this.size();
    const cards = [...this.cards.values()];
    if (!cards.length) {
      this.camera = { x: Math.round(size.x * .11), y: Math.round(size.y * .15), k: 1 };
      this.transform(record);
      return;
    }
    const rectangles = cards.map(cardBounds);
    const minX = Math.min(...rectangles.map(box => box[0]));
    const minY = Math.min(...rectangles.map(box => box[1]));
    const width = Math.max(...rectangles.map(box => box[2])) - minX;
    const height = Math.max(...rectangles.map(box => box[3])) - minY;
    const left = Math.min(95, size.x * .068);
    const canReserve = this.options.reserve() && size.x > 1080;
    const top = Math.min(150, size.y * .172);
    const scale = limit(Math.min((size.x - left - (canReserve ? 335 : 42)) / width, (size.y - top - 52) / height, 1.12), .15, 1.12);
    this.camera = { x: Math.round(left - minX * scale), y: Math.round(top - minY * scale), k: scale };
    this.transform(record);
  }

  select(card, add = false) {
    this.boxSelected = false;
    if (!card) this.selection.clear();
    else if (add && this.selection.has(card.id)) this.selection.delete(card.id);
    else if (add) this.selection.add(card.id);
    else this.selection = new Set([card.id]);
    this.updateSelection();
  }

  updateSelection() {
    for (const [key, view] of this.cards) view.element.classList.toggle('selected', this.selection.has(key));
    for (const { group, frame } of this.frames.values()) frame.classList.toggle('selected', group.members.every(id => this.selection.has(id)));
  }

  selectedViews() {
    return [...this.selection].map(id => this.cards.get(id)).filter(Boolean);
  }

  connectionBetween(first, second) {
    return this.project.connections.find(wire =>
      (wire.from === first && wire.to === second) || (wire.to === first && wire.from === second));
  }

  connect(first, second, fromSide, toSide) {
    if (!first || !second || first === second || this.connectionBetween(first, second)) return;
    const wire = { id: uuid(), from: first, to: second };
    if (fromSide) wire.fromSide = fromSide;
    if (toSide) wire.toSide = toSide;
    const done = this.options.track('连接卡片', [['connections', wire.id]]);
    this.project.connections.push(wire);
    this.renderConnections();
    done();
  }

  removeConnection(wire) {
    const done = this.options.track('移除连线', [['connections', wire.id]]);
    this.project.connections = this.project.connections.filter(item => item.id !== wire.id);
    this.renderConnections();
    done();
  }

  renderConnections() {
    this.connectionLayer.replaceChildren();
    this.connectionPaths = this.project.connections.flatMap(wire => {
      if (!this.cards.has(wire.from) || !this.cards.has(wire.to)) return [];
      const path = connectionPath(this.connectionLayer, 'card-wire');
      path.dataset.connection = wire.id;
      return [{ wire, path }];
    });
    this.updateConnections();
  }

  updateConnections() {
    for (const { wire, path } of this.connectionPaths) {
      const from = this.cards.get(wire.from), to = this.cards.get(wire.to);
      if (from && to) path.setAttribute('d', route(from, to, wire.fromSide, wire.toSide));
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
      target?.element.classList.remove('connection-target');
      target = card && card !== view.element ? this.cards.get(card.dataset.card) : undefined;
      targetSide = hit?.closest('.card-connect')?.dataset.side;
      target?.element.classList.add('connection-target');
    };
    pointerDrag(event, this.root, (_dx, _dy, move) => {
      locate(move);
      if (target) line.setAttribute('d', route(view, target, side, targetSide));
      else {
        const { x, y } = this.point(move.clientX, move.clientY);
        line.setAttribute('d', curve(anchor(view, side), { x, y, nx: 0, ny: 0 }));
      }
    }, end => {
      if (end.type === 'pointerup') locate(end);
      this.root.classList.remove('connecting');
      target?.element.classList.remove('connection-target');
      line.remove();
      if (end.type === 'pointerup' && target) this.connect(view.card.id, target.card.id, side, targetSide);
    });
  }

  groupOf(card) {
    return this.project.groups.find(group => group.members.includes(card.id));
  }

  groupMatchesSelection(group) {
    return group && group.members.length === this.selection.size && group.members.every(id => this.selection.has(id));
  }

  createGroup(name, members) {
    const selected = new Set(members.filter(id => this.cards.has(id)));
    if (selected.size < 2) return;
    const done = this.options.track('新建分组', [['groups']]);
    this.project.groups = this.project.groups.map(group => ({ ...group, members: group.members.filter(id => !selected.has(id)) }))
      .filter(group => group.members.length >= 2);
    this.project.groups.push({ id: uuid(), name, members: [...selected] });
    this.selection = selected;
    this.renderGroups();
    done();
  }

  ungroup(group) {
    const done = this.options.track('取消分组', [['groups']]);
    this.project.groups = this.project.groups.filter(item => item.id !== group.id);
    this.renderGroups();
    done();
  }

  renderGroups() {
    for (const { frame } of this.frames.values()) frame.remove();
    this.frames.clear();
    for (const group of this.project.groups) {
      const title = el('button', { type: 'button', class: 'group-title', 'aria-label': `选择分组 ${group.name}`, title: '拖动分组',
        onpointerdown: event => this.moveGroup(event, group), onclick: event => {
          if (!event.detail) this.selectGroup(group, event.ctrlKey || event.shiftKey);
        } }, group.name);
      const frame = el('div', { class: 'board-group', data: { group: group.id } }, title);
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
    this.boxSelected = false;
    this.selection = new Set([...(add ? this.selection : []), ...group.members]);
    this.updateSelection();
  }

  moveGroup(event, group) {
    if (event.button !== 0 || this.space) return;
    event.preventDefault();
    event.stopPropagation();
    this.selectGroup(group, event.ctrlKey || event.shiftKey);
    this.dragCards(event, group.members.map(id => this.cards.get(id)).filter(Boolean), null, '移动分组');
  }

  addAsset(asset, point = this.center(), action = '添加卡片') {
    return this.addAssets([{ asset, point }], action)[0];
  }

  addAssets(assets, action) {
    const maxZ = this.topLayer();
    const entries = assets.map(({ asset, point }, index) => {
      const [w, h] = defaults[asset.type] || defaults.file;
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
      this.project.cards.push(card);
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

  remove(card) {
    const view = this.cards.get(card.id);
    if (!view) return;
    const group = this.groupOf(card);
    const hasWires = this.project.connections.some(wire => wire.from === card.id || wire.to === card.id);
    const done = this.options.track('移出卡片', [['cards', card.id], ...(group ? [['groups']] : []),
      ...(hasWires ? [['connections']] : [])]);
    view.dispose();
    view.element.remove();
    this.cards.delete(card.id);
    this.selection.delete(card.id);
    this.project.cards = this.project.cards.filter(item => item.id !== card.id);
    if (hasWires) {
      this.project.connections = this.project.connections.filter(wire => wire.from !== card.id && wire.to !== card.id);
      this.renderConnections();
    }
    if (group) {
      group.members = group.members.filter(id => id !== card.id);
      this.project.groups = this.project.groups.filter(item => item.members.length >= 2);
      this.renderGroups();
    }
    this.refreshEmpty();
    done();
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
    return Math.max(0, ...this.project.cards.map(card => card.z || 0));
  }

  raise(view) {
    const top = this.topLayer();
    if (view.card.z >= top) return;
    view.card.z = top + 1;
    view.element.style.zIndex = view.card.z;
  }

  update(view) {
    const { x, y, w, h, angle } = view.card;
    const collapsed = view.asset.type === 'chapter' && !view.card.expanded;
    view.element.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${angle}deg)`;
    view.element.style.width = `${w}px`;
    view.element.style.height = `${collapsed ? collapsedHeight : h}px`;
    view.element.classList.toggle('chapter-collapsed', collapsed);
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
      const wanted = new Set(this.project.cards.map(card => card.id));
      for (const [id, view] of this.cards) if (!wanted.has(id)) this.unmount(view);
      for (const card of this.project.cards) {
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
        view.title.textContent = asset.name;
        view.title.title = asset.name;
        view.element.setAttribute('aria-label', asset.name);
        this.syncChapterButton(view);
        this.update(view);
        if (view.contentKey !== this.contentKey(view) || patches.some(({ path }) => path[0] === 'assets' && path[1] === asset.id && path[2] === 'nodes')) this.remount(view);
      }
      this.cards = new Map(this.project.cards.filter(card => this.cards.has(card.id)).map(card => [card.id, this.cards.get(card.id)]));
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
    return [view.asset.type, view.card.mode, view.card.expanded, view.asset.photo?.url].join('|');
  }

  syncChapterButton(view) {
    if (!view.chapterToggle) return;
    view.chapterToggle.setAttribute('aria-expanded', String(Boolean(view.card.expanded)));
    view.chapterToggle.title = view.card.expanded ? '折叠正文' : '展开正文';
    view.chapterToggle.setAttribute('aria-label', view.chapterToggle.title);
  }

  remount(view) {
    view.dispose?.();
    view.body.replaceChildren();
    view.title.textContent = view.asset.name;
    view.title.title = view.asset.name;
    view.contentKey = this.contentKey(view);
    if (view.asset.type === 'chapter' && !view.card.expanded) {
      view.dispose = () => {};
      return;
    }
    view.dispose = mountContent(view.body, view.asset, view.card, {
      save: this.options.save, modal: this.options.modal, getScale: () => this.camera.k,
      onZoom: listener => { this.zoomListeners.add(listener); return () => this.zoomListeners.delete(listener); },
      track: this.options.track, separate: this.options.separate, getAsset: this.options.getAsset,
      choosePhoto: files => this.options.commands.photo(this.project, files), syncAsset: this.options.syncAsset, syncContent: this.options.syncContent,
      openFocus: () => this.options.commands.focus(view)
    });
    if (view.asset.type === 'chapter' && view.chapterScroll) view.body.querySelector('textarea').scrollTop = view.chapterScroll;
  }

  toggleChapter(view) {
    const done = this.options.track(view.card.expanded ? '折叠章节' : '展开章节', [['cards', view.card.id, 'expanded']]);
    view.chapterScroll = view.body.querySelector('textarea')?.scrollTop ?? view.chapterScroll;
    view.card.expanded = !view.card.expanded;
    this.syncChapterButton(view);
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
    const editor = el('input', { class: 'card-title-input', value: asset.name, maxlength: 120, 'aria-label': '卡片名称' });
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
    const title = el('button', { type: 'button', class: 'card-title', title: asset.name, onclick: () => this.editTitle(view) }, asset.name);
    const body = el('div', { class: `card-body body-${asset.type}` });
    const view = { card, asset, body, title, renderedType: asset.type };
    if (asset.type === 'chapter') {
      view.chapterToggle = button(card.expanded ? '折叠正文' : '展开正文', 'right', () => this.toggleChapter(view), 'icon-button chapter-toggle', true);
      view.chapterToggle.setAttribute('aria-expanded', String(Boolean(card.expanded)));
    }
    const actions = el('div', { class: 'card-actions' },
      view.chapterToggle,
      el('span', { class: 'drag-cue', title: '拖动卡片' }, icon('grip', 15)),
      button('卡片操作', 'more', event => {
        const bounds = event.currentTarget.getBoundingClientRect();
        this.options.commands.menu({ clientX: bounds.left, clientY: bounds.bottom + 4 }, view, this.center());
      }, 'icon-button', true));
    const header = el('div', { class: 'card-header', tabindex: '0', title: '双击或按 Enter 全画布查看',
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
      'aria-label': asset.name, onpointerdown: event => {
        if (event.button !== 0 || this.space || event.target.closest('.card-header,.resize-handle,button')) return;
        this.select(card, event.ctrlKey || event.shiftKey);
      } }, header, body, handle, ['left', 'right'].map(side => el('button', { type: 'button',
        class: 'card-connect', tabindex: '-1', data: { side }, 'aria-label': side === 'left' ? '从左侧拖出连线' : '从右侧拖出连线',
        onpointerdown: event => this.dragConnection(event, view, side) })));
    view.element.style.zIndex = card.z;
    this.cards.set(card.id, view);
    this.update(view);
    this.world.append(view.element);
    this.remount(view);
  }

  moveCard(event, view) {
    if (event.button !== 0 || this.space || event.target.closest('button')) return;
    event.preventDefault();
    event.stopPropagation();
    const multiple = event.ctrlKey || event.shiftKey;
    if (multiple || !this.selection.has(view.card.id)) this.select(view.card, multiple);
    const selected = this.selection.has(view.card.id) ? this.selectedViews() : [];
    this.dragCards(event, selected, selected.length === 1 ? view : null);
  }

  dragCards(event, views, raise = null, label = '移动卡片') {
    if (!views.length) return;
    const origins = views.map(item => ({ item, x: item.card.x, y: item.card.y }));
    const paths = views.map(view => ['cards', view.card.id]);
    const k = this.camera.k;
    let moved = false;
    let done;
    pointerDrag(event, this.root, (dx, dy) => {
      if (!moved && Math.hypot(dx, dy) < 3) return;
      if (!moved) done = this.options.track(label, paths, { lock: true });
      if (!moved && raise) this.raise(raise);
      moved = true;
      for (const { item, x, y } of origins) {
        item.element.classList.add('moving');
        item.card.x = Math.round(x + dx / k);
        item.card.y = Math.round(y + dy / k);
        this.update(item);
      }
      if (this.frames.size) this.updateGroups();
    }, eventDone => {
      for (const item of views) item.element.classList.remove('moving');
      if (!moved) return;
      const cancel = eventDone.type !== 'pointerup';
      done({ cancel });
      if (cancel) this.syncHistory(paths.map(path => ({ path })));
    });
  }

  resizeCard(event, view) {
    if (event.button !== 0 || this.space) return;
    event.preventDefault();
    event.stopPropagation();
    this.select(view.card);
    const { w, h, angle, x, y } = view.card;
    const theta = angle * Math.PI / 180;
    const cos = Math.cos(theta), sin = Math.sin(theta), k = this.camera.k;
    let done;
    pointerDrag(event, this.root, (dx, dy, move) => {
      if (!done) {
        if (Math.hypot(dx, dy) < 3) return;
        done = this.options.track('调整卡片大小', [['cards', view.card.id]], { lock: true });
        this.raise(view);
      }
      const minHeight = view.asset.type === 'design' ? 235 : view.asset.type === 'mind' ? 200 : 116;
      const minWidth = view.asset.type === 'design' ? 360 : 180;
      const nextW = Math.max(minWidth, Math.round(w + (dx * cos + dy * sin) / k));
      const nextH = Math.max(minHeight, Math.round(h + (-dx * sin + dy * cos) / k));
      const proportional = nextW / w;
      view.card.w = nextW;
      view.card.h = move.shiftKey ? Math.max(minHeight, Math.round(h * proportional)) : nextH;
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

  wheel(event) {
    if (event.target.closest('.zoom-toolbar')) return;
    if (this.areaActive) { event.preventDefault(); return; }
    if (!event.ctrlKey && event.target.closest('textarea,.markdown,.map-scroll,.body-model,.design-fields,audio,video')) return;
    event.preventDefault();
    const multiplier = event.deltaMode === 1 ? 16 : 1;
    if (event.ctrlKey) {
      const bounds = this.root.getBoundingClientRect();
      this.zoom(this.camera.k * Math.exp(-event.deltaY * multiplier * .002), { x: event.clientX - bounds.left, y: event.clientY - bounds.top });
    } else {
      this.camera.x -= (event.shiftKey ? event.deltaY : event.deltaX) * multiplier;
      this.camera.y -= (event.shiftKey ? 0 : event.deltaY) * multiplier;
      this.transform(true);
    }
  }

  context(event) {
    if (event.target.closest('.zoom-toolbar')) return;
    event.preventDefault();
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
