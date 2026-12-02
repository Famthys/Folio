const paths = {
  deck: '<rect x="3" y="4" width="18" height="13" rx="2"/><path d="M12 17v4m-5 0h10M7 8h10m-10 4h6"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 5v14m10-14v14M3 10h4m-4 4h4m10-4h4m-4 4h4"/>',
  audio: '<path d="M9 17V5l12-2v12M9 8l12-2"/><ellipse cx="6" cy="17" rx="3" ry="2"/><ellipse cx="18" cy="15" rx="3" ry="2"/>',
  undo: '<path d="M8 5 3 10l5 5M3 10h11a6 6 0 0 1 0 12"/>',
  redo: '<path d="m16 5 5 5-5 5m5-5H10a6 6 0 0 0 0 12"/>',
  palette: '<path d="M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1.4-3.4 1.5 1.5 0 0 1 1.1-2.6h2.3a3.2 3.2 0 0 0 3.2-3.2C21 7 17 3 12 3Z"/><path d="M7.5 11h.01m2-3.5h.01m4.5-.5h.01m3.5 2.6h.01" stroke-width="2.5"/>',
  plus: '<path d="M12 5v14M5 12h14"/>', minus: '<path d="M5 12h14"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>', square: '<rect x="5" y="5" width="14" height="14" rx="1"/>',
  restore: '<path d="M8 5h11v11"/><rect x="5" y="8" width="11" height="11" rx="1"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  board: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 14h18M13 3v11M9 14v7"/>',
  text: '<path d="M5 5h14M12 5v14M8 19h8"/>',
  note: '<path d="M6 3h8l4 4v14H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h4M8 12h7M8 16h5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m3 17 5-4 3 2 5-5 5 5"/>',
  model: '<path d="m12 2 9 5v10l-9 5-9-5V7zm-9 5 9 5 9-5M12 12v10"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/>',
  checklist: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m7.5 12 3 3 6-6"/>',
  map: '<circle cx="12" cy="5" r="2.5"/><circle cx="5" cy="19" r="2.5"/><circle cx="19" cy="19" r="2.5"/><path d="M10.8 7.3 6.2 16.7m7-9.4 4.6 9.4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6"/><path d="m15 15 5 5"/>',
  library: '<path d="M4 5h4v15H4zm6 0h4v15h-4zm6.2 1 3.4-.8 3 14.2-3.4.8z"/>',
  fit: '<path d="M8 4H4v4m12-4h4v4M4 16v4h4m12-4v4h-4"/>',
  compare: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M12 5v14M7 12h2m6 0h2"/>',
  grip: '<path d="M10 5h.01m4 0h.01M10 12h.01m4 0h.01m-4 7h.01m4 0h.01" stroke-width="3"/>',
  rotate: '<path d="M3 11a9 9 0 1 1 3 8m-3-8h5m-5 0V6"/>',
  hand: '<path d="M8 12V6a1.5 1.5 0 0 1 3 0v5-7a1.5 1.5 0 0 1 3 0v7-5a1.5 1.5 0 0 1 3 0v6-2a1.5 1.5 0 0 1 3 0v4a7 7 0 0 1-7 7h-1c-3 0-4-1.5-5.5-3L3 14a1.5 1.5 0 0 1 2-2l3 2"/>',
  status: '<circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  left: '<path d="m14 6-6 6 6 6"/>', right: '<path d="m10 6 6 6-6 6"/>',
  check: '<path d="m5 12 4 4 10-10"/>',
  more: '<path d="M5 12h.01m7 0h.01m7 0h.01" stroke-width="3"/>',
  upload: '<path d="M12 15V3m-5 5 5-5 5 5M4 15v5h16v-5"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  globe: '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/>',
  link: '<path d="m10 13 4-4m-5 6-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0m3 3 1-1a4 4 0 0 1 6 6l-4 4a4 4 0 0 1-6 0"/>',
  trash: '<path d="M4 6h16M9 6V3h6v3M6 6l1 15h10l1-15m-8 4v7m4-7v7"/>',
  edit: '<path d="m15 5 4 4M5 19l4-1L20 7a2 2 0 0 0-3-3L6 15z"/>',
  pane: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/>',
  align: '<path d="M4 6h16M4 10h16M4 14h11M4 18h14"/>',
  file: '<path d="M5 3h9l5 5v13H5zM14 3v6h5"/>',
  calendarDay: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-11 5h4"/>'
};

