import { button, el, icon, toast } from './ui.mjs';

const positions = new WeakMap();
let activePlayer;

export function pauseMedia() { activePlayer?.pause(); }

export function mountMedia(host, asset) {
  const remote = /^https:\/\//i.test(asset.url);
  const video = asset.type === 'video';
  const player = el(asset.type, { controls: '', preload: 'none', playsinline: '',
    controlslist: 'nodownload nofullscreen noremoteplayback', disablepictureinpicture: '', disableremoteplayback: '',
    class: 'media-native', 'aria-label': `播放 ${asset.name}` });
  const artwork = !video && el('div', { class: 'audio-artwork', 'aria-hidden': 'true' }, icon('audio', 46));
  const frame = el('div', { class: `media-preview media-preview-${asset.type}` }, artwork, player);
  const listeners = new AbortController();
  const listen = (name, handler) => player.addEventListener(name, handler, { signal: listeners.signal });
  let errorPanel;

  const remember = () => {
    if (player.readyState && Number.isFinite(player.currentTime) && !player.ended) positions.set(asset, player.currentTime);
  };
  const resume = () => {
    const time = positions.get(asset);
    if (time > 0 && Number.isFinite(player.duration) && time < player.duration && Math.abs(time - player.currentTime) > .4) {
      player.currentTime = time;
    }
  };
  listen('loadedmetadata', resume);
  listen('play', () => {
    if (activePlayer !== player) pauseMedia();
    resume();
    activePlayer = player;
  });
  listen('pause', () => { remember(); if (activePlayer === player) activePlayer = undefined; });
  listen('timeupdate', remember);
  listen('seeked', remember);
  listen('ended', () => { positions.delete(asset); if (activePlayer === player) activePlayer = undefined; });
  listen('error', () => {
    errorPanel?.remove();
    const retry = button('重试', 'rotate', () => {
      errorPanel.remove();
      player.load();
      player.play().catch(() => {});
    });
    const source = remote ? button('在浏览器打开', 'globe', () => window.desktop.web(asset.url).catch(error => toast(error.message, true)))
      : button('定位文件', 'folder', () => window.desktop.reveal(asset.url));
    errorPanel = el('div', { class: 'media-error' }, el('strong', {}, video ? '视频无法播放' : '音频无法播放'),
      el('span', {}, remote ? '请确认地址直达可播放的媒体，且网站允许播放。' : '请检查文件格式、编码和内容。'),
      el('div', { class: 'media-error-actions' }, retry, source));
    frame.append(errorPanel);
  });
  host.append(frame);
  player.src = asset.url;
  return () => {
    remember();
    if (activePlayer === player) { pauseMedia(); activePlayer = undefined; }
    listeners.abort();
    player.removeAttribute('src');
    player.load();
  };
}
