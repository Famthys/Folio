const { execFile } = require('node:child_process');
const { createHash } = require('node:crypto');
const { createReadStream } = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);
const sourceRecord = '.blend-source.json';

async function rememberBlendSource(directory, source) {
  await fs.writeFile(path.join(directory, sourceRecord), JSON.stringify({ source }), 'utf8');
}

async function sourceHint(copy) {
  try {
    const { source } = JSON.parse(await fs.readFile(path.join(path.dirname(copy), sourceRecord), 'utf8'));
    if (typeof source === 'string' && path.isAbsolute(source) && path.extname(source).toLowerCase() === '.blend') return source;
  } catch { /* Preview the copy when no original path was captured. */ }
  return '';
}

async function digest(file) {
  const hash = createHash('sha256');
  for await (const block of createReadStream(file)) hash.update(block);
  return hash.digest('hex');
}

async function conversionInput(copy, hint, size) {
  if (!hint || hint.toLowerCase() === copy.toLowerCase()) return copy;
  try {
    const original = await fs.stat(hint);
    if (!original.isFile() || original.size !== size) return copy;
    const [a, b] = await Promise.all([digest(copy), digest(hint)]);
    if (a === b) return hint;
  } catch { /* The local copy is the authoritative version. */ }
  return copy;
}

async function findBlender() {
  const roots = [...new Set([process.env.ProgramW6432, process.env.ProgramFiles].filter(Boolean))];
  for (const root of roots) {
    const directory = path.join(root, 'Blender Foundation');
    let versions;
    try { versions = await fs.readdir(directory, { withFileTypes: true }); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    const names = versions.filter(item => item.isDirectory() && /^Blender\s+\d/.test(item.name)).map(item => item.name);
    names.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const name of names) {
      const executable = path.join(directory, name, 'blender.exe');
      try { await fs.access(executable); return executable; } catch { /* Check the next installation. */ }
    }
  }
  throw new Error('可安装 Blender 后重试，或导入 GLB 直接预览。');
}

function createModelPreview(dataDir, store) {
  const cache = path.join(dataDir, 'preview-cache', 'models');
  const running = new Map();
  let queue = Promise.resolve();

  async function create(url) {
    const source = typeof url === 'string' ? store.resolveMedia(url) : null;
    if (!source || path.extname(source).toLowerCase() !== '.blend') throw new Error('请选择工作区中的 BLEND 文件。');
    const details = await fs.stat(source);
    if (!details.isFile()) throw new Error('找不到模型文件。');
    const hint = await sourceHint(source);
    const key = createHash('sha256').update(JSON.stringify(['blend-static-2', source.toLowerCase(), details.size, details.mtimeMs, hint])).digest('hex');
    const result = path.join(cache, `${key}.glb`);
    const preview = `/preview-cache/models/${key}.glb`;
    try { if ((await fs.stat(result)).size > 20) return preview; }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (running.has(key)) return running.get(key);

    const job = queue.then(async () => {
      const blender = await findBlender();
      const input = await conversionInput(source, hint, details.size);
      await fs.mkdir(cache, { recursive: true });
      const staging = path.join(cache, `${key}.${process.pid}.tmp.glb`);
      try {
        await run(blender, ['--background', '--factory-startup', '--disable-autoexec', '--threads', '2',
          input, '--python-exit-code', '11', '--python', path.join(__dirname, 'export-blend.py'), '--', staging],
          { windowsHide: true, timeout: 150000, maxBuffer: 2 * 1024 * 1024 });
        if ((await fs.stat(staging)).size <= 20) throw new Error('预览文件为空');
        await fs.rename(staging, result);
        return preview;
      } catch (error) {
        const detail = error.stdout?.split(/\r?\n/).find(line => /Cannot read|^Error:|^RuntimeError:/.test(line.trim()))?.trim();
        throw new Error(error.killed ? '模型转换超时。' : `Blender 没有生成预览${detail ? `（${detail.slice(0, 150)}）` : '。'}`);
      } finally {
        await fs.rm(staging, { force: true }).catch(() => {});
      }
    });
    running.set(key, job);
    queue = job.catch(() => {});
    try { return await job; } finally { running.delete(key); }
  }

  function locate(url) {
    const match = /^\/preview-cache\/models\/([a-f0-9]{64}\.glb)$/.exec(url);
    return match ? path.join(cache, match[1]) : null;
  }

  return { create, locate };
}

module.exports = { createModelPreview, rememberBlendSource };
