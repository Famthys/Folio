import { el } from './ui.mjs';

const emu = 9525;
const units = value => (Number(value) || 0) / emu;
const points = value => (Number(value) || 0) / 100 * 4 / 3;
const first = (node, name) => [...(node?.children || [])].find(child => child.localName === name);
const children = (node, name) => [...(node?.children || [])].filter(child => child.localName === name);
const attr = (node, name) => node?.getAttribute(name);
const relationNamespace = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const relation = (node, name) => node?.getAttributeNS(relationNamespace, name) || attr(node, `r:${name}`);
const colors = { bg1: 'lt1', bg2: 'lt2', tx1: 'dk1', tx2: 'dk2', phClr: 'accent1' };
const images = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp',
  svg: 'image/svg+xml', webp: 'image/webp', avif: 'image/avif' };
const archives = new Map();

async function xml(zip, part) {
  const file = zip.file(part);
  if (!file) return null;
  const document = new DOMParser().parseFromString(await file.async('string'), 'application/xml');
  if (document.querySelector('parsererror')) throw new Error('PPTX 的页面结构无法读取。');
  return document.documentElement;
}

function resolvePart(part, target) {
  if (!target) return null;
  const url = new URL(target, `https://package.invalid/${part}`);
  return url.hostname === 'package.invalid' ? decodeURIComponent(url.pathname.slice(1)) : null;
}

async function relationships(zip, part) {
  const split = part.lastIndexOf('/');
  const file = `${part.slice(0, split + 1)}_rels/${part.slice(split + 1)}.rels`;
  const root = await xml(zip, file);
  return new Map(children(root, 'Relationship').filter(item => attr(item, 'TargetMode') !== 'External')
    .map(item => [attr(item, 'Id'), { part: resolvePart(part, attr(item, 'Target')), type: attr(item, 'Type')?.split('/').at(-1) }]));
}

function color(node, palette) {
  if (!node) return null;
  const type = node.localName;
  const value = attr(node, 'val');
  const hex = type === 'srgbClr' ? value : type === 'sysClr' ? attr(node, 'lastClr') : type === 'schemeClr' ? palette[colors[value] || value] : null;
  if (!hex || !/^[\da-f]{6}$/i.test(hex)) return null;
  const alpha = attr(first(node, 'alpha'), 'val');
  return `#${hex}${alpha == null ? '' : Math.round(Math.max(0, Math.min(100000, Number(alpha))) / 100000 * 255).toString(16).padStart(2, '0')}`;
}

function fill(node, palette) {
  if (first(node, 'noFill')) return 'transparent';
  return color(first(node, 'solidFill')?.firstElementChild, palette);
}

function frame(transform, parent) {
  const off = first(transform, 'off');
  const ext = first(transform, 'ext');
  if (!off || !ext) return null;
  const sx = parent?.sx ?? 1, sy = parent?.sy ?? 1;
  return { x: (parent?.x ?? 0) + units(attr(off, 'x')) * sx, y: (parent?.y ?? 0) + units(attr(off, 'y')) * sy,
    w: units(attr(ext, 'cx')) * sx, h: units(attr(ext, 'cy')) * sy,
    rotate: (Number(attr(transform, 'rot')) || 0) / 60000, flipX: attr(transform, 'flipH') === '1', flipY: attr(transform, 'flipV') === '1' };
}

function place(element, box) {
  Object.assign(element.style, { position: 'absolute', left: `${box.x}px`, top: `${box.y}px`, width: `${box.w}px`, height: `${box.h}px`,
    transform: `rotate(${box.rotate}deg) scale(${box.flipX ? -1 : 1}, ${box.flipY ? -1 : 1})` });
  return element;
}

