import { button, el, empty, icon, kindLabel, toast, uuid } from './ui.mjs';
import { mountMedia } from './media-player.mjs';
import { mountDocument } from './document-player.mjs';
import { cardFontSize } from './typography.mjs';

export function pointerDrag(event, handle, onMove, onDone, { captureAfter = 0 } = {}) {
  const pointer = event.pointerId;
  const start = [event.clientX, event.clientY];
  const document = handle.ownerDocument;
  const window = document.defaultView;
  let captured = captureAfter === 0;
  if (captured) handle.setPointerCapture(pointer);
  const move = next => {
    if (next.pointerId !== pointer) return;
    const dx = next.clientX - start[0], dy = next.clientY - start[1];
    if (!captured && Math.hypot(dx, dy) >= captureAfter) {
      handle.setPointerCapture(pointer);
      captured = true;
    }
    onMove(dx, dy, next);
  };
  const done = next => {
    if (next.pointerId !== pointer) return;
    if (next.type === 'lostpointercapture' && next.buttons) return;
    document.removeEventListener('pointermove', move, true);
    document.removeEventListener('pointerup', done, true);
    document.removeEventListener('pointercancel', done, true);
    handle.removeEventListener('lostpointercapture', done);
    window.removeEventListener('blur', cancel);
    if (handle.hasPointerCapture(pointer)) handle.releasePointerCapture(pointer);
    onDone?.(next);
  };
  const cancel = () => done({ pointerId: pointer, type: 'pointercancel' });
  document.addEventListener('pointermove', move, true);
  document.addEventListener('pointerup', done, true);
  document.addEventListener('pointercancel', done, true);
  handle.addEventListener('lostpointercapture', done);
  window.addEventListener('blur', cancel);
  return cancel;
}

function webLinks(text) {
  const result = [];
  let offset = 0;
  const pattern = /(^|[\s([{<，。；：！？、「『（【《=:"'])((?:https?:\/\/|www\.)[^\s<>"'，。；：！？、「」『』（）【】《》]+)/gi;
  for (const match of text.matchAll(pattern)) {
    const start = match.index + match[1].length;
    let label = match[2].replace(/[.,;:!?\]}]+$/, '');
    const opens = label.split('(').length;
    while (label.endsWith(')') && label.split(')').length > opens) label = label.slice(0, -1);
    let url;
    try { url = new URL(/^www\./i.test(label) ? 'https://' + label : label); }
    catch { continue; }
    if (url.username || url.password) continue;
    result.push(text.slice(offset, start), el('a', { href: url.href, onclick: event => {
      event.preventDefault();
      window.desktop.web(url.href).catch(error => toast(error.message, true));
    } }, label));
    offset = start + label.length;
  }
  result.push(text.slice(offset));
  return result;
}

function inlineMarkdown(text) {
  return text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).map(part => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) return el('strong', {}, webLinks(part.slice(2, -2)));
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) return el('code', {}, part.slice(1, -1));
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) return el('em', {}, webLinks(part.slice(1, -1)));
    return webLinks(part);
  });
}

function listItem(line) {
  const match = line.match(/^[ \t]*(?:(\d{1,9})[.．、)）](?!\d)[ \t]*|[·•▪◦][ \t]*|[-*+][ \t]+)(\S.*)$/u);
  return match && { number: match[1], text: match[2] };
}

function appendListItem(fragment, list, item, render) {
  const tag = item.number ? 'ol' : 'ul';
  if (list?.localName !== tag) { list = el(tag); fragment.append(list); }
  list.append(el('li', { value: item.number }, render(item.text)));
  return list;
}

