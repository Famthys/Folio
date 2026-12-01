const types = { pdf: 'pdf', pptx: 'deck', blend: 'model' };

export function previewType(extension) {
  return Object.hasOwn(types, extension) ? types[extension] : null;
}
