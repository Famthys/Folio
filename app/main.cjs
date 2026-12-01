const { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { createStore, inside } = require('./storage.cjs');
const { streamMedia } = require('./media-stream.cjs');
const { mediaExtensions, mediaMime, mediaType } = require('./media-types.mjs');
const { previewType } = require('./preview-types.mjs');
const { createModelPreview, rememberBlendSource } = require('./preview-model.cjs');

protocol.registerSchemesAsPrivileged([{ scheme: 'studio', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true
} }]);

const testing = process.env.ZUOPINTAI_TEST_DIR;
app.setPath('userData', testing || path.join(app.getPath('appData'), 'Zuopintai'));
app.setAppUserModelId('studio.zuopintai.desktop');
const dataDir = app.getPath('userData');
const store = createStore(dataDir, path.join(__dirname, 'assets'));
const previews = createModelPreview(dataDir, store);
const images = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg', 'ico']);
const models = new Set(['glb', 'gltf', 'obj', 'stl', 'ply']);
const writing = new Set(['md', 'markdown', 'txt', 'csv', 'json', 'log']);
let mainWindow;

function localReference(input) {
  if (/^(data:|blob:)/i.test(input)) return null;
  const decoded = decodeURIComponent(input);
  if (!decoded || /[:\\?#\u0000]/.test(decoded) || decoded.startsWith('/') || decoded.split('/').includes('..')) {
    throw new Error('模型依赖必须位于模型所在的文件夹内');
  }
  return decoded;
}

async function copyReferences(ext, source, directory, bytes) {
  const copy = async (reference, from = '', to = '') => {
    const relative = localReference(reference);
    if (!relative) return null;
    const original = inside(path.dirname(source), path.join(from, relative));
    const destination = inside(directory, path.join(to, relative));
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(original, destination);
    return { original, relative };
  };
  if (ext === 'gltf') {
    const gltf = JSON.parse(bytes.replace(/^\uFEFF/, ''));
    const references = [...(gltf.buffers || []), ...(gltf.images || [])].map(item => item.uri).filter(Boolean);
    for (const uri of new Set(references)) await copy(uri);
  }
  if (ext === 'obj') {
    const material = bytes.match(/^\s*mtllib\s+([^\r\n]+)$/m)?.[1].trim();
    if (material) {
      const entry = await copy(material);
      if (entry) {
        const mtl = await fs.readFile(entry.original, 'utf8');
        const subdir = path.dirname(entry.relative);
        const textures = mtl.matchAll(/^\s*(?:map_\S+|bump|disp|norm)\s+([^\r\n]+)$/gmi);
        for (const [, contents] of textures) {
          const name = contents.startsWith('-') ? contents.trim().split(/\s+/).at(-1) : contents.trim();
          await copy(name, subdir, subdir);
        }
        return entry.relative.split(/[\\/]/).map(encodeURIComponent).join('/');
      }
    }
  }
  return undefined;
}

async function importOne(project, source, scope) {
  const stat = await fs.stat(source);
  if (!stat.isFile()) throw new Error('请选择单个文件');
  const name = path.basename(source);
  const ext = path.extname(name).slice(1).toLowerCase();
  const id = randomUUID();
  const media = mediaType(ext);
  const type = media || previewType(ext) || (images.has(ext) ? 'image' : models.has(ext) ? 'model' : writing.has(ext) ? 'text' : 'file');
  if (scope === true && type !== 'image') throw new Error('请为设计卡选择图片');
  if (scope === 'media' && !media) throw new Error('请选择视频或音频文件');
  const maxText = 3 * 1024 * 1024;
  const editable = type === 'text' && stat.size <= maxText;
  let bytes;
  if (editable || ext === 'gltf' || ext === 'obj') bytes = await fs.readFile(source, 'utf8');
  const directory = store.assetPath(project, id);
  const staging = `${directory}.pending`;
  const file = name;
  let mtlFile;
  await fs.mkdir(staging, { recursive: true });
  try {
    await fs.copyFile(source, path.join(staging, file));
    mtlFile = await copyReferences(ext, source, staging, bytes);
    if (ext === 'blend') await rememberBlendSource(staging, source);
    await fs.rename(staging, directory);
  } finally {
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
  }
  return {
    id, name, ext, type: type === 'text' && !editable ? 'file' : type,
    size: stat.size, url: store.assetUrl(project, id, encodeURIComponent(file)), mtl: mtlFile && store.assetUrl(project, id, mtlFile),
    text: editable ? bytes.replace(/^\uFEFF/, '') : undefined, added: Date.now()
  };
}

async function importFiles(project, files, scope = false) {
  const assets = [];
  const issues = [];
  for (const filename of files) {
    if (typeof filename !== 'string' || !path.isAbsolute(filename)) continue;
    try { assets.push(await importOne(project, filename, scope)); }
    catch (error) {
      const detail = error.code === 'ENOENT' ? '缺少模型依赖或文件已移动' : error.message;
      issues.push(`${path.basename(filename)}：${detail}`);
    }
  }
  return { assets, issues };
}

function makeWindow() {
  const win = new BrowserWindow({
    width: 1460, height: 910, minWidth: 860, minHeight: 560, frame: false,
    backgroundColor: '#141820', show: false, title: '作品台', icon: path.join(__dirname, 'assets', 'app.png'), webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, spellcheck: false, backgroundThrottling: !testing, offscreen: Boolean(testing)
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
  win.on('maximize', () => win.webContents.send('window:maximized', true));
  win.on('unmaximize', () => win.webContents.send('window:maximized', false));
  win.on('close', event => {
    if (win.closeApproved || win.webContents.isDestroyed() || win.webContents.isLoadingMainFrame()) return;
    event.preventDefault();
    win.webContents.send('window:flush');
  });
  win.once('ready-to-show', () => { if (!testing || process.env.ZUOPINTAI_SHOW_TEST === '1') win.show(); });
  win.loadURL('studio://app/index.html');
  return win;
}

const ownerWindow = event => BrowserWindow.fromWebContents(event.sender);
const exportName = name => String(name).replace(/[<>:"/\\|?*\x00-\x1F]/g, '-').slice(0, 120) || '笔记';
ipcMain.handle('state:load', store.load);
ipcMain.handle('state:save', (_event, state) => store.save(state));
ipcMain.handle('workspace:reveal', async (_event, project) => {
  const error = await shell.openPath(store.folder(project));
  if (error) throw new Error(error);
});
ipcMain.handle('asset:pick', async (event, project, scope) => {
  let options = scope === true
    ? { title: '选择设计卡图片', properties: ['openFile'], filters: [{ name: '图片', extensions: [...images] }] }
    : { title: '导入到作品台', properties: ['openFile', 'multiSelections'] };
  if (scope === 'media') options = { ...options, title: '导入本地视/音', filters: [{ name: '视频与音频', extensions: mediaExtensions }] };
  const result = await dialog.showOpenDialog(ownerWindow(event), options);
  return importFiles(project, result.filePaths, scope);
});
ipcMain.handle('asset:import', (_event, project, files, scope) => importFiles(project, files, scope));
ipcMain.handle('asset:copy', (_event, source, target, asset) => store.clone(source, target, asset));
ipcMain.handle('preview:blend', (_event, url) => previews.create(url));
ipcMain.handle('asset:reveal', async (_event, url) => {
  const file = typeof url === 'string' && store.resolveMedia(url);
  if (file) shell.showItemInFolder(file);
});
ipcMain.handle('action:web', async (_event, input) => {
  const url = new URL(input);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('请输入 HTTP 或 HTTPS 链接');
  await shell.openExternal(url.href);
});
ipcMain.handle('action:export', async (event, name, content) => {
  const result = await dialog.showSaveDialog(ownerWindow(event), {
    title: '导出写作内容', defaultPath: `${exportName(name).replace(/\.(md|txt)$/i, '')}.md`,
    filters: [{ name: 'Markdown', extensions: ['md'] }, { name: '纯文本', extensions: ['txt'] }]
  });
  if (result.canceled) return false;
  await fs.writeFile(result.filePath, content, 'utf8');
  return true;
});
ipcMain.on('window:command', async (event, command) => {
  const win = ownerWindow(event);
  if (command === 'minimize') win.minimize();
  if (command === 'maximize') win.isMaximized() ? win.unmaximize() : win.maximize();
  if (command === 'close') {
    await store.drain();
    win.closeApproved = true;
    win.close();
  }
});

if (!testing && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });
  app.whenReady().then(() => {
    protocol.handle('studio', request => {
      const { pathname, hostname } = new URL(request.url);
      if (hostname !== 'app') return new Response('', { status: 404 });
      try {
        if (pathname.startsWith('/workspaces/') || pathname.startsWith('/imports/')) {
          const file = store.resolveMedia(pathname);
          if (!file) return new Response('', { status: 404 });
          const extension = path.extname(file).slice(1).toLowerCase();
          const mime = extension === 'pdf' ? 'application/pdf' : mediaMime(extension);
          return mime ? streamMedia(file, request, mime) : net.fetch(pathToFileURL(file).href);
        }
        if (pathname.startsWith('/preview-cache/')) {
          const file = previews.locate(pathname);
          return file ? net.fetch(pathToFileURL(file).href) : new Response(null, { status: 404 });
        }
        const target = decodeURIComponent(pathname).slice(1) || 'index.html';
        if (target.includes('\\') || target.includes('\u0000')) return new Response('', { status: 403 });
        return net.fetch(pathToFileURL(inside(__dirname, target)).href);
      } catch {
        return new Response('', { status: 404 });
      }
    });
    mainWindow = makeWindow();
  });
}
app.on('window-all-closed', () => app.quit());