export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, val] of Object.entries(props)) {
    if (val == null) continue;
    if (key === 'class') node.className = val;
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), val);
    else if (key === 'data') Object.assign(node.dataset, val);
    else if (key === 'value' || key === 'checked' || key === 'disabled' || key === 'indeterminate') node[key] = val;
    else node.setAttribute(key, val);
  }
  node.append(...children.flat(Infinity).filter(child => child != null && child !== false));
  return node;
}

export function icon(name, size = 18) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [key, value] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.65, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(key, value);
  svg.innerHTML = paths[name] || paths.file;
  return svg;
}

export function button(label, symbol, onClick, className = 'button', iconOnly = false) {
  return el('button', { type: 'button', class: className, title: label, 'aria-label': label, onclick: onClick },
    symbol && icon(symbol, iconOnly ? 17 : 16), !iconOnly && label);
}

export function empty(symbol, title, description, action) {
  return el('div', { class: 'empty' }, el('div', { class: 'empty-icon' }, icon(symbol, 27)),
    el('h3', {}, title), description && el('p', {}, description), action);
}

export function dateKey(date = new Date()) {
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function dayLabel(key = dateKey()) {
  const date = new Date(`${key}T12:00:00`);
  const label = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).formatToParts(date);
  return `${label.filter(part => part.type !== 'weekday' && part.value.trim()).map(part => part.value).join('')} ${label.find(part => part.type === 'weekday').value}`;
}

export function toast(message, error = false) {
  const toastNode = el('div', { class: `toast${error ? ' is-error' : ''}` }, icon(error ? 'file' : 'check', 16), el('span', {}, message));
  document.querySelector('#toasts').append(toastNode);
  setTimeout(() => toastNode.remove(), error ? 8500 : 3150);
}

const dialog = document.querySelector('#dialog');
let finishDialog;

export function closeDialog(value = null) {
  if (!dialog.open) return;
  const finish = finishDialog;
  finishDialog = undefined;
  dialog.close();
  dialog.className = '';
  finish?.(value);
}

export function showDialog(content, className = '', finish) {
  closeDialog();
  finishDialog = finish;
  dialog.className = className;
  dialog.replaceChildren(content);
  dialog.showModal();
}

dialog.addEventListener('cancel', event => {
  event.preventDefault();
  closeDialog();
});

export function modal(title, fields, actionLabel = '保存', detail = '') {
  const cancel = button('关闭', 'close', () => closeDialog(), 'icon-button', true);
  const form = el('form', { class: 'dialog-form', onsubmit: event => {
    event.preventDefault();
    closeDialog(Object.fromEntries(new FormData(form)));
  } },
    el('div', { class: 'dialog-title' }, el('h2', {}, title), cancel),
    detail && el('p', { class: 'dialog-detail' }, detail),
    fields.map(field => {
      const { name, label, value = '', type = 'text', required = true, placeholder, max = 180, multiline } = field;
      const attrs = { name, value, placeholder, maxlength: max, required: required ? '' : null, autocomplete: 'off' };
      return el('label', { class: 'field' }, el('span', {}, label),
        multiline ? el('textarea', { ...attrs, rows: 4 }) : el('input', { ...attrs, type }));
    }),
    el('div', { class: 'dialog-actions' }, button('取消', null, () => closeDialog()),
      el('button', { type: 'submit', class: 'button primary' }, actionLabel)));
  return new Promise(resolve => {
    showDialog(form, '', resolve);
    form.querySelector('input')?.focus();
  });
}

export const kindIcon = { image: 'image', model: 'model', text: 'note', chapter: 'note', design: 'image', mind: 'map', link: 'link', file: 'file', video: 'video', audio: 'audio', pdf: 'file', deck: 'deck', workspace: 'folder' };
export const kindLabel = { image: '图片', model: '3D 模型', text: '说明文本', chapter: '详细文本', design: '设计卡', mind: '思维导图', link: '链接', file: '附件', video: '视频', audio: '音频', pdf: 'PDF 文档', deck: '幻灯片', workspace: '子工作区' };
export const uuid = () => crypto.randomUUID();
