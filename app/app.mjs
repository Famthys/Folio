import { Agenda } from './agenda.mjs';
import { Board } from './board.mjs';
import { markdown, mountContent, syncField, textEditor, textSearch } from './content.mjs';
import { WorkspaceHistory } from './history.mjs';
import { pauseMedia } from './media-player.mjs';
import { mediaType } from './media-types.mjs';
import { previewType } from './preview-types.mjs';
import { emptyState, newProject } from './state.mjs';
import { createThemePicker } from './themes.mjs';
import { applyCardTypography, cardFonts, cardFontSize } from './typography.mjs';
import { button, closeDialog, el, empty, icon, kindIcon, kindLabel, modal, showDialog, toast, uuid } from './ui.mjs';

const desktop = window.desktop;
const host = document.querySelector('#board-host');
const popups = document.querySelector('#popups');
const dialog = document.querySelector('#dialog');
let state;
try { state = await desktop.load() || emptyState(); }
catch (error) {
  host.append(empty('folder', '无法打开工程数据', error.message));
  document.querySelector('#window-controls').append(button('关闭窗口', 'close', () => desktop.window('close'), 'window-button window-close', true));
  desktop.onClose(() => desktop.window('close'));
  throw error;
}
state.agendaOpen ??= false;
state.agendaCollapsed ??= false;
function prepareProject(project) {
  project.groups ??= [];
  project.checklist ??= {};
  project.events ??= [];
  for (const asset of project.assets) if (asset.type === 'file' && asset.url) asset.type = mediaType(asset.ext) || previewType(asset.ext) || asset.type;
}
state.projects.forEach(prepareProject);
const activeProject = () => state.projects.find(item => item.id === state.active) || state.projects[0];
let board;
let projectPicker;
let contextMenu;
let contextSubmenu;
let focusView;
let writingAsset;
let pendingSave = 0;
let dirty = false;
let saveChain = Promise.resolve(true);
let closing = false;
const fileOperations = new Set();
const history = new WorkspaceHistory(persist => {
  if (persist) save();
  updateHistoryButtons();
});
const track = (project, label, paths, settings) => history.track(project, label, paths, settings);

function editorOptions(project) {
  return {
    track: (label, paths, settings) => track(project, label, paths, settings),
    separate: () => history.separate(project),
    getAsset: id => project.assets.find(asset => asset.id === id),
    syncContent: (asset, field, selection) => {
      if (board?.project === project) syncField(document, asset, field, selection);
    },
    syncAsset: (asset, originalHost) => {
      if (board?.project !== project) return;
      for (const view of board.cards.values()) {
        if (view.asset !== asset || view.body === originalHost) continue;
        board.remount(view);
      }
    }
  };
}

function trackFileOperation(task) {
  fileOperations.add(task);
  const complete = () => fileOperations.delete(task);
  task.then(complete, complete);
  return task;
}

function save() {
  dirty = true;
  clearTimeout(pendingSave);
  pendingSave = setTimeout(flush, 170);
}

function flush() {
  clearTimeout(pendingSave);
  if (!dirty) return saveChain;
  dirty = false;
  const snapshot = structuredClone(state);
  saveChain = saveChain.then(() => desktop.save(snapshot)).then(() => true).catch(error => {
    dirty = true;
    toast(`保存失败：${error.message}`, true);
    return false;
  });
  return saveChain;
}

setInterval(() => { if (dirty) void flush(); }, 5000);
document.addEventListener('visibilitychange', () => { if (document.hidden && dirty) void flush(); });

async function closeWindow() {
  if (closing) return;
  closing = true;
  do {
    while (fileOperations.size) await Promise.allSettled(fileOperations);
    if (!await flush()) { closing = false; return; }
  } while (dirty || fileOperations.size);
  desktop.window('close');
}

const mark = el('span', { class: 'mark', 'aria-hidden': 'true' });
const brand = el('button', { type: 'button', class: 'brand', title: '切换工程 · Ctrl+Shift+O', 'aria-label': '切换工程',
  'aria-keyshortcuts': 'Control+Shift+O', 'aria-expanded': 'false', onclick: toggleProjects }, mark, el('span', {}, 'Folio'));
const projectName = el('span', { class: 'window-project', id: 'window-project' });
document.querySelector('#title-left').append(brand, el('span', { class: 'title-sep' }), projectName);
const agenda = new Agenda(popups, { project: activeProject, state, save, modal, track });
const calendarToggle = button('显示或隐藏清单与日程', 'calendarDay', toggleAgenda, 'window-button agenda-toggle', true);
const maximize = button('最大化窗口', 'square', () => desktop.window('maximize'), 'window-button', true);
const undoButton = button('撤回', 'undo', () => stepHistory('undo'), 'window-button history-button', true);
const redoButton = button('重做', 'redo', () => stepHistory('redo'), 'window-button history-button', true);
const historyControls = [[undoButton, 'undo', '撤回', 'Ctrl+Z'], [redoButton, 'redo', '重做', 'Ctrl+Y']];
for (const [control, , , shortcut] of historyControls) {
  control.setAttribute('aria-keyshortcuts', shortcut === 'Ctrl+Z' ? 'Control+Z' : 'Control+Y Control+Shift+Z');
  control.addEventListener('pointerdown', event => { if (document.activeElement?.dataset.historyField) event.preventDefault(); });
}
const theme = createThemePicker(state, save);
document.querySelector('#window-controls').append(calendarToggle, el('span', { class: 'title-sep' }), undoButton, redoButton,
  theme.control, el('span', { class: 'title-sep' }),
  button('最小化窗口', 'minus', () => desktop.window('minimize'), 'window-button', true), maximize,
  button('关闭窗口', 'close', closeWindow, 'window-button window-close', true));
