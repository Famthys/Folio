import { Agenda } from './agenda.mjs';
import { Board, cardName, cardSize, fileNameSuffix } from './board.mjs';
import { markdown, mountContent, syncField, textEditor, textSearch } from './content.mjs';
import { WorkspaceHistory } from './history.mjs';
import { pauseMedia } from './media-player.mjs';
import { mediaType } from './media-types.mjs';
import { previewType } from './preview-types.mjs';
import { emptyState, newCanvas, newProject } from './state.mjs';
import { createThemePicker } from './themes.mjs';
import { applyCardTypography, cardFonts, cardFontSize } from './typography.mjs';
import { button, closeDialog, el, empty, icon, kindIcon, kindLabel, modal, showDialog, toast, uuid } from './ui.mjs';

const desktop = window.desktop;
const host = document.querySelector('#board-host');
const popups = document.querySelector('#popups');
const dialog = document.querySelector('#dialog');
function finishStartup() {
  const splash = document.querySelector('#startup-splash');
  if (!splash) return;
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) { splash.remove(); return; }
  const remove = () => splash.remove();
  splash.addEventListener('animationend', event => { if (event.target === splash) remove(); });
  splash.classList.add('is-ready');
  setTimeout(remove, 240);
}

let state;
try { state = await desktop.load() || emptyState(); }
catch (error) {
  host.append(empty('folder', '无法打开工程数据', error.message));
  document.querySelector('#window-controls').append(button('关闭窗口', 'close', () => desktop.window('close'), 'window-button window-close', true));
  desktop.onClose(() => desktop.window('close'));
  finishStartup();
  throw error;
}
state.agendaOpen ??= false;
state.agendaCollapsed ??= false;
function prepareProject(project) {
  let changed = project.groups == null || project.checklist == null || project.events == null;
  project.groups ??= [];
  project.checklist ??= {};
  project.events ??= [];
  for (const asset of project.assets) {
    if (asset.type !== 'file' || !asset.url) continue;
    const type = mediaType(asset.ext) || previewType(asset.ext);
    if (type) { asset.type = type; changed = true; }
  }
  return changed;
}
const migratedOnStartup = state.projects.reduce((changed, project) => prepareProject(project) || changed, false);
const activeProject = () => state.projects.find(item => item.id === state.active) || state.projects[0];
let board;
let workspacePath = [];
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
    confirmRemoval,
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
const projectName = el('nav', { class: 'window-project', id: 'window-project', 'aria-label': '当前工作区' });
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
  const scope = board.scope;
  validateWorkspacePath(project);
  if (workspacePath.at(-1) !== scope) {
    mountProject();
    toast(`${direction === 'undo' ? '已撤回' : '已重做'}${entry.label}`);
    return;
  }
  const canvasPatches = entry.patches.flatMap(patch => {
    const [root, id, field] = patch.path;
    if (root === 'assets' && field === 'canvas') return scope?.id === id ? [{ ...patch, path: patch.path.slice(3) }] : [];
    return scope && ['cards', 'groups', 'connections'].includes(root) ? [] : [patch];
  });
  board.syncHistory(canvasPatches);
  for (const { path } of entry.patches) {
    if (path[0] !== 'assets' || !['profile', 'text'].includes(path[2])) continue;
    const asset = project.assets.find(item => item.id === path[1]);
    if (asset) syncField(document, asset, path.slice(2).join('.'), entry.caret?.[direction === 'undo' ? 'before' : 'after']);
  }
  if (entry.patches.some(({ path }) => ['checklist', 'events'].includes(path[0]))) renderAgenda();
  if (entry.patches.some(({ path }) => path[0] === 'name' || path[0] === 'assets')) updateProjectName();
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
  const project = activeProject();
  if (!project) { projectName.replaceChildren(); return; }
  const names = [project.name, ...workspacePath.map(scope => scope.name)];
  projectName.replaceChildren(...names.flatMap((name, depth) => [
    depth ? el('span', { class: 'workspace-separator', 'aria-hidden': 'true' }, ' / ') : null,
    depth === names.length - 1 ? el('span', { title: name, 'aria-current': 'location' }, name)
      : button(name, null, () => navigateWorkspace(depth), 'workspace-crumb')
  ]).filter(Boolean));
}