function textStyle(style, properties, palette) {
  if (!properties) return;
  const has = key => properties.hasAttribute(key);
  if (has('sz')) style.fontSize = `${points(attr(properties, 'sz'))}px`;
  if (has('b')) style.fontWeight = attr(properties, 'b') === '1' ? '700' : '400';
  if (has('i')) style.fontStyle = attr(properties, 'i') === '1' ? 'italic' : 'normal';
  if (has('u')) style.textDecoration = attr(properties, 'u') === 'none' ? 'none' : 'underline';
  const weight = fill(properties, palette);
  if (weight && weight !== 'transparent') style.color = weight;
  const font = attr(first(properties, 'ea'), 'typeface') || attr(first(properties, 'latin'), 'typeface');
  if (font && !font.startsWith('+')) style.fontFamily = `"${font.replace(/["\\\r\n]/g, '')}", "Microsoft YaHei", sans-serif`;
}

function textBody(body, inherited, palette) {
  const box = el('div', { class: 'deck-text' });
  const properties = first(body, 'bodyPr');
  const padding = [['tIns', 45720], ['rIns', 91440], ['bIns', 45720], ['lIns', 91440]]
    .map(([key, fallback]) => `${units(attr(properties, key) ?? fallback)}px`).join(' ');
  box.style.padding = padding;
  const anchor = attr(properties, 'anchor');
  box.style.justifyContent = anchor === 'ctr' ? 'center' : anchor === 'b' ? 'flex-end' : 'flex-start';
  box.style.whiteSpace = attr(properties, 'wrap') === 'none' ? 'pre' : 'pre-wrap';
  const fallbackText = first(first(first(inherited, 'lstStyle'), 'defPPr'), 'defRPr');
  const defaultText = first(first(first(body, 'lstStyle'), 'defPPr'), 'defRPr');
  for (const paragraph of children(body, 'p')) {
    const p = el('div', { class: 'deck-paragraph' });
    const props = first(paragraph, 'pPr');
    const level = Math.max(0, Number(attr(props, 'lvl')) || 0);
    const listStyle = first(first(body, 'lstStyle'), `lvl${level + 1}pPr`);
    const align = { l: 'left', ctr: 'center', r: 'right', just: 'justify', dist: 'justify' };
    p.style.textAlign = align[attr(props, 'algn') || attr(listStyle, 'algn')] || 'left';
    p.style.paddingLeft = `${units(attr(props, 'marL') || attr(listStyle, 'marL'))}px`;
    p.style.paddingRight = `${units(attr(props, 'marR') || attr(listStyle, 'marR'))}px`;
    for (const [role, property] of [['spcBef', 'marginTop'], ['spcAft', 'marginBottom'], ['lnSpc', 'lineHeight']]) {
      const setting = (first(props, role) || first(listStyle, role))?.firstElementChild;
      const value = attr(setting, 'val');
      if (value == null) continue;
      p.style[property] = setting.localName === 'spcPts' ? `${points(value)}px` : `${Number(value) / 1000}%`;
    }
    for (const defaults of [fallbackText, defaultText, first(listStyle, 'defRPr'), first(props, 'defRPr')]) textStyle(p.style, defaults, palette);
    const bullet = first(props, 'buChar') || first(listStyle, 'buChar');
    if (bullet && !first(props, 'buNone')) p.append(`${attr(bullet, 'char') || '•'} `);
    for (const run of paragraph.children) {
      if (run.localName === 'br') p.append(document.createElement('br'));
      if (!['r', 'fld'].includes(run.localName)) continue;
      const span = el('span', {}, first(run, 't')?.textContent || '');
      textStyle(span.style, first(run, 'rPr'), palette);
      p.append(span);
    }
    if (!p.childNodes.length) p.append('\u00a0');
    box.append(p);
  }
  return box;
}

function placeholder(node) {
  const props = [...node.children].find(child => child.localName.startsWith('nv'));
  return first(first(props, 'nvPr'), 'ph');
}

function matchPlaceholder(node, layout) {
  const ph = placeholder(node);
  if (!ph || !layout) return null;
  const candidates = children(first(first(layout, 'cSld'), 'spTree'), 'sp');
  const index = attr(ph, 'idx');
  const type = attr(ph, 'type') || 'obj';
  return candidates.find(item => {
    const source = placeholder(item);
    return source && (index != null ? index === attr(source, 'idx') : type === (attr(source, 'type') || 'obj'));
  });
}

