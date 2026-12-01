export const cardFonts = {
  sans: { label: '默认无衬线', stack: '"Microsoft YaHei UI", "Segoe UI", sans-serif' },
  serif: { label: '宋体 / 衬线', stack: 'SimSun, Georgia, serif' },
  mono: { label: '等宽', stack: '"Cascadia Mono", Consolas, "Microsoft YaHei UI", monospace' }
};

export function cardFontSize(card, asset) {
  return Number.isInteger(card.fontSize) ? Math.max(11, Math.min(28, card.fontSize)) : asset.type === 'chapter' ? 15 : 14;
}

export function applyCardTypography(element, card, asset) {
  const family = Object.hasOwn(cardFonts, card.fontFamily) ? cardFonts[card.fontFamily] : cardFonts.sans;
  const size = cardFontSize(card, asset);
  element.style.setProperty('--card-font-family', family.stack);
  element.style.setProperty('--card-font-size', `${size}px`);
  element.style.setProperty('--card-title-size', `${card.fontSize == null ? 13 : size - 1}px`);
}