export function markdown(target, text) {
  const fragment = document.createDocumentFragment();
  let list;
  let code;
  for (const line of text.split(/\r?\n/)) {
    if (/^```/.test(line)) {
      if (code) { fragment.append(el('pre', {}, code.join('\n'))); code = undefined; }
      else { code = []; list = undefined; }
      continue;
    }
    if (code) { code.push(line); continue; }
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    const bullet = listItem(line);
    if (bullet) {
      list = appendListItem(fragment, list, bullet, inlineMarkdown);
      continue;
    }
    list = undefined;
    if (heading) fragment.append(el(`h${heading[1].length}`, {}, inlineMarkdown(heading[2])));
    else if (/^>\s?/.test(line)) fragment.append(el('blockquote', {}, inlineMarkdown(line.replace(/^>\s?/, ''))));
    else if (line.trim()) fragment.append(el('p', {}, inlineMarkdown(line)));
    else fragment.append(el('div', { class: 'markdown-spacer' }));
  }
  if (code) fragment.append(el('pre', {}, code.join('\n')));
  target.replaceChildren(fragment);
}

function fieldValue(asset, field) {
  const [key, property] = field.split('.');
  return (property ? asset[key]?.[property] : asset[key]) || '';
}

function caret(editor) {
  return [editor.selectionStart, editor.selectionEnd, editor.selectionDirection];
}

function bindEditor(editor, asset, field, options, label) {
  Object.assign(editor.dataset, { forAsset: asset.id, historyField: field });
  const path = field.split('.');
  let previous;
  let previousAfter;
  let composition;
  const finishComposition = () => {
    if (!composition) return;
    composition.finish({ caret: { before: composition.before, after: caret(editor) } });
    composition = undefined;
    options.separate();
  };
  editor.addEventListener('beforeinput', () => { previous = caret(editor); });
  editor.addEventListener('compositionstart', () => {
    options.separate();
    composition = { before: caret(editor), finish: options.track(label, [['assets', asset.id, ...path]], { lock: true }) };
  });
  editor.addEventListener('compositionend', () => queueMicrotask(finishComposition));
  editor.addEventListener('blur', () => { finishComposition(); options.separate(); previousAfter = undefined; });
  editor.addEventListener('input', event => {
    const current = options.getAsset(asset.id);
    if (!current || editor.value === fieldValue(current, field)) { previous = undefined; return; }
    const before = previous;
    const after = caret(editor);
    const inputType = event.inputType || 'insertText';
    const typing = ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(inputType);
    if (before && previousAfter && (before[0] !== previousAfter[0] || before[1] !== previousAfter[1])) options.separate();
    const finish = composition ? null : options.track(label, [['assets', asset.id, ...path]]);
    if (path.length === 1) current[path[0]] = editor.value;
    else (current[path[0]] ||= {})[path[1]] = editor.value;
    if (finish) finish({ mergeKey: typing ? `${asset.id}/${field}/${inputType}` : null, caret: { before, after } });
    options.syncContent(current, field);
    previous = undefined;
    previousAfter = after;
  });
  return editor;
}

export function syncField(root, asset, field, selection) {
  const value = fieldValue(asset, field);
  for (const node of root.querySelectorAll(`[data-for-asset="${asset.id}"]`)) {
    if (node.dataset.historyField === field && node.value !== value) {
      const active = node === document.activeElement;
      const position = active ? (selection || caret(node)) : null;
      const scroll = node.scrollTop;
      node.value = value;
      if (position?.[0] != null) node.setSelectionRange(position[0], position[1], position[2]);
      node.scrollTop = scroll;
    }
    if (node.dataset.previewField !== field) continue;
    if (node.dataset.previewMode === 'markdown') markdown(node, value);
    else if (node.dataset.previewMode === 'note') renderNote(node, value);
    else if (node.dataset.previewMode === 'count') node.textContent = `${value.length.toLocaleString('zh-CN')} 字符`;
    else node.textContent = value || (field === 'text' ? '尚未添加正文。' : '—');
  }
}

export function textEditor(asset, options) {
  return bindEditor(el('textarea', { class: 'card-editor', value: asset.text || '', placeholder: '在这里写下想法…',
    'aria-label': `编辑 ${asset.name}`, spellcheck: 'false' }), asset, 'text', options, asset.type === 'chapter' ? '编辑章节' : '编辑说明文本');
}

function renderNote(preview, text) {
  const lines = text.split(/\r?\n/);
  const items = lines.map(listItem);
  const hasList = items.some(Boolean);
  let parts;
  let formatted = hasList;
  if (hasList) {
    const fragment = document.createDocumentFragment();
    let list;
    lines.forEach((line, index) => {
      const item = items[index];
      if (item) list = appendListItem(fragment, list, item, webLinks);
      else {
        list = undefined;
        fragment.append(el('div', { class: 'note-line' }, line ? webLinks(line) : '\u00a0'));
      }
    });
    parts = [fragment];
  } else {
    parts = webLinks(text);
    formatted = parts.some(part => part instanceof HTMLAnchorElement);
  }
  preview.parentElement.classList.toggle('has-preview', formatted);
  preview.classList.toggle('has-list', hasList);
  preview.replaceChildren(...(formatted ? parts : []));
}

function mountNote(host, asset, options) {
  const editor = textEditor(asset, options);
  const preview = el('div', { class: 'markdown note-links', tabindex: '0',
    data: { forAsset: asset.id, previewField: 'text', previewMode: 'note' } });
  const edit = button('编辑文本', 'edit', () => { note.classList.add('is-editing'); editor.focus(); }, 'icon-button note-edit', true);
  const note = el('div', { class: 'note-content' }, editor, preview, edit);
  editor.addEventListener('focus', () => note.classList.add('is-editing'));
  editor.addEventListener('blur', () => note.classList.remove('is-editing'));
  host.append(note);
  renderNote(preview, asset.text || '');
}

export function textSearch(editor, showEditor = () => {}) {
  const query = el('input', { type: 'search', placeholder: '查找', 'aria-label': '查找文本' });
  const replacement = el('input', { type: 'text', placeholder: '替换为', 'aria-label': '替换为' });
  const status = el('span', { role: 'status' });
  let cursor = 0;
  function apply(value) {
    editor.value = value;
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertReplacementText' }));
  }
  function next() {
    const term = query.value;
    if (!term) return;
    const index = editor.value.indexOf(term, cursor);
    const match = index < 0 ? editor.value.indexOf(term) : index;
    if (match < 0) { status.textContent = '未找到'; return; }
    editor.focus();
    editor.setSelectionRange(match, match + term.length);
    cursor = match + term.length;
    const style = getComputedStyle(editor);
    const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
    const width = Math.max(1, editor.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight));
    const measure = document.createElement('canvas').getContext('2d');
    measure.font = `${style.fontSize} ${style.fontFamily}`;
    const rows = editor.value.slice(0, match).split('\n')
      .reduce((total, line) => total + Math.max(1, Math.ceil(measure.measureText(line).width / width)), 0);
    editor.scrollTop = Math.max(0, rows * lineHeight - editor.clientHeight / 3);
    status.textContent = '已定位';
  }
  function replace(all) {
    const term = query.value;
    if (!term) return;
    const value = editor.value;
    if (all) {
      const parts = value.split(term);
      if (parts.length > 1) apply(parts.join(replacement.value));
      cursor = 0;
      status.textContent = `已替换 ${parts.length - 1} 处`;
      return;
    }
    let start = editor.selectionStart;
    if (value.slice(start, editor.selectionEnd) !== term) {
      start = value.indexOf(term, cursor);
      if (start < 0) start = value.indexOf(term);
    }
    if (start < 0) { status.textContent = '未找到'; return; }
    editor.setSelectionRange(start, start + term.length);
    apply(value.slice(0, start) + replacement.value + value.slice(start + term.length));
    cursor = start + replacement.value.length;
    next();
  }
  const panel = el('div', { class: 'text-search', hidden: '' },
    el('div', {}, query, button('下一处', null, next),
      button('关闭查找', 'close', () => { panel.hidden = true; editor.focus(); }, 'icon-button', true)),
    el('div', {}, replacement, button('替换', null, () => replace(false)),
      button('全部替换', null, () => replace(true)), status));
  query.addEventListener('input', () => { cursor = 0; status.textContent = ''; });
  query.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); next(); } });
  function open() { showEditor(); panel.hidden = false; query.focus(); query.select(); }
  function bind(scope) {
    scope.addEventListener('keydown', event => {
      if (!(event.ctrlKey || event.metaKey) || !['f', 'h'].includes(event.key.toLowerCase())) return;
      event.preventDefault();
      event.stopPropagation();
      open();
    });
  }
  return { panel, open, bind };
}

const chapterFont = new WeakMap();

function mountChapter(host, asset, card, options) {
  const count = el('span', { class: 'chapter-count', data: { forAsset: asset.id, previewField: 'text', previewMode: 'count' } },
    `${(asset.text || '').length.toLocaleString('zh-CN')} 字符`);
  const content = el('div', { class: 'chapter-content' });
  const editor = !options.compare && textEditor(asset, options);
  const reader = el('div', { class: 'chapter-reader', tabindex: '0', 'aria-label': `阅读 ${asset.name}`,
    data: { forAsset: asset.id, previewField: 'text' } }, asset.text || '尚未添加正文。');
  let editing = Boolean(editor && (!options.focus || options.editChapter));
  function showEditor() { editing = true; render(); }
  const search = editor && textSearch(editor, showEditor);
  const action = button('编辑正文', 'edit', () => {
    editing = !editing;
    render();
    if (editing) editor.focus({ preventScroll: true });
    else action.focus({ preventScroll: true });
  }, 'button chapter-edit');
  const render = () => {
    const view = editing ? editor : reader;
    if (content.firstChild !== view) {
      if (editing) editor.value = asset.text || '';
      else reader.textContent = asset.text || '尚未添加正文。';
      content.replaceChildren(view);
    }
    if (search && !editing) search.panel.hidden = true;
    action.lastChild.textContent = editing ? '完成编辑' : '编辑正文';
    action.title = action.lastChild.textContent;
    action.setAttribute('aria-label', action.title);
  };
  const zoom = step => {
    const base = cardFontSize(card, asset);
    const previous = chapterFont.get(card);
    const size = Math.max(11, Math.min(32, (previous?.base === base ? previous.size : base) + step));
    chapterFont.set(card, { base, size });
    layout.style.setProperty('--chapter-font', `${size}px`);
  };
  const footer = el('div', { class: 'chapter-footer' }, count, el('div', { class: 'chapter-tools' },
    button('缩小正文', 'minus', () => zoom(-1), 'icon-button', true),
    button('放大正文', 'plus', () => zoom(1), 'icon-button', true),
    search && button('查找替换', 'search', search.open, 'icon-button', true), options.focus && action));
  const layout = el('section', { class: 'chapter-content-layout', 'aria-label': asset.name }, search && search.panel, content, footer);
  zoom(0);
  search?.bind(layout);
  host.append(layout);
  render();
}

function responsiveImage(host, image, asset, options, failed) {
  let visible = false;
  let stopped = false;
  let thumbnail;
  let requested = false;
  const fullOnly = options.focus || options.compare || !window.desktop.previewImage;
  function source(url, quality) {
    if (image.getAttribute('src') === url) return;
    image.dataset.preview = quality;
    image.src = url;
  }
  function refresh() {
    if (!visible || stopped) return;
    const pixels = Math.max(host.clientWidth, host.clientHeight) * (options.getScale?.() || 1) * Math.min(devicePixelRatio || 1, 1.5);
    const threshold = image.dataset.preview === 'original' ? 530 : 640;
    if (fullOnly || pixels > threshold || thumbnail === null) {
      source(asset.url, 'original');
    } else if (thumbnail) {
      source(thumbnail, 'thumbnail');
    } else if (!requested) {
      requested = true;
      window.desktop.previewImage(asset.url).then(url => { thumbnail = url || null; }, () => { thumbnail = null; }).then(refresh);
    }
  }
  function onError() {
    if (stopped) return;
    if (image.dataset.preview === 'thumbnail') { thumbnail = null; refresh(); }
    else failed();
  }
  image.addEventListener('error', onError);
  const visibility = new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting);
    refresh();
  }, { rootMargin: '100px' });
  visibility.observe(host);
  const resize = fullOnly ? null : new ResizeObserver(refresh);
  resize?.observe(host);
  const unzoom = fullOnly ? null : options.onZoom?.(refresh);
  return () => {
    stopped = true;
    visibility.disconnect();
    resize?.disconnect();
    unzoom?.();
    image.removeEventListener('error', onError);
    image.removeAttribute('src');
  };
}

function mountImageViewer(host, image, asset, options) {
  let scale = 1;
  let x = 0, y = 0;
  const stage = el('div', { class: 'image-viewer-stage', tabindex: '0', 'aria-label': '图片预览' }, image);
  const reset = button('适应窗口', null, () => zoom(1), 'zoom-label');
  reset.textContent = '100%';
  const out = button('缩小图片', 'minus', () => zoom(scale / 1.25), 'icon-button', true);
  const plus = button('放大图片', 'plus', () => zoom(scale * 1.25), 'icon-button', true);
  const toolbar = el('div', { class: 'image-viewer-toolbar zoom-toolbar' }, out, reset, plus);
  host.append(stage, toolbar);

  function render() {
    const width = stage.clientWidth, height = stage.clientHeight;
    const fit = Math.min(width / (image.naturalWidth || 1), height / (image.naturalHeight || 1));
    const limitX = Math.max(0, (image.naturalWidth * fit * scale - width) / 2);
    const limitY = Math.max(0, (image.naturalHeight * fit * scale - height) / 2);
    x = Math.max(-limitX, Math.min(limitX, x));
    y = Math.max(-limitY, Math.min(limitY, y));
    image.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${scale})`;
    stage.classList.toggle('is-zoomed', Boolean(limitX || limitY));
    reset.textContent = `${Math.round(scale * 100)}%`;
    reset.setAttribute('aria-label', `当前 ${reset.textContent}，点击适应窗口`);
    out.disabled = scale === 1;
    plus.disabled = scale === 8;
  }

  function zoom(target, pivotX = 0, pivotY = 0) {
    const next = Math.max(1, Math.min(8, target));
    x = pivotX - (pivotX - x) * next / scale;
    y = pivotY - (pivotY - y) * next / scale;
    scale = next;
    render();
  }

  stage.addEventListener('wheel', event => {
    event.preventDefault();
    if (!event.deltaY) return;
    const bounds = stage.getBoundingClientRect();
    zoom(scale * (event.deltaY < 0 ? 1.16 : 1 / 1.16), event.clientX - bounds.left - bounds.width / 2,
      event.clientY - bounds.top - bounds.height / 2);
  }, { passive: false });
  stage.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !stage.classList.contains('is-zoomed')) return;
    const startX = x, startY = y;
    pointerDrag(event, stage, (dx, dy) => { x = startX + dx; y = startY + dy; render(); });
  });
  const resize = new ResizeObserver(render);
  resize.observe(stage);
  image.addEventListener('load', render);
  const dispose = responsiveImage(stage, image, asset, options,
    () => { stage.replaceChildren(empty('image', '图片无法显示', '可以在资源检索中定位原文件。')); toolbar.hidden = true; });
  render();
  return () => { resize.disconnect(); image.removeEventListener('load', render); dispose(); };
}