async function picture(node, context) {
  context.signal?.throwIfAborted();
  const blipFill = first(node, 'blipFill');
  const related = context.relationships.get(relation(first(blipFill, 'blip'), 'embed'));
  const file = related?.part && context.zip.file(related.part);
  const type = file && images[file.name.split('.').at(-1).toLowerCase()];
  if (!type) return;
  const blob = new Blob([await file.async('arraybuffer')], { type });
  context.signal?.throwIfAborted();
  const link = URL.createObjectURL(blob);
  context.blobs.push(link);
  const image = el('img', { src: link, alt: '', draggable: 'false' });
  const crop = first(blipFill, 'srcRect');
  const fraction = key => Number(attr(crop, key)) / 100000 || 0;
  const width = Math.max(.05, 1 - fraction('l') - fraction('r'));
  const height = Math.max(.05, 1 - fraction('t') - fraction('b'));
  Object.assign(image.style, { position: 'absolute', width: `${100 / width}%`, height: `${100 / height}%`,
    left: `${-100 * fraction('l') / width}%`, top: `${-100 * fraction('t') / height}%` });
  return image;
}

function table(node, palette) {
  const grid = children(first(node, 'tblGrid'), 'gridCol');
  const output = el('table', { class: 'deck-table' });
  output.append(el('colgroup', {}, grid.map(col => {
    const element = el('col');
    element.style.width = `${units(attr(col, 'w'))}px`;
    return element;
  })));
  for (const row of children(node, 'tr')) {
    const outputRow = el('tr');
    outputRow.style.height = `${units(attr(row, 'h'))}px`;
    for (const cell of children(row, 'tc')) {
      if (['hMerge', 'vMerge'].some(key => attr(cell, key) === '1')) continue;
      const content = el('td', { colspan: attr(cell, 'gridSpan'), rowspan: attr(cell, 'rowSpan') });
      const shade = fill(first(cell, 'tcPr'), palette);
      if (shade) content.style.background = shade;
      const body = first(cell, 'txBody');
      if (body) content.append(textBody(body, null, palette));
      outputRow.append(content);
    }
    output.append(outputRow);
  }
  return output;
}

async function shape(node, context, parent) {
  const kind = node.localName;
  if (!['sp', 'pic', 'grpSp', 'cxnSp', 'graphicFrame'].includes(kind)) return null;
  const fallback = matchPlaceholder(node, context.layout) || matchPlaceholder(node, context.master);
  const properties = first(node, kind === 'grpSp' ? 'grpSpPr' : 'spPr');
  const transform = first(properties, 'xfrm') || first(node, 'xfrm') || first(first(fallback, 'spPr'), 'xfrm');
  const own = frame(transform, parent);
  if (!own) return null;
  const output = place(el('div', { class: 'deck-shape' }), own);
  if (kind === 'grpSp') {
    const origin = first(transform, 'chOff');
    const area = first(transform, 'chExt');
    const sx = own.w / (units(attr(area, 'cx')) || own.w || 1);
    const sy = own.h / (units(attr(area, 'cy')) || own.h || 1);
    output.append(...(await Promise.all([...node.children].map(child => shape(child, context,
      { x: -units(attr(origin, 'x')) * sx, y: -units(attr(origin, 'y')) * sy, sx, sy })))).filter(Boolean));
    return output;
  }
  const geometry = attr(first(properties, 'prstGeom'), 'prst');
  const background = fill(properties, context.palette);
  if (background) output.style.background = background;
  if (geometry === 'ellipse') output.style.borderRadius = '50%';
  if (geometry === 'roundRect') output.style.borderRadius = `${Math.min(own.w, own.h) * .14}px`;
  const line = first(properties, 'ln');
  const border = fill(line, context.palette);
  if (kind === 'cxnSp' || geometry === 'line') {
    const edge = el('div');
    const length = Math.hypot(own.w, own.h);
    edge.style.cssText = `width:${length}px;height:${Math.max(.6, units(attr(line, 'w')))}px;transform-origin:0 0;transform:rotate(${Math.atan2(own.h, own.w)}rad)`;
    edge.style.background = border && border !== 'transparent' ? border : '#777';
    output.append(edge);
    return output;
  }
  if (border && border !== 'transparent') output.style.border = `${Math.max(.55, units(attr(line, 'w')))}px solid ${border}`;
  if (kind === 'pic') {
    output.style.overflow = 'hidden';
    const image = await picture(node, context);
    if (image) output.append(image);
  } else if (kind === 'graphicFrame') {
    const grid = first(first(first(node, 'graphic'), 'graphicData'), 'tbl');
    if (grid) output.append(table(grid, context.palette));
  } else {
    const body = first(node, 'txBody');
    if (body) output.append(textBody(body, first(fallback, 'txBody'), context.palette));
  }
  return output;
}

