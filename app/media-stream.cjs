const { createReadStream } = require('node:fs');
const { stat } = require('node:fs/promises');
const { Readable } = require('node:stream');

function readRange(size, value) {
  const parts = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!parts || (!parts[1] && !parts[2]) || size === 0) return null;
  const start = parts[1] ? Number(parts[1]) : Math.max(0, size - Number(parts[2]));
  const end = parts[1] && parts[2] ? Math.min(size - 1, Number(parts[2])) : size - 1;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start >= size) return null;
  return { start, end };
}

async function streamMedia(file, request, type) {
  if (!['GET', 'HEAD'].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
  let fileInfo;
  try { fileInfo = await stat(file); }
  catch (error) { return new Response(null, { status: error.code === 'ENOENT' ? 404 : 500 }); }
  if (!fileInfo.isFile()) return new Response(null, { status: 404 });
  const { size } = fileInfo;
  const rangeHeader = request.headers.get('range');
  const range = rangeHeader ? readRange(size, rangeHeader) : { start: 0, end: size - 1 };
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes' };
  if (!range) {
    headers['Content-Range'] = `bytes */${size}`;
    return new Response(null, { status: 416, headers });
  }
  const { start, end } = range;
  const length = Math.max(0, end - start + 1);
  headers['Content-Length'] = String(length);
  if (rangeHeader) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  const body = request.method === 'HEAD' || !length ? null : Readable.toWeb(createReadStream(file, { start, end }));
  return new Response(body, { status: rangeHeader ? 206 : 200, headers });
}

module.exports = { streamMedia };
