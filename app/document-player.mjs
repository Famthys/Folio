import { button, el, icon } from './ui.mjs';

const pageByCard = new WeakMap();

export function mountDocument(host, asset, card, options) {
  const units = asset.type === 'deck' ? '张' : '页';
  const label = asset.type === 'deck' ? '幻灯片' : '页面';
  const stage = el('div', { class: 'document-stage', tabindex: '0', 'aria-label': `${asset.name} ${label}` });
  const outer = el('div', { class: 'document-paper' });
  stage.append(outer);
  const previous = button(`上一${units}`, 'left', () => step(-1), 'icon-button', true);
  const next = button(`下一${units}`, 'right', () => step(1), 'icon-button', true);
  const position = el('span', { class: 'document-position', 'aria-live': 'polite' }, '—');
  const zoomOut = options.focus && button('缩小页面', 'minus', () => changeZoom(zoom / 1.23), 'icon-button', true);
  const zoomIn = options.focus && button('放大页面', 'plus', () => changeZoom(zoom * 1.23), 'icon-button', true);
  const focus = options.openFocus && button('全画布查看', 'fit', options.openFocus, 'icon-button document-focus', true);
  const toolbar = el('div', { class: 'document-toolbar' }, zoomOut, previous, position, next, zoomIn, focus);
  const view = el('section', { class: 'document-view' }, stage, toolbar);
  host.append(view);
  let now;
  let reader;
  let stopped = false;
  let current = 1;
  let zoom = 1;
  let page;
  let pending;
  let session;
  let releaseTimer;

  function refresh() {
    previous.disabled = !reader || current <= 1;
    next.disabled = !reader || current >= reader.count;
    if (zoomOut) zoomOut.disabled = zoom <= 1 || !reader;
    if (zoomIn) zoomIn.disabled = zoom >= 2.99 || !reader;
    position.textContent = reader ? `${current} / ${reader.count}` : '—';
  }
  function notice(text, error = '') {
    return el('div', { class: 'document-notice' }, icon(asset.type === 'deck' ? 'deck' : 'file', 20), el('strong', {}, text),
      error && el('small', {}, error));
  }
  function measure() {
    if (!page || !stage.clientWidth || !stage.clientHeight) return;
    const pad = options.focus ? 20 : 6;
    const fit = Math.min(Math.max(1, stage.clientWidth - pad * 2) / page.width,
      Math.max(1, stage.clientHeight - pad * 2) / page.height) * zoom;
    outer.style.width = `${page.width * fit}px`;
    outer.style.height = `${page.height * fit}px`;
    if (asset.type === 'deck') {
      page.element.style.width = `${page.width}px`;
      page.element.style.height = `${page.height}px`;
      page.element.style.transform = `scale(${fit})`;
    }
  }

  async function draw() {
    if (!reader || stopped) return;
    pending?.abort();
    const command = new AbortController();
    pending = command;
    try {
      const result = await reader.render(current, { width: stage.clientWidth || 350, height: stage.clientHeight || 300, zoom, signal: command.signal });
      if (stopped || command !== pending) { result.dispose(); return; }
      page?.dispose();
      page = result;
      outer.replaceChildren(page.element);
      measure();
      stage.scrollTo(0, 0);
    } catch (error) {
      if (stopped || command !== pending || command.signal.aborted) return;
      page?.dispose();
      page = undefined;
      outer.removeAttribute('style');
      outer.replaceChildren(notice('这一页无法显示', error.message));
    }
  }

  function setPage(index) {
    if (!reader || index < 1 || index > reader.count || index === current) return;
    current = index;
    if (!options.compare) {
      const shared = pageByCard.get(card);
      shared.index = index;
      for (const sync of shared.readers) if (sync !== setPage) sync(index);
    }
    refresh();
    void draw();
  }
  function step(direction) { setPage(current + direction); }
  function changeZoom(nextZoom) {
    zoom = Math.min(3, Math.max(1, nextZoom));
    refresh();
    measure();
    if (asset.type === 'pdf') void draw();
  }

  view.addEventListener('keydown', event => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (['ArrowLeft', 'PageUp'].includes(event.key)) { event.preventDefault(); step(-1); }
    if (['ArrowRight', 'PageDown'].includes(event.key)) { event.preventDefault(); step(1); }
  });
  const observer = new ResizeObserver(() => {
    measure();
    // Re-render at the appropriate resolution once a slot becomes measurable.
    if (!now && stage.clientWidth && stage.clientHeight && reader) { now = true; void draw(); }
  });
  observer.observe(stage);
  if (!pageByCard.has(card)) pageByCard.set(card, { index: 1, readers: new Set() });
  const shared = pageByCard.get(card);
  if (!options.compare) shared.readers.add(setPage);
  outer.append(notice('正在读取文档…'));
  refresh();

  async function activate() {
    if (session || stopped) return;
    const loading = new AbortController();
    session = loading;
    const { signal } = loading;
    try {
      const nextReader = asset.type === 'deck' ? await (await import('./deck-doc.mjs')).loadDeck(asset.url, signal)
        : await (await import('./pdf-doc.mjs')).loadPdf(asset.url, signal);
      if (signal.aborted) return;
      reader = nextReader;
      current = Math.min(reader.count, options.compare ? current : shared.index);
      now = Boolean(stage.clientWidth && stage.clientHeight);
      refresh();
      await draw();
    } catch (error) {
      if (!signal.aborted) outer.replaceChildren(notice('预览无法加载', error.message));
    }
  }

  function release() {
    clearTimeout(releaseTimer);
    pending?.abort();
    pending = undefined;
    session?.abort();
    session = undefined;
    reader = undefined;
    page?.dispose();
    page = undefined;
    if (!stopped) {
      outer.removeAttribute('style');
      outer.replaceChildren(notice('等待读取文档…'));
      refresh();
    }
  }

  const visibility = new IntersectionObserver(entries => {
    clearTimeout(releaseTimer);
    if (entries.some(item => item.isIntersecting)) void activate();
    else if (session) releaseTimer = setTimeout(release, 8000);
  }, { rootMargin: '100px' });
  visibility.observe(host);
  return () => {
    stopped = true;
    visibility.disconnect();
    observer.disconnect();
    release();
    shared.readers.delete(setPage);
  };
}
