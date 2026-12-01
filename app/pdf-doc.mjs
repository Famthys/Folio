import * as pdfjs from './vendor/pdfjs/build/pdf.mjs';

const base = new URL('./vendor/pdfjs/', import.meta.url);
pdfjs.GlobalWorkerOptions.workerSrc = new URL('build/pdf.worker.mjs', base).href;

export async function loadPdf(url, signal) {
  const source = new URL(url, location.href);
  let input = { url: source.href, disableStream: true, disableAutoFetch: true, rangeChunkSize: 128 * 1024 };
  if (!['https:', 'http:'].includes(source.protocol)) {
    const response = await fetch(url, { signal });
    if (!response.ok) throw new Error('无法读取 PDF 文件。');
    input = { data: await response.arrayBuffer() };
  }
  signal.throwIfAborted();
  const task = pdfjs.getDocument({ ...input, enableXfa: false, isEvalSupported: false,
    cMapUrl: new URL('cmaps/', base).href, cMapPacked: true, useWorkerFetch: false,
    standardFontDataUrl: new URL('standard_fonts/', base).href, wasmUrl: new URL('wasm/', base).href,
    iccUrl: new URL('iccs/', base).href });
  const destroy = () => task.destroy().catch(() => {});
  signal.addEventListener('abort', destroy, { once: true });
  let document;
  let password;
  try {
    document = await Promise.race([task.promise, new Promise((_resolve, reject) => {
      task.onPassword = () => { password = new Error('此 PDF 需要密码，可导入已解锁的副本进行预览。'); reject(password); };
    })]);
  } catch (error) {
    await destroy();
    throw password || error;
  }
  return { count: document.numPages, async render(index, target) {
    const page = await document.getPage(index);
    if (target.signal.aborted) { page.cleanup(); target.signal.throwIfAborted(); }
    const native = page.getViewport({ scale: 1 });
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const fit = Math.min(target.width / native.width, target.height / native.height) * dpr;
    const max = Math.min(3200 / native.width, 3200 / native.height);
    const raster = page.getViewport({ scale: Math.min(max, Math.max(.24, fit * target.zoom)) });
    const canvas = window.document.createElement('canvas');
    canvas.className = 'pdf-page';
    canvas.width = Math.ceil(raster.width);
    canvas.height = Math.ceil(raster.height);
    canvas.setAttribute('aria-label', `PDF 第 ${index} 页`);
    const render = page.render({ canvas, viewport: raster });
    const cancel = () => render.cancel();
    target.signal.addEventListener('abort', cancel, { once: true });
    try { await render.promise; }
    catch (error) { canvas.width = 0; canvas.height = 0; throw error; }
    finally { target.signal.removeEventListener('abort', cancel); page.cleanup(); }
    return { element: canvas, width: native.width, height: native.height, dispose: () => { canvas.width = 0; canvas.height = 0; } };
  } };
}