desktop.onMaximized(value => {
  const label = value ? '还原窗口' : '最大化窗口';
  maximize.replaceChildren(icon(value ? 'restore' : 'square', 17));
  maximize.setAttribute('aria-label', label);
  maximize.title = label;
});
desktop.onClose(closeWindow);

function updateHistoryButtons() {
  const project = activeProject();
  const available = project ? history.status(project) : {};
  for (const [control, direction, label, shortcut] of historyControls) {
    control.disabled = !available[direction];
    control.title = available[direction] ? `${label}${available[direction]} · ${shortcut}` : `${label} · ${shortcut}`;
  }
}

function stepHistory(direction) {
  if (!board || (dialog.open && !writingAsset)) return;
  const project = activeProject();
  const entry = history.step(project, direction);
  if (!entry) return;
  hideContext();
  hideProjects();
  const currentFocus = focusView?.view.card.id;
  board.syncHistory(entry.patches);
  for (const { path } of entry.patches) {
    if (path[0] !== 'assets' || !['profile', 'text'].includes(path[2])) continue;
    const asset = project.assets.find(item => item.id === path[1]);
    if (asset) syncField(document, asset, path.slice(2).join('.'), entry.caret?.[direction === 'undo' ? 'before' : 'after']);
  }
  if (entry.patches.some(({ path }) => ['checklist', 'events'].includes(path[0]))) renderAgenda();
  if (entry.patches.some(({ path }) => path[0] === 'name')) updateProjectName();
  if (writingAsset && !project.assets.some(asset => asset.id === writingAsset)) closeDialog();
  if (currentFocus) {
    const view = board.cards.get(currentFocus);
    if (!view) closeFocus();
    else if (view !== focusView.view || entry.patches.some(({ path }) => path[0] === 'assets' && path[1] === view.asset.id && !['text', 'profile'].includes(path[2]))) openFocus(view);
  }
  toast(`${direction === 'undo' ? '已撤回' : '已重做'}${entry.label}`);
}

function renderAgenda() {
  calendarToggle.disabled = !board;
  if (board) agenda.render();
  calendarToggle.setAttribute('aria-pressed', String(Boolean(board && state.agendaOpen)));
}

function toggleAgenda() {
  state.agendaOpen = !state.agendaOpen;
  save();
  renderAgenda();
}

function updateProjectName() {
  projectName.textContent = activeProject()?.name || '';
  projectName.title = projectName.textContent;
}

function mountProject() {
  if (board) history.separate(board.project);
  closeFocus(false);
  board?.destroy();
  board = undefined;
  updateProjectName();
  const project = activeProject();
  if (project) board = new Board(host, project, { save, modal, ...editorOptions(project), reserve: () => state.agendaOpen && !state.agendaCollapsed && !state.agendaPosition,
    commands: { pick: point => trackFileOperation(chooseImport(point)),
      import: (files, point) => trackFileOperation(importFiles(point, files)), menu: showContext,
      focus: openFocus, photo: choosePhoto, rename: renameAsset } });
  else host.replaceChildren(el('div', { class: 'canvas', 'aria-label': '空白工作台' },
    empty('folder', '打开或新建工程', null, el('div', { class: 'empty-project-actions' },
      button('新建工程', 'plus', () => editProject(), 'button primary'),
      desktop.connectWorkspace && button('连接文件夹', 'folder', () => trackFileOperation(connectWorkspace()), 'button'),
      desktop.unpackWorkspace && button('导入工程包', 'upload', () => trackFileOperation(unpackWorkspace()), 'button')))));
  renderAgenda();
  updateHistoryButtons();
}

function hideProjects() {
  if (!projectPicker) return;
  projectPicker.remove();
  projectPicker = undefined;
  brand.setAttribute('aria-expanded', 'false');
}

function toggleProjects(event) {
  if (projectPicker) { hideProjects(); brand.focus(); return; }
  hideContext();
  const list = el('div', { class: 'project-list' });
  for (const project of state.projects) {
    const active = project.id === activeProject()?.id;
    const row = button(project.name, 'folder', () => {
      hideProjects();
      if (active) return;
      state.active = project.id;
      save();
      mountProject();
    }, `project-select${active ? ' is-active' : ''}`);
    row.setAttribute('aria-current', active ? 'true' : 'false');
    row.lastChild.replaceWith(el('span', {}, project.name));
    list.append(el('div', { class: 'project-entry' }, row,
      button(`重命名 ${project.name}`, 'edit', () => editProject(project), 'icon-button project-edit', true)));
  }
  const active = activeProject();
  projectPicker = el('section', { id: 'project-picker', class: 'project-picker float-panel', 'aria-label': '工程', onkeydown: projectKeys },
    el('div', { class: 'float-header' }, el('h2', {}, '工程'), button('新建工程', 'plus', () => editProject(), 'icon-button', true)), list,
    active && el('div', { class: 'project-folder' }, desktop.versions && button('版本记录', 'clock', () => trackFileOperation(openVersions()), 'project-select'),
      desktop.packWorkspace && button('导出工程包', 'download', () => trackFileOperation(packWorkspace()), 'project-select'),
      button('打开工程文件夹', 'folder', openWorkspaceFolder, 'project-select')),
    el('div', { class: 'project-folder' }, desktop.connectWorkspace && button('连接文件夹', 'folder', () => trackFileOperation(connectWorkspace()), 'project-select'),
      desktop.unpackWorkspace && button('导入工程包', 'upload', () => trackFileOperation(unpackWorkspace()), 'project-select'),
      desktop.revealWorkspaceRoot && button('工程总目录', 'folder', () => {
        hideProjects(); desktop.revealWorkspaceRoot().catch(error => toast(error.message, true));
      }, 'project-select')));
  popups.append(projectPicker);
  brand.setAttribute('aria-controls', projectPicker.id);
  brand.setAttribute('aria-expanded', 'true');
  if (event?.type === 'keydown' || event?.detail === 0) {
    (projectPicker.querySelector('.is-active') || projectPicker.querySelector('button')).focus();
  }
}