async function load(url, signal) {
  await import('./vendor/jszip/dist/jszip.min.js');
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error('无法读取 PPTX 文件。');
  const zip = await window.JSZip.loadAsync(await response.arrayBuffer());
  const main = 'ppt/presentation.xml';
  const [document, relations, theme] = await Promise.all([xml(zip, main), relationships(zip, main), xml(zip, 'ppt/theme/theme1.xml')]);
  const slides = children(first(document, 'sldIdLst'), 'sldId').map(node => relations.get(relation(node, 'id'))?.part).filter(Boolean);
  if (!slides.length) throw new Error('找不到可预览的幻灯片。');
  const size = first(document, 'sldSz');
  const width = units(attr(size, 'cx')) || 1280;
  const height = units(attr(size, 'cy')) || 720;
  const palette = { dk1: '111111', lt1: 'FFFFFF', dk2: '273039', lt2: 'F2F2F2', accent1: '4472C4' };
  for (const item of first(first(theme, 'themeElements'), 'clrScheme')?.children || []) {
    const shade = color(item.firstElementChild, palette);
    if (shade) palette[item.localName] = shade.slice(1);
  }

  return { count: slides.length, async render(index, target) {
    const signal = target?.signal;
    signal?.throwIfAborted();
    const part = slides[index - 1];
    const [slide, linked] = await Promise.all([xml(zip, part), relationships(zip, part)]);
    const layoutPart = [...linked.values()].find(rel => rel.type === 'slideLayout')?.part;
    const [layout, layoutRelated] = await Promise.all(layoutPart ? [xml(zip, layoutPart), relationships(zip, layoutPart)] : []);
    const masterPart = layoutRelated && [...layoutRelated.values()].find(rel => rel.type === 'slideMaster')?.part;
    const master = masterPart && await xml(zip, masterPart);
    signal?.throwIfAborted();
    const scene = first(slide, 'cSld');
    const background = [scene, first(layout, 'cSld'), first(master, 'cSld')]
      .map(item => fill(first(first(item, 'bg'), 'bgPr'), palette)).find(Boolean) || '#fff';
    const stage = el('div', { class: 'deck-slide', 'aria-label': `第 ${index} 张幻灯片` });
    stage.style.background = background;
    const blobs = [];
    const dispose = () => { for (const link of blobs) URL.revokeObjectURL(link); };
    const context = { zip, relationships: linked, layout, master, palette, blobs, signal };
    try {
      const shapes = [...(first(scene, 'spTree')?.children || [])];
      stage.append(...(await Promise.all(shapes.map(item => shape(item, context, null)))).filter(Boolean));
      return { element: stage, width, height, dispose };
    } catch (error) {
      dispose();
      throw error;
    }
  } };
}

export function loadDeck(url, signal) {
  signal.throwIfAborted();
  let archive = archives.get(url);
  if (!archive) {
    const controller = new AbortController();
    archive = { users: 0, controller, result: load(url, controller.signal).catch(error => {
      if (archives.get(url) === archive) archives.delete(url);
      throw error;
    }) };
    archives.set(url, archive);
  }
  archive.users++;
  signal.addEventListener('abort', () => {
    if (--archive.users === 0) {
      if (archives.get(url) === archive) archives.delete(url);
      archive.controller.abort();
    }
  }, { once: true });
  return archive.result;
}
