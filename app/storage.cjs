const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const idPattern = '[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}';
const idRegExp = new RegExp(`^${idPattern}$`, 'i');
const mediaRegExp = new RegExp(`^/workspaces/(${idPattern})/files/(${idPattern})/(.+)$`, 'i');
const legacyRegExp = new RegExp(`^/imports/(${idPattern})/(.+)$`, 'i');

function id(value) {
  if (typeof value !== 'string' || !idRegExp.test(value)) throw new Error('工作区或素材编号无效');
  return value;
}

function inside(root, input) {
  const absolute = path.resolve(root, input);
  const relative = path.relative(root, absolute);
  if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error('文件路径不在工作区内');
  }
  return absolute;
}

function relativeMedia(value) {
  const pieces = value.split('/').map(decodeURIComponent);
  if (pieces.some(piece => !piece || piece === '.' || piece === '..' || /[\\/:\u0000]/.test(piece))) {
    throw new Error('素材路径无效');
  }
  return pieces.join(path.sep);
}

async function readJson(file, valid) {
  let invalid = false;
  for (const candidate of [file, `${file}.bak`]) {
    try {
      const data = JSON.parse(await fs.readFile(candidate, 'utf8'));
      if (valid(data)) return data;
      invalid = true;
    } catch (error) {
      if (error instanceof SyntaxError) invalid = true;
      else if (error.code !== 'ENOENT') throw error;
    }
  }
  if (invalid) throw new Error(`无法读取 ${path.basename(file)}`);
  return null;
}

async function writeJson(file, text) {
  const temp = `${file}.tmp`;
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(temp, text, 'utf8');
  try {
    const old = await fs.readFile(file, 'utf8');
    JSON.parse(old);
    await fs.writeFile(`${file}.bak`, old, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  await fs.rename(temp, file);
}

function mapUrls(asset, convert) {
  const next = { ...asset };
  for (const key of ['url', 'mtl']) if (next[key]) next[key] = convert(next[key]);
  if (next.photo) next.photo = mapUrls(next.photo, convert);
  return next;
}

function createStore(dataDir, bundledDir) {
  const workspaceRoot = path.join(dataDir, 'workspaces');
  const oldImports = path.join(dataDir, 'imports');
  const manifest = path.join(dataDir, 'workspaces.json');
  const legacyManifest = path.join(dataDir, 'workspace.json');
  const written = new Map();
  let queue = Promise.resolve();

  const folder = project => path.join(workspaceRoot, id(project));
  const canvasFile = project => path.join(folder(project), '画布.json');
  const prefix = project => `/workspaces/${id(project)}/`;
  const assetPath = (project, asset) => path.join(folder(project), 'files', id(asset));
  const assetUrl = (project, asset, file) => `${prefix(project)}files/${id(asset)}/${file}`;

  function resolveMedia(url) {
    const current = mediaRegExp.exec(url);
    if (current) return inside(assetPath(current[1], current[2]), relativeMedia(current[3]));
    const old = legacyRegExp.exec(url);
    if (old) return inside(path.join(oldImports, old[1]), relativeMedia(old[2]));
    return null;
  }

  async function placeAsset(asset, target, source, copy = false) {
    let next = { ...asset, id: copy ? randomUUID() : id(asset.id) };
    if (asset.photo) next.photo = await placeAsset(asset.photo, target, source, copy);
    const media = mediaRegExp.exec(asset.url);
    const old = legacyRegExp.exec(asset.url);
    const bundled = asset.demo && typeof asset.url === 'string' && asset.url.startsWith('/assets/');
    if (media && media[1] !== source) throw new Error('素材所属工作区不匹配');
    if ((!media && !old && !bundled) || (media && media[1] === target && !copy)) return next;

    const directory = assetPath(target, next.id);
    const file = media?.[3] || old?.[2] || asset.url.slice('/assets/'.length);
    const local = inside(directory, relativeMedia(file));
    try { await fs.access(local); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      const staging = `${directory}.pending-${randomUUID()}`;
      try {
        await fs.mkdir(staging, { recursive: true });
        if (bundled) await fs.copyFile(inside(bundledDir, relativeMedia(file)), inside(staging, relativeMedia(file)));
        else {
          const from = media ? assetPath(media[1], media[2]) : path.join(oldImports, old[1]);
          await fs.access(resolveMedia(asset.url));
          await fs.cp(from, staging, { recursive: true });
        }
        await fs.rename(staging, directory);
      } catch (failure) {
        if (failure.code === 'ENOENT' && !copy) return next;
        throw failure;
      } finally {
        await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
      }
    }
    next.url = assetUrl(target, next.id, file);
    if (next.mtl) {
      const material = mediaRegExp.exec(next.mtl)?.[3] || legacyRegExp.exec(next.mtl)?.[2];
      if (material) next.mtl = assetUrl(target, next.id, material);
    }
    return next;
  }

  function save(state) {
    const pending = queue.then(async () => {
      const { projects, ...settings } = state;
      for (const project of projects) {
        const key = id(project.id);
        const snapshot = JSON.stringify(project);
        if (written.get(key) === snapshot) continue;
        const assets = [];
        for (const asset of project.assets) {
          const local = await placeAsset(asset, key, key);
          assets.push(mapUrls(local, url => url.startsWith(prefix(key)) ? url.slice(prefix(key).length) : url));
        }
        await writeJson(canvasFile(key), JSON.stringify({ ...project, assets }));
        written.set(key, snapshot);
      }
      const index = JSON.stringify({ ...settings, version: 2, projects: projects.map(project => id(project.id)) });
      if (written.get(manifest) !== index) {
        await writeJson(manifest, index);
        written.set(manifest, index);
      }
    });
    queue = pending.catch(() => {});
    return pending;
  }

  async function load() {
    const validState = version => data => data?.version === version && Array.isArray(data.projects) && data.projects.length > 0;
    const state = await readJson(manifest, validState(2)) || await readJson(legacyManifest, validState(1));
    if (!state) return null;
    if (state.version === 1) {
      const projects = await Promise.all(state.projects.map(async project => {
        const assets = await Promise.all(project.assets.map(asset => placeAsset(asset, project.id, project.id)));
        return { ...project, assets, groups: project.groups || [] };
      }));
      const upgraded = { ...state, version: 2, projects };
      await save(upgraded);
      return upgraded;
    }
    const projects = [];
    for (const key of state.projects) {
      const stored = await readJson(canvasFile(key), data => data?.id === key && Array.isArray(data.assets) && Array.isArray(data.cards));
      if (!stored) throw new Error(`找不到工作区 ${key} 的画布文件`);
      const assets = stored.assets.map(asset => mapUrls(asset, url => url.startsWith('files/') ? `${prefix(key)}${url}` : url));
      const project = { ...stored, assets, groups: stored.groups || [] };
      projects.push(project);
      written.set(key, JSON.stringify(project));
    }
    written.set(manifest, JSON.stringify(state));
    return { ...state, projects };
  }

  return { load, save, folder, assetPath, assetUrl, resolveMedia, clone: (source, target, asset) => placeAsset(asset, id(target), id(source), true), drain: () => queue };
}

module.exports = { createStore, inside };