function mountDesign(host, asset, options) {
  const portrait = el('div', { class: 'design-portrait' });
  let live = true;
  let request = 0;
  let disposePhoto;
  const editable = !options.compare && Boolean(options.choosePhoto);

  async function setPhoto(files) {
    const order = ++request;
    try {
      const photo = await options.choosePhoto(files);
      const current = options.getAsset(asset.id);
      if (!photo || !current || order !== request) return;
      const done = options.track(current.photo ? '更换设计卡图片' : '添加设计卡图片', [['assets', asset.id, 'photo']]);
      current.photo = photo;
      done();
      if (live && current === asset) renderPhoto();
      options.syncAsset(current, host);
    } catch (error) { toast(error.message, true); }
  }

  function renderPhoto() {
    disposePhoto?.();
    const photo = asset.photo;
    const photoView = photo && el('img', { alt: photo.name, draggable: 'false', decoding: 'async' });
    const pick = editable && button(photo ? '更换图片' : '添加图片', 'image', () => setPhoto(), photo ? 'icon-button design-replace' : 'button', Boolean(photo));
    portrait.classList.remove('photo-error');
    portrait.replaceChildren(...[photoView, !photo && icon('image', 28), pick].filter(Boolean));
    if (photo) {
      portrait.append(el('span', { class: 'design-photo-error' }, '图片无法显示'));
      disposePhoto = responsiveImage(portrait, photoView, photo, options, () => portrait.classList.add('photo-error'));
    }
  }

  if (editable) {
    portrait.addEventListener('dragover', event => {
      if (!event.dataTransfer.types.includes('Files')) return;
      event.preventDefault();
      event.stopPropagation();
      event.dataTransfer.dropEffect = 'copy';
      portrait.classList.add('drop-photo');
    });
    portrait.addEventListener('dragleave', event => {
      if (!portrait.contains(event.relatedTarget)) portrait.classList.remove('drop-photo');
    });
    portrait.addEventListener('drop', event => {
      const files = [...event.dataTransfer.files];
      portrait.classList.remove('drop-photo');
      if (!files.length) return;
      event.preventDefault();
      event.stopPropagation();
      setPhoto(files.slice(0, 1));
    });
  }

  const fields = [['name', '姓名 / 名称'], ['role', '身份 / 标签'], ['details', '详细资料']];
  const profile = asset.profile || { name: '', role: '', details: '' };
  if (editable) asset.profile = profile;
  const inputs = fields.map(([key, label]) => {
    const value = profile[key] || '';
    const control = editable ? bindEditor(el(key === 'details' ? 'textarea' : 'input', { value, 'aria-label': label, spellcheck: 'false',
      placeholder: label }), asset, `profile.${key}`, options, `编辑${label}`)
      : el('div', { class: 'design-readonly', tabindex: '0', data: { forAsset: asset.id, previewField: `profile.${key}` } }, value || '—');
    return el('label', { class: `design-field field-${key}` }, el('span', {}, label), control);
  });
  host.append(el('section', { class: 'design-layout', 'aria-label': '图文设计卡' }, portrait, el('div', { class: 'design-fields' }, inputs)));
  renderPhoto();
  return () => { live = false; disposePhoto?.(); };
}