function validateWorkspacePath(project) {
  let canvas = project;
  workspacePath = workspacePath.flatMap((scope, index) => {
    if (!canvas || !canvas.cards.some(card => card.asset === scope.id)) { canvas = null; return []; }
    const asset = project.assets.find(item => item.id === scope.id);
    if (!asset?.canvas) { canvas = null; return []; }
    canvas = asset.canvas;
    return [asset];
  });
}

function navigateWorkspace(depth) {
  workspacePath = workspacePath.slice(0, depth);
  mountProject();
  board?.root.focus({ preventScroll: true });
}

function openCard(view) {
  if (view.asset.type !== 'workspace') { openFocus(view); return; }
  if (dialog.open || board.cards.get(view.card.id) !== view || !view.asset.canvas) return;
  workspacePath.push(view.asset);
  mountProject();
  board.root.focus({ preventScroll: true });
}

function mountProject() {
  const project = activeProject();
  if (board?.project !== project) workspacePath = [];
  else validateWorkspacePath(project);
  if (board) history.separate(board.project);
  hideContext();
  hideProjects();
  closeFocus(false);
  board?.destroy();
  board = undefined;
  updateProjectName();
  const scope = workspacePath.at(-1);
  if (project) board = new Board(host, project, { save, modal, scope, ...editorOptions(project),
    track: (label, paths, settings) => track(project, label, paths.map(path =>
      scope && ['cards', 'groups', 'connections'].includes(path[0]) ? ['assets', scope.id, 'canvas', ...path] : path), settings),
    reserve: () => state.agendaOpen && !state.agendaCollapsed && !state.agendaPosition,
    commands: { exit: () => navigateWorkspace(workspacePath.length - 1), pick: point => trackFileOperation(chooseImport(point)),
      import: (files, point) => trackFileOperation(importFiles(point, files)), menu: showContext,
      focus: openCard, photo: choosePhoto, rename: renameAsset, editConnection,
      deleteConnection: confirmDeleteConnection } });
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
      }, 'project-select')),
    desktop.checkUpdate && el('div', { class: 'project-folder' }, button('检查更新', 'download', checkForUpdate, 'project-select')));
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