function projectKeys(event) {
  if (!['ArrowDown','ArrowUp','Home','End'].includes(event.key)) return;
  const buttons = [...projectPicker.querySelectorAll('button:enabled')];
  const cursor = buttons.indexOf(document.activeElement);
  const index = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
    : (cursor + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length;
  event.preventDefault();
  buttons[index]?.focus();
}

async function editProject(project) {
  hideProjects();
  const result = await modal(project ? '重命名工程' : '新建工程',
    [{ name: 'name', label: '工程名称', value: project?.name, max: 60 }], project ? '保存' : '新建');
  const name = result?.name.trim();
  if (!name) return;
  if (project) {
    const done = track(project, '重命名工程', [['name']]);
    project.name = name;
    if (project.id === activeProject().id) updateProjectName();
    done();
  } else {
    const created = newProject(name);
    state.projects.push(created);
    state.active = created.id;
    mountProject();
  }
  save();
}

let imports = 0;
async function chooseImport(point) {
  if (!desktop.pickFolder) return importFiles(point);
  const choice = await new Promise(resolve => showDialog(el('div', { class: 'dialog-form' },
    el('div', { class: 'dialog-title' }, el('h2', {}, '导入')),
    el('div', { class: 'dialog-actions' },
      button('取消', null, () => closeDialog()),
      button('选择文件夹', 'folder', () => closeDialog('folder')),
      button('选择文件', 'file', () => closeDialog('files'), 'button primary'))), '', resolve));
  if (choice) await importFiles(point, undefined, choice === 'folder');
}

async function importFiles(point, files, folder = false) {
  const origin = board;
  const projectId = origin.project.id;
  const loading = ++imports === 1;
  if (loading) host.classList.add('is-importing');
  try {
    if (!await flush()) return;
    const { assets, issues } = await (files ? desktop.importDrop(projectId, files, false, true)
      : folder ? desktop.pickFolder(projectId)
      : (desktop.pickLinked || desktop.pick)(projectId));
    const destination = board.project.id === projectId ? board : origin;
    const columns = Math.min(4, Math.max(1, Math.floor(board.size().x / (570 * board.camera.k))));
    const entries = assets.map((asset, index) => {
      if (asset.type === 'text' && asset.text.length >= 2000) asset.type = 'chapter';
      return { asset, point: { x: point.x + (index % columns) * 680, y: point.y + Math.floor(index / columns) * 470 } };
    });
    if (entries.length) destination.addAssets(entries, entries.length > 1 ? `导入 ${entries.length} 个文件` : '导入文件');
    if (assets.length) toast(`已导入 ${assets.length} 个文件`);
    if (issues.length) toast(issues.join('\n'), true);
  } catch (error) {
    toast(error.message, true);
  } finally {
    if (--imports === 0) host.classList.remove('is-importing');
  }
}

async function choosePhoto(project, files) {
  if (!await flush()) return;
  const { assets, issues } = await trackFileOperation(files ? desktop.importDrop(project.id, files, true) : desktop.pick(project.id, true));
  if (issues.length) toast(issues.join('\n'), true);
  return assets[0];
}

let explicitSave;
function saveCanvas() {
  if (explicitSave) return explicitSave;
  explicitSave = trackFileOperation(saveWithExternalFiles());
  explicitSave.then(() => { explicitSave = undefined; });
  return explicitSave;
}

function migrationChoice(files, exporting) {
  const remove = !exporting && el('input', { type: 'checkbox', name: 'remove' });
  const keep = button(exporting ? '取消' : '仅保存', null, () => closeDialog(null));
  const list = el('ul', { class: 'external-file-list' }, files.map(file => el('li', {},
    el('strong', {}, file.available ? file.name : `${file.name}（当前无法读取）`), el('span', { title: file.path }, file.path))));
  const form = el('form', { class: 'dialog-form', onsubmit: event => {
    event.preventDefault();
    closeDialog({ remove: Boolean(remove && remove.checked) });
  } },
    el('div', { class: 'dialog-title' }, el('h2', {}, '外部文件')),
    el('p', { class: 'dialog-detail' }, `有 ${files.length} 个外部文件。${exporting ? '复制到工程后即可导出。' : '复制后，画布会使用工程内的文件。'}`), list,
    remove && el('label', { class: 'external-file-remove' }, remove, '将原件移到回收站'),
    el('div', { class: 'dialog-actions' }, keep, el('button', { type: 'submit', class: 'button primary' }, exporting ? '复制并导出' : '复制到工程')));
  return new Promise(resolve => { showDialog(form, '', resolve); keep.focus(); });
}

async function saveWithExternalFiles(exporting = false) {
  try {
    if (!await flush()) return false;
    const project = activeProject();
    if (!project) return false;
    const files = desktop.externalFiles && !dialog.open ? await desktop.externalFiles(project.id) : [];
    if (activeProject() !== project || (exporting && dialog.open)) return false;
    const choice = !dialog.open && files.length ? await migrationChoice(files, exporting) : null;
    if (!choice) {
      if (!exporting) toast('工程已保存');
      return !exporting || !files.length;
    }

    const inhibitCancel = event => { event.preventDefault(); event.stopImmediatePropagation(); };
    dialog.addEventListener('cancel', inhibitCancel, true);
    showDialog(el('div', { class: 'dialog-form', role: 'status' }, el('div', { class: 'dialog-title' }, el('h2', {}, '正在复制文件…'))));
    let result;
    try {
      if (!await flush()) return false;
      result = await desktop.migrateExternalFiles(state, project.id, files.flatMap(file => file.urls), choice.remove);
    } finally {
      dialog.removeEventListener('cancel', inhibitCancel, true);
      closeDialog();
    }
    const byUrl = new Map(result.changes.map(change => [change.old, change]));
    function update(asset) {
      if (!asset || typeof asset !== 'object') return false;
      let changed = update(asset.photo);
      const replacement = byUrl.get(asset.url);
      if (replacement) {
        asset.url = replacement.url;
        if (replacement.mtl) asset.mtl = replacement.mtl;
        else delete asset.mtl;
        changed = true;
      }
      return changed;
    }
    const updated = new Set(project.assets.filter(update));
    history.rewriteAssets(project, update);
    if (board?.project === project) {
      for (const view of board.cards.values()) if (updated.has(view.asset)) board.remount(view);
      if (focusView && updated.has(focusView.view.asset)) openFocus(focusView.view);
    }
    if (result.migrated && !exporting) toast(`已复制 ${result.migrated} 个文件${result.removed ? `，${result.removed} 个原件已移到回收站` : ''}`);
    if (result.issues.length) toast(result.issues.join('\n'), true);
    return !exporting || (result.migrated === files.length && activeProject() === project);
  } catch (error) { toast(error.message, true); return false; }
}

async function openWorkspaceFolder() {
  const id = activeProject().id;
  hideProjects();
  try { if (await flush()) await desktop.revealWorkspace(id); }
  catch (error) { toast(error.message, true); }
}

async function packWorkspace() {
  const project = activeProject();
  hideProjects();
  if (explicitSave || !project || dialog.open) return;
  explicitSave = saveWithExternalFiles(true);
  try {
    if (await explicitSave && await desktop.packWorkspace(project.id, project.name)) toast('已导出工程包');
  } catch (error) { toast(error.message, true); }
  finally { explicitSave = undefined; }
}

const versionReasons = { auto: '自动保存', manual: '手动保存', restore: '恢复前', copy: '复制文件前' };
const versionDate = new Intl.DateTimeFormat('zh-CN', { year:'numeric', month:'short', day:'numeric', hour:'2-digit', minute:'2-digit', second:'2-digit' });

async function openVersions() {
  const project = activeProject();
  hideProjects();
  if (!project || dialog.open || !await flush()) return;
  try {
    const versions = await desktop.versions(project.id);
    if (activeProject() !== project || dialog.open) return;
    const list = el('div', { class: 'version-list' });
    const manual = button('保存版本', 'plus', () => trackFileOperation(saveVersion()), 'button');
    function render(entries) {
      list.replaceChildren(...(entries.length ? entries.map(entry => {
        const time = versionDate.format(entry.time);
        const label = versionReasons[entry.reason] || '已保存';
        const restore = button('恢复', null, () => trackFileOperation(restoreVersion(project, entry, time)), 'button');
        restore.setAttribute('aria-label', `恢复 ${time} ${label}`);
        return el('div', { class: 'version-row', data: { reason:entry.reason } },
          el('span', { class: 'version-info' }, el('strong', {}, time), el('span', {}, `${label} · ${entry.cards} 张卡片`)), restore);
      }) : [empty('clock', '暂无版本记录')]));
    }
    async function saveVersion() {
      manual.disabled = true;
      try {
        if (!await flush()) return;
        render(await desktop.saveVersion(project.id));
        toast('已保存版本');
      } catch (error) { toast(error.message, true); }
      finally { manual.disabled = false; }
    }
    render(versions);
    utility('版本记录', 'clock', 'versions-dialog', list, [manual]);
  } catch (error) { toast(error.message, true); }
}

async function restoreVersion(project, entry, time) {
  const choice = await modal('恢复此版本？', [], '恢复版本', `${time} · ${entry.cards} 张卡片。当前版本会先保存。`);
  if (!choice) { await openVersions(); return; }
  const inhibitCancel = event => { event.preventDefault(); event.stopImmediatePropagation(); };
  dialog.addEventListener('cancel', inhibitCancel, true);
  showDialog(el('div', { class: 'dialog-form', role: 'status' }, el('div', { class: 'dialog-title' }, el('h2', {}, '正在恢复版本…'))));
  try {
    if (!await flush()) return;
    const restored = await desktop.restoreVersion(project.id, entry.id);
    if (!restored) { toast('当前已是此版本'); return; }
    prepareProject(restored);
    const index = state.projects.indexOf(project);
    if (index !== -1) state.projects[index] = restored;
    history.reset(project);
    if (board?.project === project) mountProject();
    toast('已恢复版本');
  } catch (error) { toast(error.message, true); }
  finally { dialog.removeEventListener('cancel', inhibitCancel, true); closeDialog(); }
}

async function unpackWorkspace() {
  await openProjectFrom(() => desktop.unpackWorkspace(), '已导入工程包');
}

async function connectWorkspace() {
  await openProjectFrom(() => desktop.connectWorkspace(), '已打开工程');
}

async function openProjectFrom(open, message) {
  hideProjects();
  try {
    if (!await flush()) return;
    const project = await open();
    if (!project) return;
    if (!state.projects.some(item => item.id === project.id)) {
      prepareProject(project);
      state.projects.push(project);
    }
    state.active = project.id;
    mountProject();
    save();
    if (await flush()) toast(message);
  } catch (error) { toast(error.message, true); }
}

async function addText(point) {
  const result = await modal('新建文本', [{ name: 'name', label: '标题', value: '未命名文本', max: 100 }], '新建');
  const name = result?.name.trim();
  if (!name) return;
  const view = board.addAsset({ id: uuid(), type: 'text', ext: 'md', name, text: '' }, point, '新建文本');
  view.body.querySelector('textarea').focus({ preventScroll: true });
}

async function addDesign(point) {
  const result = await modal('新建设计卡', [{ name: 'name', label: '设计卡标题', placeholder: '如 人物设定或服装参考', max: 100 }], '新建');
  const name = result?.name.trim();
  if (!name) return;
  const view = board.addAsset({ id: uuid(), type: 'design', name, profile: { name: '', role: '', details: '' } }, point, '新建设计卡');
  view.header.focus({ preventScroll: true });
}

async function addMind(point) {
  const result = await modal('新建思维导图', [{ name: 'name', label: '中心主题', max: 72 }], '新建');
  const name = result?.name.trim();
  if (!name) return;
  board.addAsset({ id: uuid(), type: 'mind', name, nodes: [{ id: uuid(), title: name, x: 35, y: 104, parent: null }] }, point, '新建思维导图');
}

function hideContext() {
  contextSubmenu?.remove();
  contextSubmenu = undefined;
  contextMenu?.remove();
  contextMenu = undefined;
}

function showContext(event, view, point, frameGroup) {
  hideContext();
  hideProjects();
  const entry = (label, symbol, action, shortcut, special = '') => {
    const item = el('button', { type: 'button', role: 'menuitem', class: `menu-item ${special}`, onclick: () => {
      hideContext();
      action();
    }, 'aria-keyshortcuts': shortcut?.replaceAll('Ctrl', 'Control') }, icon(symbol, 16), el('span', {}, label));
    return item;
  };
  const sep = () => el('div', { class: 'menu-sep', role: 'separator' });
  const previousFocus = document.activeElement;
  let menu;
  let create;

  function menuKeys(panel, event) {
    if (['Enter', ' '].includes(event.key) && event.target.matches('button:enabled')) {
      event.preventDefault();
      event.target.click();
      return;
    }
    if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    const rows = [...panel.querySelectorAll('button:enabled')];
    const current = rows.indexOf(document.activeElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' || (event.key === 'ArrowUp' && current < 0) ? rows.length - 1
      : (current + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length;
    event.preventDefault();
    rows[next]?.focus();
  }

  function closeCreate(returnFocus = false) {
    if (!contextSubmenu) return;
    contextSubmenu.remove();
    contextSubmenu = undefined;
    create.setAttribute('aria-expanded', 'false');
    if (returnFocus) create.focus();
  }

  function openCreate(keyboard) {
    if (!contextSubmenu) {
      const submenu = el('div', { id: 'canvas-create-menu', class: 'context-menu context-submenu float-panel', role: 'menu',
        'aria-label': '新建', onkeydown: event => {
          if (event.key === 'Escape' || event.key === 'ArrowLeft') {
            event.preventDefault();
            event.stopPropagation();
            closeCreate(true);
          } else menuKeys(submenu, event);
        } },
      entry('文本', 'note', () => addText(point)), entry('设计卡', 'image', () => addDesign(point)),
      entry('思维导图', 'map', () => addMind(point)));
      document.body.append(submenu);
      contextSubmenu = submenu;
      create.setAttribute('aria-expanded', 'true');
      const parent = menu.getBoundingClientRect();
      const row = create.getBoundingClientRect();
      const right = parent.right + 3;
      const left = right + submenu.offsetWidth <= innerWidth - 8 ? right : parent.left - submenu.offsetWidth - 3;
      submenu.style.left = `${Math.max(8, left)}px`;
      submenu.style.top = `${Math.max(45, Math.min(row.top - 5, innerHeight - submenu.offsetHeight - 8))}px`;
    }
    if (keyboard) contextSubmenu.querySelector('button')?.focus();
  }

  const matchedGroup = frameGroup || board.project.groups.find(group => board.groupMatchesSelection(group));
  const selectionActions = [];
  if (board.boxSelected && board.selection.size === 2) {
    const [first, second] = board.selection;
    const wire = board.connectionBetween(first, second);
    selectionActions.push(wire ? entry('移除连线', 'link', () => board.removeConnection(wire))
      : entry('连接卡片', 'link', () => board.connect(first, second)));
  }
  if (comparisonSelection().length >= 2) selectionActions.push(entry('并排对比', 'compare', comparePrompt, 'Ctrl+Shift+C'));
  if (board.selection.size >= 2 && !matchedGroup) selectionActions.push(entry('新建分组', 'board', () => editGroup(), 'Ctrl+Shift+G'));
  if (matchedGroup) selectionActions.push(entry('重命名分组', 'edit', () => editGroup(matchedGroup)),
    entry('取消分组', 'close', () => board.ungroup(matchedGroup)));
  let items;
  if (frameGroup) items = selectionActions;
  else if (!view) {
    const arrow = icon('right', 14);
    arrow.classList.add('menu-arrow');
    create = el('button', { type: 'button', role: 'menuitem', class: 'menu-item', 'aria-haspopup': 'menu',
      'aria-expanded': 'false', 'aria-controls': 'canvas-create-menu', onclick: () => openCreate(true),
      onpointerenter: event => { if (event.pointerType !== 'touch') openCreate(false); } }, icon('plus', 16), el('span', {}, '新建'), arrow);
    items = [...selectionActions, selectionActions.length && sep(),
      create,
      entry('导入', 'upload', () => trackFileOperation(chooseImport(point)), 'Ctrl+O'),
      entry('资源检索', 'search', () => openResources(point), 'Ctrl+K')];
  } else {
    const editCard = (label, update) => {
      const done = track(board.project, label, [['cards', view.card.id]]);
      update();
      done();
    };
    const rotate = () => editCard('旋转卡片', () => {
      view.card.angle = (view.card.angle + 15) % 360;
      board.update(view);
      board.updateGroups();
    });
    const special = [];
    if (['pdf', 'deck'].includes(view.asset.type) || view.asset.ext === 'blend') {
      special.push(entry('在文件夹中查看', 'folder', () => desktop.reveal(view.asset.url)));
    }
    if (view.asset.type === 'text') special.push(entry('专注写作', 'note', () => openWriting(view.asset)),
      entry('转为详细文本', 'note', () => board.changeTextType(view.asset, 'chapter')),
      entry(view.card.mode === 'markdown' ? '编辑文字' : '显示 Markdown 预览', 'align', () => editCard('切换文本显示方式', () => {
        view.card.mode = view.card.mode === 'markdown' ? null : 'markdown';
        board.remount(view);
      })));
    if (view.asset.type === 'chapter') special.push(entry(view.card.expanded ? '折叠正文' : '展开正文', 'note', () => board.toggleChapter(view)),
      entry('转为说明文本', 'note', () => board.changeTextType(view.asset, 'text')));
    if (view.asset.type === 'image') special.push(entry(view.card.mode === 'cover' ? '显示完整图片' : '填充图片卡片', 'image', () => editCard('切换图片显示方式', () => {
      view.card.mode = view.card.mode === 'cover' ? 'contain' : 'cover';
      board.remount(view);
    })));
    items = [...selectionActions, selectionActions.length && sep(), entry('全画布查看', 'fit', () => openFocus(view), 'Enter'),
      ...special, sep(),
      entry('文字样式', 'edit', () => editTypography(view)), entry('置于最上层', 'board', () => editCard('调整卡片层级', () => board.raise(view))),
      entry('顺时针旋转 15°', 'rotate', rotate), view.card.angle ? entry('恢复水平', 'align', () => editCard('恢复卡片水平', () => {
        view.card.angle = 0; board.update(view); board.updateGroups();
      })) : null, sep(), entry('移出画布', 'close', () => { board.remove(view.card); toast('已移出画布，可从资源检索中重新添加'); }, null, 'danger')];
  }
  menu = el('div', { class: 'context-menu float-panel', role: 'menu', 'aria-label': view ? '卡片操作' : '画布操作',
    onpointerover: event => {
      const row = event.target.closest('button');
      if (row && row !== create) closeCreate(contextSubmenu?.contains(document.activeElement));
    }, onfocusin: event => { if (event.target !== create) closeCreate(); }, onscroll: () => closeCreate(), onkeydown: event => {
    if (event.key === 'ArrowRight' && event.target === create) {
      event.preventDefault();
      openCreate(true);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (contextSubmenu) closeCreate(true);
      else { hideContext(); previousFocus?.focus({ preventScroll: true }); }
    } else menuKeys(menu, event);
  } }, items.filter(Boolean));
  document.body.append(menu);
  contextMenu = menu;
  menu.style.left = `${Math.max(8, Math.min(event.clientX, innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${Math.max(45, Math.min(event.clientY, innerHeight - menu.offsetHeight - 8))}px`;
  if (!event.clientX && !event.clientY) menu.querySelector('button')?.focus();
}

async function editGroup(group) {
  const source = board;
  const selected = [...source.selection];
  if (!group && selected.length < 2) { toast('先框选至少两张卡片'); return; }
  const result = await modal(group ? '重命名分组' : '新建分组', [{ name: 'name', label: '分组名称', value: group?.name || `分组 ${source.project.groups.length + 1}`, max: 60 }], group ? '保存' : '新建');
  const name = result?.name.trim();
  if (!name || board !== source) return;
  if (group) {
    const done = track(source.project, '重命名分组', [['groups', group.id, 'name']]);
    group.name = name;
    source.renderGroups();
    done();
  } else source.createGroup(name, selected);
}

function openFocus(view, editChapter = false) {
  if (dialog.open) return;
  pauseMedia();
  closeFocus(false);
  hideContext();
  hideProjects();
  const current = board;
  const asset = view.asset;
  const close = button('退出全画布查看', 'close', () => closeFocus(), 'button focus-close');
  const media = el('div', { class: `focus-media body-${asset.type}` });
  applyCardTypography(media, view.card, asset);
  const exportText = ['text', 'chapter'].includes(asset.type) && button('导出正文', 'download', () => exportWriting(asset));
  const editText = asset.type === 'text' && button('编辑正文', 'edit', () => {
    current.changeTextType(asset, 'chapter');
    openFocus(current.cards.get(view.card.id), true);
  });
  const overlay = el('section', { class: 'canvas-focus', 'aria-label': '全画布查看' },
    el('header', { class: 'focus-header' }, icon(kindIcon[asset.type], 19), el('h2', {}, asset.name), editText, exportText, close), media);
  focusView = { current, view, overlay };
  const session = focusView;
  host.inert = true;
  popups.inert = true;
  host.parentElement.append(overlay);
  session.dispose = mountContent(media, asset, view.card, { focus: true, editChapter, modal, getScale: () => 1,
    ...editorOptions(current.project), choosePhoto: files => choosePhoto(current.project, files) });
  (editChapter ? media.querySelector('textarea') : close)?.focus({ preventScroll: true });
}

function closeFocus(restore = true) {
  if (!focusView) return;
  const { overlay, dispose, view, current } = focusView;
  focusView = undefined;
  dispose?.();
  overlay.remove();
  host.inert = false;
  popups.inert = false;
  if (restore && current === board) view.header.focus({ preventScroll: true });
}

function renameAsset(view, value) {
  const project = board.project;
  const name = value.trim();
  if (!name || name === view.asset.name) return;
  const done = track(project, '重命名卡片', [['assets', view.asset.id, 'name']]);
  view.asset.name = name;
  for (const card of board.cards.values()) {
    if (card.asset !== view.asset) continue;
    card.title.textContent = name;
    card.title.title = name;
    card.element.setAttribute('aria-label', name);
  }
  done();
}

async function editTypography(view) {
  const current = board, card = view.card;
  const family = el('select', { 'aria-label': '字体' }, Object.entries(cardFonts).map(([value, font]) =>
    el('option', { value }, font.label)));
  family.value = Object.hasOwn(cardFonts, card.fontFamily) ? card.fontFamily : 'sans';
  const size = el('input', { type: 'number', min: '11', max: '28', required: '', value: cardFontSize(card, view.asset), 'aria-label': '字号' });
  const form = el('form', { class: 'dialog-form', onsubmit: event => {
    event.preventDefault();
    closeDialog({ family: family.value, size: size.valueAsNumber });
  } }, el('div', { class: 'dialog-title' }, el('h2', {}, '文字样式')),
  el('label', { class: 'field' }, '字体', family), el('label', { class: 'field' }, '字号', size),
  el('div', { class: 'dialog-actions' }, button('取消', null, () => closeDialog()),
    el('button', { type: 'submit', class: 'button primary' }, '应用')));
  const result = await new Promise(resolve => showDialog(form, '', resolve));
  if (!result || board !== current || current.cards.get(card.id) !== view) return;
  const done = track(current.project, '调整卡片文字样式', [['cards', card.id, 'fontFamily'], ['cards', card.id, 'fontSize']]);
  card.fontFamily = result.family;
  card.fontSize = result.size;
  current.update(view);
  current.remount(view);
  done();
}

function utility(title, symbol, className, body, headingActions = [], onClose) {
  const close = button('关闭', 'close', () => closeDialog(), 'icon-button', true);
  showDialog(el('div', { class: 'utility' },
    el('div', { class: 'utility-header' }, icon(symbol, 18), el('h2', {}, title), headingActions, close), body), className, onClose);
}

async function exportWriting(asset) {
  try { if (await desktop.export(asset.name, asset.text || '')) toast('已导出写作内容'); }
  catch (error) { toast(error.message, true); }
}

function openWriting(asset) {
  const rendered = el('div', { class: 'markdown writing-preview', 'aria-label': 'Markdown 预览',
    data: { forAsset: asset.id, previewField: 'text', previewMode: 'markdown' } });
  const editor = textEditor(asset, editorOptions(board.project));
  const search = textSearch(editor);
  markdown(rendered, asset.text || '');
  const writing = el('div', { class: 'writing-grid' },
    el('section', {}, el('div', { class: 'utility-label' }, 'Markdown 编辑'),
      el('div', { class: 'writing-editor-area' }, search.panel, editor)),
    el('section', {}, el('div', { class: 'utility-label' }, '预览'), rendered));
  search.bind(writing);
  utility(asset.name, 'note', 'writing-dialog', writing,
    [button('查找替换', 'search', search.open), button('导出', 'download', () => exportWriting(asset))],
    () => { writingAsset = undefined; });
  writingAsset = asset.id;
  editor.focus();
}

function openResources(point = board.center()) {
  const list = el('div', { class: 'result-list' });
  const search = el('input', { type: 'search', placeholder: '搜索文件名、笔记内容或链接', 'aria-label': '搜索资源', oninput: render });
  const scope = el('select', { 'aria-label': '检索范围', onchange: render }, el('option', { value: 'current' }, '当前作品'), el('option', { value: 'all' }, '所有作品'));
  const webButton = button('网页检索', 'globe', () => {
    const query = search.value.trim();
    if (!query) { search.focus(); toast('输入要检索的关键词'); return; }
    desktop.web(`https://www.bing.com/search?q=${encodeURIComponent(query)}`).catch(error => toast(error.message, true));
  });
  const body = el('div', { class: 'resource-body' }, el('div', { class: 'resource-filter' },
    el('label', { class: 'search-field' }, icon('search', 18), search), scope, webButton), list);
  function render() {
    const query = search.value.trim().toLocaleLowerCase();
    const projects = scope.value === 'all' ? state.projects : [activeProject()];
    const matched = projects.flatMap(project => project.assets.filter(asset => !query ||
      [asset.name, asset.text, asset.photo?.name, ...Object.values(asset.profile || {}), /^https?:/i.test(asset.url || '') ? asset.url : '']
        .some(field => field?.toLocaleLowerCase().includes(query))).map(asset => ({ project, asset })));
    if (!matched.length) list.replaceChildren(empty('search', query ? '没有匹配的资源' : '作品暂无资源', query ? '可以更换关键词或使用网页检索。' : '导入文件、创建文字或添加链接后，会显示在这里。'));
    else list.replaceChildren(...matched.map(({ project, asset }) => el('div', { class: 'result-row' },
      el('div', { class: 'result-icon' }, icon(kindIcon[asset.type] || 'map', 20)), el('div', { class: 'result-info' }, el('strong', {}, asset.name),
        el('span', {}, `${kindLabel[asset.type] || '思维导图'} · ${project.name}`)),
      [asset.url, asset.photo?.url].some(url => url?.startsWith('/workspaces/') || url?.startsWith('/imports/') || url?.startsWith('/linked/')) &&
        button('显示文件', 'folder', () => desktop.reveal(asset.url || asset.photo.url), 'icon-button', true),
      button('放到画布', 'plus', async event => {
        const action = event.currentTarget;
        const destination = board;
        action.disabled = true;
        try {
          const resource = project.id === destination.project.id ? asset : await trackFileOperation(desktop.copy(project.id, destination.project.id, asset));
          const target = board.project.id === destination.project.id ? board : destination;
          target.addAsset(resource, point, '添加资源到画布');
          if (dialog.contains(action)) closeDialog();
        } catch (error) { toast(error.message, true); }
        finally { action.disabled = false; }
      }))));
  }
  utility('资源检索', 'search', 'resource-dialog', body);
  render();
  search.focus();
}

function comparisonSelection() {
  return board.boxSelected ? board.selectedViews().filter(view => ['image', 'model', 'text', 'chapter', 'design', 'audio', 'video', 'pdf', 'deck'].includes(view.asset.type)) : [];
}

function comparePrompt() {
  const selected = comparisonSelection();
  if (selected.length === 2) { openCompare(...selected); return; }
  if (selected.length < 2) { toast('先框选至少两张可对比的卡片'); return; }
  const makeSelect = (label, choice) => el('label', { class: 'field' }, el('span', {}, label),
    el('select', {}, selected.map(view => el('option', { value: view.card.id, selected: view === choice ? '' : null }, view.asset.name))));
  const fields = [makeSelect('左侧内容', selected[0]), makeSelect('右侧内容', selected[1])];
  utility('选择要对比的内容', 'compare', 'compare-picker', el('div', { class: 'compare-fields' }, fields, el('div', { class: 'dialog-actions' },
    button('开始对比', 'compare', () => {
      const chosen = fields.map(field => board.cards.get(field.querySelector('select').value));
      if (chosen[0] === chosen[1]) { toast('请选择两张不同的卡片'); return; }
      closeDialog();
      openCompare(...chosen);
    }, 'button primary'))));
}

function openCompare(left, right) {
  pauseMedia();
  const cleanup = [];
  const panels = [left, right].map(view => {
    const media = el('div', { class: `compare-media body-${view.asset.type}` });
    applyCardTypography(media, view.card, view.asset);
    cleanup.push(mountContent(media, view.asset, view.card, { compare: true, save, modal, getScale: () => 1 }));
    return el('section', { class: 'compare-panel' }, el('div', { class: 'utility-label' }, icon(kindIcon[view.asset.type], 16), view.asset.name), media);
  });
  utility('并排对比', 'compare', 'compare-dialog', el('div', { class: 'compare-grid' }, panels), [], () => cleanup.forEach(dispose => dispose()));
}

document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.project-picker,.brand')) hideProjects();
  if (!event.target.closest('.context-menu')) hideContext();
}, true);

document.addEventListener('keydown', event => {
  if (event.isComposing) return;
  const inInput = Boolean(event.target.closest?.('input:not([readonly]),textarea:not([readonly]),select,[contenteditable="true"]'));
  const key = event.key.toLowerCase();
  const boundEditor = Boolean(event.target.dataset?.historyField);
  if ((event.ctrlKey || event.metaKey) && !event.altKey && ['z', 'y'].includes(key) &&
      (!inInput || boundEditor) && (!dialog.open || boundEditor)) {
    event.preventDefault();
    stepHistory(key === 'y' || event.shiftKey ? 'redo' : 'undo');
    return;
  }
  if (event.ctrlKey && key === 's') { event.preventDefault(); saveCanvas(); }
  if (key === 'escape' && theme.close()) { event.preventDefault(); theme.control.focus(); return; }
  if (focusView && !dialog.open && key === 'escape') {
    event.preventDefault();
    closeFocus();
    return;
  }
  if (key === 'escape') {
    if (projectPicker) { event.preventDefault(); hideProjects(); brand.focus(); return; }
    if (contextMenu) hideContext();
    else if (!dialog.open && !focusView && !inInput) board?.select(null);
  }
  if (dialog.open || focusView) return;
  if (event.ctrlKey && event.shiftKey && key === 'o') { event.preventDefault(); toggleProjects(event); return; }
  if (!board) {
    if (event.ctrlKey && key === 'o' && desktop.connectWorkspace) { event.preventDefault(); trackFileOperation(connectWorkspace()); }
    return;
  }
  if (event.ctrlKey && key === 'o') { event.preventDefault(); trackFileOperation(chooseImport(board.center())); }
  if (event.ctrlKey && key === 'k') { event.preventDefault(); openResources(); }
  if (event.ctrlKey && event.shiftKey && key === 'c' && !inInput) { event.preventDefault(); comparePrompt(); }
  if (event.ctrlKey && event.shiftKey && key === 'g' && !inInput) {
    event.preventDefault();
    if (!board.project.groups.some(group => board.groupMatchesSelection(group))) editGroup();
  }
  if (key === ' ' && !inInput && !event.target.closest('button,audio,video')) { event.preventDefault(); board.space = true; board.root.classList.add('hand-mode'); }
  if ((key === 'contextmenu' || (event.shiftKey && key === 'f10')) && !inInput) {
    event.preventDefault();
    const { left, top, width, height } = host.getBoundingClientRect();
    showContext({ clientX: left + width * .44, clientY: top + height * .32 }, board.selectedViews()[0], board.center());
    contextMenu?.querySelector('button')?.focus();
  }
});

document.addEventListener('beforeinput', event => {
  if (event.isComposing || !event.target.dataset?.historyField || !['historyUndo', 'historyRedo'].includes(event.inputType)) return;
  if (!event.cancelable) return;
  event.preventDefault();
  stepHistory(event.inputType === 'historyUndo' ? 'undo' : 'redo');
});

function stopHand() {
  if (!board) return;
  board.space = false;
  board.root.classList.remove('hand-mode');
}
document.addEventListener('keyup', event => { if (event.key === ' ') stopHand(); });
window.addEventListener('blur', stopHand);
window.addEventListener('resize', hideContext);
mountProject();
if (activeProject()) save();