function mountMind(host, asset, options) {
  const { getScale } = options;
  const track = (label, settings) => options.track(label, [['assets', asset.id, 'nodes']], settings);
  const start = asset.nodes[0];
  let selected = start?.id;
  let editor;
  let nodes = new Map();
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.classList.add('map-lines');
  svg.setAttribute('aria-hidden', 'true');
  const plane = el('div', { class: 'map-plane' }, svg);
  const stage = el('div', { class: 'map-scroll' }, plane);
  const add = button('添加子节点', 'plus', () => addChild(), 'icon-button', true);
  const edit = button('重命名节点', 'edit', () => renameNode(), 'icon-button', true);
  const del = button('移除节点', 'trash', removeNode, 'icon-button', true);
  const tools = el('div', { class: 'map-tools' }, add, edit, del);
  const fold = button('折叠或展开分支', 'right', () => toggleBranch(), 'icon-button', true);
  tools.insertBefore(fold, del);
  host.append(stage, tools);

  function lines() {
    svg.replaceChildren();
    let width = Math.max(430, stage.clientWidth), height = Math.max(235, stage.clientHeight);
    const byId = new Map(asset.nodes.map(node => [node.id, node]));
    for (const item of asset.nodes) {
      const endpoint = nodes.get(item.id);
      if (!endpoint) continue;
      width = Math.max(width, item.x + endpoint.offsetWidth + 30);
      height = Math.max(height, item.y + endpoint.offsetHeight + 25);
      const upstream = byId.get(item.parent);
      const origin = nodes.get(item.parent);
      if (!upstream || !origin) continue;
      const leftToRight = item.x >= upstream.x;
      const x1 = upstream.x + (leftToRight ? origin.offsetWidth : 0);
      const x2 = item.x + (leftToRight ? 0 : endpoint.offsetWidth);
      const y1 = upstream.y + origin.offsetHeight / 2;
      const y2 = item.y + endpoint.offsetHeight / 2;
      const mid = (x1 + x2) / 2;
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', `M${x1} ${y1} C ${mid} ${y1} ${mid} ${y2} ${x2} ${y2}`);
      svg.append(path);
    }
    svg.setAttribute('width', width);
    svg.setAttribute('height', height);
    plane.style.width = `${width}px`;
    plane.style.height = `${height}px`;
  }

  function select(id) {
    selected = id;
    for (const [key, element] of nodes) element.classList.toggle('is-selected', key === selected);
    del.disabled = !asset.nodes.find(node => node.id === id)?.parent;
    fold.disabled = !asset.nodes.some(node => node.parent === id);
    fold.setAttribute('aria-pressed', String(Boolean(asset.nodes.find(node => node.id === id)?.folded)));
  }

  function focusNode(id) {
    if (!nodes.has(id)) return;
    select(id);
    nodes.get(id).focus({ preventScroll: true });
    nodes.get(id).scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }

  function addChild(sibling = false) {
    const current = asset.nodes.find(node => node.id === selected);
    const parent = sibling && current?.parent ? asset.nodes.find(node => node.id === current.parent) : current;
    if (!parent) return;
    const siblings = asset.nodes.filter(node => node.parent === parent.id);
    const node = { id: uuid(), title: '', parent: parent.id, x: parent.x + nodes.get(parent.id).offsetWidth + 75,
      y: siblings.length ? Math.max(...siblings.map(item => item.y)) + 56 : parent.y };
    while (asset.nodes.some(item => Math.abs(item.x - node.x) < 195 && Math.abs(item.y - node.y) < 42)) node.y += 56;
    const done = track('添加思维导图节点');
    delete parent.folded;
    asset.nodes.push(node);
    selected = node.id;
    render();
    done();
    options.syncAsset?.(asset, host);
    focusNode(node.id);
    renameNode(node.id);
  }

  function renameNode(id = selected) {
    const node = asset.nodes.find(item => item.id === id);
    const item = nodes.get(id);
    if (!node || !item || editor) return;
    const input = editor = el('input', { class: `${item.className} node-name-input`,
      'aria-label': '节点名称', value: node.title, maxlength: 60 });
    input.style.width = `${Math.max(item.offsetWidth, 110)}px`;
    position(input, node);
    item.replaceWith(input);
    nodes.set(id, input);
    lines();
    const finish = (commit, restoreFocus) => {
      if (editor !== input) return;
      editor = null;
      if (!input.isConnected) return;
      input.replaceWith(item);
      nodes.set(id, item);
      const title = input.value.trim();
      if (commit && title !== node.title) {
        const done = track('重命名思维导图节点');
        node.title = title;
        describeNode(item, node);
        done();
        options.syncAsset?.(asset, host);
      }
      lines();
      if (restoreFocus) focusNode(id);
    };
    input.addEventListener('blur', () => finish(true, false));
    input.addEventListener('keydown', event => {
      if (event.isComposing || event.keyCode === 229 || !['Tab', 'Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      finish(event.key !== 'Escape', true);
    });
    input.addEventListener('pointerdown', event => event.stopPropagation());
    input.focus();
    input.select();
  }

  function describeNode(item, node) {
    item.textContent = node.title;
    item.title = `${node.title || '空白节点'} · 双击编辑`;
    item.setAttribute('aria-label', node.title || '空白节点');
  }

  function toggleBranch() {
    const node = asset.nodes.find(item => item.id === selected);
    if (!node || !asset.nodes.some(item => item.parent === selected)) return;
    const done = track(node.folded ? '展开思维导图分支' : '折叠思维导图分支');
    if (node.folded) delete node.folded;
    else node.folded = true;
    render();
    focusNode(node.id);
    done();
    options.syncAsset?.(asset, host);
  }

  function nodeKeys(event, node) {
    if (event.isComposing || event.keyCode === 229) return;
    const key = event.key.toLowerCase() === 'x' ? 'x' : event.key;
    const foldShortcut = key === '/' && (event.ctrlKey || event.metaKey);
    if (!foldShortcut && (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey)) return;
    if (!foldShortcut && !['Tab', 'Enter', 'F2', 'Delete', 'x', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    select(node.id);
    if (foldShortcut) toggleBranch();
    else if (key === 'Tab' || key === 'Enter') { if (!event.repeat) addChild(key === 'Enter'); }
    else if (key === 'F2') renameNode();
    else if (key === 'Delete' || key === 'x') { if (!event.repeat) void removeNode(); }
    else if (key === 'ArrowLeft') focusNode(node.parent);
    else if (key === 'ArrowRight') {
      if (node.folded) toggleBranch();
      else focusNode(asset.nodes.find(item => item.parent === node.id)?.id);
    } else {
      const siblings = asset.nodes.filter(item => item.parent === node.parent && nodes.has(item.id)).sort((a,b) => a.y-b.y);
      focusNode(siblings[siblings.indexOf(node) + (key === 'ArrowUp' ? -1 : 1)]?.id);
    }
  }

  async function removeNode() {
    const node = asset.nodes.find(item => item.id === selected);
    if (!node?.parent) return;
    if (!await options.confirmRemoval(`删除「${node.title || '空白节点'}」？`, '子节点会移到上一级。') ||
        !host.isConnected || !asset.nodes.includes(node)) return;
    const done = track('移除思维导图节点');
    for (const child of asset.nodes.filter(item => item.parent === node.id)) child.parent = node.parent;
    asset.nodes.splice(asset.nodes.indexOf(node), 1);
    selected = node.parent;
    render();
    done();
    options.syncAsset?.(asset, host);
    focusNode(selected);
  }

  function render() {
    for (const element of nodes.values()) element.remove();
    editor = null;
    nodes = new Map();
    const byId = new Map(asset.nodes.map(node => [node.id, node]));
    for (const node of asset.nodes) {
      const visited = new Set([node.id]);
      let ancestor = byId.get(node.parent);
      while (ancestor && !ancestor.folded && !visited.has(ancestor.id)) {
        visited.add(ancestor.id);
        ancestor = byId.get(ancestor.parent);
      }
      if (ancestor?.folded) continue;
      const item = el('button', { type: 'button', class: `map-node${node.parent ? '' : ' is-root'}`,
        'aria-expanded': asset.nodes.some(child => child.parent === node.id) ? String(!node.folded) : null,
        onclick: () => select(node.id), ondblclick: () => renameNode(node.id), onkeydown: event => nodeKeys(event, node),
        onpointerdown: event => {
          if (event.button !== 0) return;
          const scale = getScale();
          const { x, y } = node;
          select(node.id);
          let done;
          pointerDrag(event, item, (dx, dy) => {
            if (!done && Math.hypot(dx, dy) < 3) return;
            done ||= track('移动思维导图节点', { lock: true });
            node.x = Math.max(8, Math.round(x + dx / scale));
            node.y = Math.max(8, Math.round(y + dy / scale));
            position(item, node);
            lines();
          }, eventDone => {
            if (!done) return;
            const cancel = eventDone.type !== 'pointerup';
            done({ cancel });
            if (cancel) render();
          });
        } });
      describeNode(item, node);
      position(item, node);
      nodes.set(node.id, item);
      plane.append(item);
    }
    select(selected);
    lines();
  }

  function position(item, node) {
    item.style.transform = `translate(${node.x}px, ${node.y}px)`;
  }

  const resize = new ResizeObserver(lines);
  resize.observe(stage);
  render();
  return () => resize.disconnect();
}

export function mountContent(host, asset, card, options) {
  if (asset.type === 'workspace') {
    if (asset.synopsis) host.append(el('p', { class: 'workspace-synopsis', title: asset.synopsis }, asset.synopsis));
    return () => {};
  }
  if (asset.type === 'video' || asset.type === 'audio') return mountMedia(host, asset);
  if (asset.type === 'pdf' || asset.type === 'deck') return mountDocument(host, asset, card, options);
  if (asset.type === 'image') {
    const image = el('img', { class: 'preview-image', alt: asset.name, draggable: 'false', decoding: 'async' });
    if (options.focus) return mountImageViewer(host, image, asset, options);
    image.style.objectFit = 'contain';
    image.addEventListener('load', () => {
      if (image.naturalHeight) options.onImageLoad?.(image.naturalWidth / image.naturalHeight);
    });
    host.append(image);
    return responsiveImage(host, image, asset, options,
      () => host.replaceChildren(empty('image', '图片无法显示', '可以在资源检索中定位原文件。')));
  }

  if (asset.type === 'model') {
    let destroyed = false;
    let dispose;
    import('./model.mjs').then(module => {
      if (!destroyed) dispose = module.mountModel(host, asset);
    }).catch(error => {
      if (!destroyed) host.replaceChildren(empty('model', '无法启动模型预览', error.message));
    });
    return () => { destroyed = true; dispose?.(); };
  }

  if (asset.type === 'text') {
    if (card.mode === 'markdown' || options.compare || options.focus) {
      const rendered = el('div', { class: 'markdown', tabindex: '0', data: { forAsset: asset.id, previewField: 'text', previewMode: 'markdown' } });
      markdown(rendered, asset.text || '');
      host.append(rendered);
    } else mountNote(host, asset, options);
    return () => {};
  }

  if (asset.type === 'chapter') {
    mountChapter(host, asset, card, options);
    return () => {};
  }

  if (asset.type === 'design') return mountDesign(host, asset, options);

  if (asset.type === 'mind') return mountMind(host, asset, options);
  if (asset.type === 'link') {
    host.append(empty('link', new URL(asset.url).hostname, null,
      button('打开链接', 'globe', () => window.desktop.web(asset.url).catch(error => toast(error.message, true)))));
  } else {
    host.append(empty('file', asset.ext ? `${asset.ext.toUpperCase()} 文件` : kindLabel.file, null,
      button('在文件夹中查看', 'folder', () => window.desktop.reveal(asset.url))));
  }
  return () => {};
}