async function checkForUpdate() {
  hideProjects();
  if (dialog.open) return;
  const status = el('p', { class: 'dialog-detail', role: 'status' }, '正在检查 GitHub 发布版本…');
  const body = el('div', { class: 'dialog-form' }, status);
  utility('检查更新', 'download', '', body);
  try {
    const result = await desktop.checkUpdate();
    if (!dialog.contains(body)) return;
    const messages = {
      current: '已是最新版本',
      available: '有可用更新',
      'local-newer': '本机版本比 GitHub 发布版本更新',
      unpublished: 'GitHub 还没有发布正式版本',
      timeout: '连接 GitHub 超时',
      unavailable: '暂时无法读取 GitHub 版本'
    };
    status.textContent = messages[result.status] || messages.unavailable;
    body.append(el('p', { class: 'dialog-detail' }, `当前版本 ${result.current}${result.latest ? ` · GitHub ${result.latest}` : ''}`));
    if (result.status !== 'current') body.append(el('div', { class: 'dialog-actions' },
      button(result.status === 'available' ? '查看并下载' : '打开发布页', 'globe',
        () => desktop.web(result.url).catch(error => toast(error.message, true)), 'button primary')));
  } catch {
    if (dialog.contains(body)) status.textContent = '检查更新失败，请稍后重试。';
  }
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
    const destination = board?.canvas === origin.canvas ? board : origin;
    if (origin.scope && !origin.project.assets.includes(origin.scope)) return;
    const rowWidth = Math.max(650, destination.size().x * .8 / destination.camera.k);
    const gap = 28;
    let x = 0, y = 0, rowHeight = 0;
    const entries = assets.map(asset => {
      if (asset.type === 'text' && asset.text.length >= 2000) asset.type = 'chapter';
      const [width, height] = cardSize(asset);
      if (x && x + width > rowWidth) {
        x = 0;
        y += rowHeight + gap;
        rowHeight = 0;
      }
      const entry = { asset, point: { x: point.x + x, y: point.y + y } };
      x += width + gap;
      rowHeight = Math.max(rowHeight, height);
      return entry;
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

async function editWorkspace(point, view) {
  const source = board;
  const asset = view?.asset;
  const result = await modal(asset ? '编辑子工作区' : '新建子工作区', [
    { name: 'name', label: '标题', value: asset?.name, max: 100 },
    { name: 'synopsis', label: '梗概', value: asset?.synopsis, required: false, max: 400, multiline: true }
  ], asset ? '保存' : '新建');
  const name = result?.name.trim();
  if (!name || board !== source) return;
  const synopsis = result.synopsis.trim();
  if (asset) {
    const done = track(source.project, '编辑子工作区', [['assets', asset.id, 'name'], ['assets', asset.id, 'synopsis']]);
    Object.assign(asset, { name, synopsis });
    source.remount(view);
    done();
  } else {
    const created = source.addAsset({ id: uuid(), type: 'workspace', name, synopsis, parent: source.scope?.id || null,
      canvas: newCanvas() }, point, '新建子工作区');
    created.header.focus({ preventScroll: true });
  }
}

function hideContext() {
  contextSubmenu?.remove();
  contextSubmenu = undefined;
  contextMenu?.remove();
  contextMenu = undefined;
}

function showContext(event, view, point, frameGroup, relation) {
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
      entry('思维导图', 'map', () => addMind(point)), entry('子工作区', 'folder', () => editWorkspace(point)));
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

  const matchedGroup = frameGroup || board.canvas.groups.find(group => board.groupMatchesSelection(group));
  const selectionActions = [];
  if (board.boxSelected && board.selection.size === 2) {
    const [first, second] = board.selection;
    const wire = board.connectionBetween(first, second);
    if (wire) selectionActions.push(entry('编辑关系', 'link', () => editConnection(wire)),
      entry('移除连线', 'close', () => board.removeConnection(wire)));
    else selectionActions.push(entry('连接卡片', 'link', () => board.connect(first, second)));
  }
  if (comparisonSelection().length >= 2) selectionActions.push(entry('并排对比', 'compare', comparePrompt, 'Ctrl+Shift+C'));
  if (board.selection.size >= 2 && !matchedGroup) selectionActions.push(entry('新建分组', 'board', () => editGroup(), 'Ctrl+Shift+G'));
  if (matchedGroup) selectionActions.push(entry('分组设置', 'edit', () => editGroup(matchedGroup)),
    entry('取消分组', 'close', () => board.ungroup(matchedGroup)));
  let items;
  if (relation) items = [entry('编辑关系', 'edit', () => editConnection(relation), 'Enter'),
    entry('移除连线', 'close', () => board.removeConnection(relation), 'X')];
  else if (frameGroup) items = selectionActions;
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
      const done = board.options.track(label, [['cards', view.card.id]]);
      update();
      done();
    };
    const special = [];
    const sourceFile = view.asset.type === 'design' ? view.asset.photo?.url : view.asset.url;
    if (desktop.editFile && /^\/(linked|workspaces)\//.test(sourceFile || '')) special.push(
      entry(view.asset.type === 'design' ? '编辑原图' : '编辑', 'edit',
        () => desktop.editFile(sourceFile).catch(error => toast(error.message, true))));
    if (['pdf', 'deck'].includes(view.asset.type) || view.asset.ext === 'blend') {
      special.push(entry('在文件夹中查看', 'folder', () => desktop.reveal(view.asset.url)));
    }
    if (view.asset.type === 'text') special.push(entry('专注写作', 'note', () => openWriting(view.asset)),
      entry('转为详细文本', 'note', () => board.changeTextType(view.asset, 'chapter')),
      entry(view.card.mode === 'markdown' ? '编辑文字' : '显示 Markdown 预览', 'align', () => editCard('切换文本显示方式', () => {
        view.card.mode = view.card.mode === 'markdown' ? null : 'markdown';
        board.remount(view);
      })));
    if (view.asset.type === 'chapter') special.push(entry(view.card.expanded ? '折叠正文' : '展开正文', 'note', () => board.toggleCard(view)),
      entry('转为说明文本', 'note', () => board.changeTextType(view.asset, 'text')));
    if (view.asset.type === 'workspace') special.push(entry('编辑子工作区', 'edit', () => editWorkspace(point, view)),
      entry(view.card.expanded === false ? '展开梗概' : '折叠梗概', 'note', () => board.toggleCard(view)));
    items = [...selectionActions, selectionActions.length && sep(),
      entry(view.asset.type === 'workspace' ? '进入子工作区' : '全画布查看', view.asset.type === 'workspace' ? 'folder' : 'fit', () => openCard(view), 'Enter'),
      ...special, sep(),
      entry('文字样式', 'edit', () => editTypography(view)), sep(),
      entry('删除卡片', 'close', () => confirmDeleteCards(view), 'X', 'danger')];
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

function confirmRemoval(title, detail) {
  if (dialog.open) return Promise.resolve(false);
  const cancel = button('取消', null, () => closeDialog(false));
  const accept = button('删除', null, () => closeDialog(true), 'button destructive');
  const content = el('div', { class: 'dialog-form' },
    el('div', { class: 'dialog-title' }, el('h2', {}, title)),
    detail && el('p', { class: 'dialog-detail' }, detail),
    el('div', { class: 'dialog-actions' }, cancel, accept));
  return new Promise(resolve => { showDialog(content, '', resolve); cancel.focus(); });
}

async function confirmDeleteCards(view, onlyThisCard = false) {
  const source = board;
  if (!source || source.cards.get(view.card.id) !== view) return;
  const ids = !onlyThisCard && source.selection.has(view.card.id) ? [...source.selection] : [view.card.id];
  const title = ids.length === 1 ? `删除「${cardName(view.asset)}」？` : `删除选中的 ${ids.length} 张卡片？`;
  const confirmed = await confirmRemoval(title, '卡片会从当前画布移除，源文件保留。');
  if (!confirmed || board !== source) return;
  if (focusView && ids.includes(focusView.view.card.id)) closeFocus(false);
  const count = source.removeCards(ids);
  if (count) {
    source.root.focus({ preventScroll: true });
    toast(`已删除 ${count} 张卡片，可撤回`);
  }
}

async function confirmDeleteConnection(wire) {
  const source = board;
  if (!source || !await confirmRemoval('删除这条连线？') || board !== source || !source.canvas.connections.includes(wire)) return;
  source.removeConnection(wire);
  source.root.focus({ preventScroll: true });
}

async function editConnection(wire) {
  const source = board;
  if (!source || dialog.open) return;
  const from = source.cards.get(wire.from), to = source.cards.get(wire.to);
  if (!from || !to) return;
  const label = el('input', { value: wire.label || '', maxlength: 24, placeholder: '如 参考、延伸、前置' });
  const direction = el('select', {}, [
    ['none', '无箭头'], ['forward', '起点 → 终点'], ['backward', '起点 ← 终点'], ['both', '起点 ↔ 终点']
  ].map(([value, text]) => el('option', { value }, text)));
  direction.value = wire.direction || 'none';
  const style = el('select', {}, [['solid', '实线'], ['dashed', '虚线']].map(([value, text]) => el('option', { value }, text)));
  style.value = wire.style || 'solid';
  const form = el('form', { class: 'dialog-form', onsubmit: event => {
    event.preventDefault();
    closeDialog({ label: label.value.trim(), direction: direction.value, style: style.value });
  } }, el('div', { class: 'dialog-title' }, el('h2', {}, '编辑关系')),
  el('div', { class: 'relation-pair' }, el('span', { title: cardName(from.asset) }, cardName(from.asset)),
    icon('link', 15), el('span', { title: cardName(to.asset) }, cardName(to.asset))),
  el('label', { class: 'field' }, '关系说明', label),
  el('div', { class: 'group-style-fields' }, el('label', { class: 'field' }, '方向', direction),
    el('label', { class: 'field' }, '线型', style)),
  el('div', { class: 'dialog-actions' }, button('取消', null, () => closeDialog()),
    el('button', { type: 'submit', class: 'button primary' }, '保存')));
  const result = await new Promise(resolve => { showDialog(form, '', resolve); label.focus(); });
  if (!result || board !== source || !source.canvas.connections.includes(wire)) return;
  const done = source.options.track('编辑卡片关系', [['connections', wire.id]]);
  Object.assign(wire, result);
  source.selectConnection(wire.id);
  source.renderConnections();
  source.connectionPaths.find(entry => entry.wire === wire)?.group.focus({ preventScroll: true });
  done();
}

async function editGroup(group) {
  const source = board;
  const selected = [...source.selection];
  if (!group && selected.length < 2) { toast('先框选至少两张卡片'); return; }
  const name = el('input', { required: '', maxlength: 60, value: group?.name || `分组 ${source.canvas.groups.length + 1}` });
  const style = el('select', {}, [['solid', '实线'], ['dashed', '虚线'], ['dotted', '点线']]
    .map(([value, label]) => el('option', { value }, label)));
  style.value = group?.border?.style || 'solid';
  const width = el('select', {}, [1, 2, 3].map(value => el('option', { value }, `${value} px`)));
  width.value = group?.border?.width || 1;
  const color = el('input', { type: 'color', value: group?.border?.color || '#839f93', 'aria-label': '自定义边框颜色' });
  const colorMode = el('select', { onchange: () => { color.hidden = colorMode.value !== 'custom'; } },
    el('option', { value: 'theme' }, '跟随主题'), el('option', { value: 'custom' }, '自定义'));
  colorMode.value = group?.border?.color ? 'custom' : 'theme';
  color.hidden = colorMode.value !== 'custom';
  const form = el('form', { class: 'dialog-form', onsubmit: event => {
    event.preventDefault();
    if (!name.value.trim()) { name.focus(); return; }
    closeDialog({ name: name.value.trim(), border: {
      style: style.value, width: Number(width.value), color: colorMode.value === 'custom' ? color.value : null
    } });
  } }, el('div', { class: 'dialog-title' }, el('h2', {}, group ? '分组设置' : '新建分组')),
  el('label', { class: 'field' }, '分组名称', name),
  el('div', { class: 'group-style-fields' }, el('label', { class: 'field' }, '边框线型', style),
    el('label', { class: 'field' }, '边框粗细', width)),
  el('div', { class: 'group-color-fields' }, el('label', { class: 'field' }, '边框颜色', colorMode), color),
  el('div', { class: 'dialog-actions' }, button('取消', null, () => closeDialog()),
    el('button', { type: 'submit', class: 'button primary' }, group ? '保存' : '新建')));
  const result = await new Promise(resolve => showDialog(form, '', resolve));
  if (!result || board !== source) return;
  if (group) {
    const done = source.options.track('修改分组设置', [['groups', group.id]]);
    Object.assign(group, result);
    source.renderGroups();
    done();
  } else source.createGroup(result.name, selected, result.border);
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
    el('header', { class: 'focus-header' }, icon(kindIcon[asset.type], 19), el('h2', {}, cardName(asset)), editText, exportText, close), media);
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
  let prefix = value.trim();
  const suffix = fileNameSuffix(view.asset);
  if (suffix && prefix.toLowerCase().endsWith(suffix.toLowerCase())) prefix = prefix.slice(0, -suffix.length).trimEnd();
  if (!prefix) return;
  const name = prefix + suffix;
  if (name === view.asset.name) return;
  const done = track(project, '重命名卡片', [['assets', view.asset.id, 'name']]);
  view.asset.name = name;
  for (const card of board.cards.values()) {
    if (card.asset !== view.asset) continue;
    board.syncTitle(card);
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
  const done = current.options.track('调整卡片文字样式', [['cards', card.id, 'fontFamily'], ['cards', card.id, 'fontSize']]);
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
    const matched = projects.flatMap(project => project.assets.filter(asset =>
      (asset.type !== 'workspace' || (project === board.project && asset.parent === (board.scope?.id || null))) &&
      (!query || [asset.name, asset.text, asset.synopsis, asset.photo?.name, ...Object.values(asset.profile || {}), /^https?:/i.test(asset.url || '') ? asset.url : '']
        .some(field => field?.toLocaleLowerCase().includes(query)))).map(asset => ({ project, asset })));
    if (!matched.length) list.replaceChildren(empty('search', query ? '没有匹配的资源' : '作品暂无资源', query ? '可以更换关键词或使用网页检索。' : '导入文件、创建文字或添加链接后，会显示在这里。'));
    else list.replaceChildren(...matched.map(({ project, asset }) => el('div', { class: 'result-row' },
      el('div', { class: 'result-icon' }, icon(kindIcon[asset.type] || 'map', 20)), el('div', { class: 'result-info' }, el('strong', {}, asset.name),
        el('span', {}, `${kindLabel[asset.type] || '思维导图'} · ${project.name}`)),
      [asset.url, asset.photo?.url].some(url => url?.startsWith('/workspaces/') || url?.startsWith('/imports/') || url?.startsWith('/linked/')) &&
        button('显示文件', 'folder', () => desktop.reveal(asset.url || asset.photo.url), 'icon-button', true),
      button(asset.type === 'workspace' && board.canvas.cards.some(card => card.asset === asset.id) ? '进入' : '放到画布',
        asset.type === 'workspace' ? 'folder' : 'plus', async event => {
        const action = event.currentTarget;
        const destination = board;
        action.disabled = true;
        try {
          const resource = project.id === destination.project.id ? asset : await trackFileOperation(desktop.copy(project.id, destination.project.id, asset));
          const target = board?.canvas === destination.canvas ? board : destination;
          if (destination.scope && !destination.project.assets.includes(destination.scope)) return;
          const existing = resource.type === 'workspace' && [...target.cards.values()].find(view => view.asset === resource);
          if (dialog.contains(action)) closeDialog();
          if (existing) openCard(existing);
          else target.addAsset(resource, point, '添加资源到画布');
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
    el('select', {}, selected.map(view => el('option', { value: view.card.id, selected: view === choice ? '' : null }, cardName(view.asset)))));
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
    return el('section', { class: 'compare-panel' }, el('div', { class: 'utility-label' }, icon(kindIcon[view.asset.type], 16), cardName(view.asset)), media);
  });
  utility('并排对比', 'compare', 'compare-dialog', el('div', { class: 'compare-grid' }, panels), [], () => cleanup.forEach(dispose => dispose()));
}

document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.project-picker,.brand')) hideProjects();
  if (!event.target.closest('.context-menu')) hideContext();
}, true);

document.addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229) return;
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
  if (!dialog.open && !inInput && !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey) {
    if (key === 'x' && !event.repeat && !contextMenu && !projectPicker && board &&
        !event.target.closest?.('#popups,.theme-panel')) {
      const current = focusView?.view;
      const wire = !current && board.canvas.connections.find(item => item.id === board.selectedConnection);
      const card = current || board.selectedViews()[0];
      if (wire || card) {
        event.preventDefault();
        if (wire) void confirmDeleteConnection(wire);
        else void confirmDeleteCards(card, Boolean(current));
        return;
      }
    }
    if (key === 'f' && !focusView && !contextMenu && !projectPicker && board?.focusSelection()) {
      event.preventDefault();
      return;
    }
  }
  if (dialog.open || focusView) return;
  if (event.ctrlKey && event.shiftKey && key === 'o') { event.preventDefault(); toggleProjects(event); return; }
  if (!board) {
    if (event.ctrlKey && key === 'o' && desktop.connectWorkspace) { event.preventDefault(); trackFileOperation(connectWorkspace()); }
    return;
  }
  if (event.ctrlKey && !event.altKey && !event.shiftKey && key === 'a' && !inInput) {
    event.preventDefault();
    hideContext();
    hideProjects();
    theme.close();
    board.selectAll();
    return;
  }
  if (event.ctrlKey && key === 'o') { event.preventDefault(); trackFileOperation(chooseImport(board.center())); }
  if (event.ctrlKey && key === 'k') { event.preventDefault(); openResources(); }
  if (event.ctrlKey && event.shiftKey && key === 'c' && !inInput) { event.preventDefault(); comparePrompt(); }
  if (event.ctrlKey && event.shiftKey && key === 'g' && !inInput) {
    event.preventDefault();
    if (!board.canvas.groups.some(group => board.groupMatchesSelection(group))) editGroup();
  }
  if (key === ' ' && !inInput && !event.target.closest('button,audio,video')) { event.preventDefault(); board.space = true; board.root.classList.add('hand-mode'); }
  if ((key === 'contextmenu' || (event.shiftKey && key === 'f10')) && !inInput) {
    event.preventDefault();
    const { left, top, width, height } = host.getBoundingClientRect();
    const wire = board.canvas.connections.find(item => item.id === board.selectedConnection);
    showContext({ clientX: left + width * .44, clientY: top + height * .32 }, board.selectedViews()[0], board.center(), null, wire);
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
try {
  mountProject();
  if (migratedOnStartup) save();
} finally {
  finishStartup();
}
