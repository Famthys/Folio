import { button, el, icon } from './ui.mjs';

const themes = [
  { id: 'folio', name: '墨绿', canvas: '#202523', surface: '#2d3430', accent: '#789689' },
  { id: 'blue', name: '雾蓝', canvas: '#22272f', surface: '#323b46', accent: '#8397af' },
  { id: 'paper', name: '纸白', canvas: '#eae8e2', surface: '#eeece6', accent: '#628176' }
];

export function createThemePicker(state, save) {
  let choice = themes.some(theme => theme.id === state.theme) ? state.theme : 'auto';
  let resolved;
  let displayedMode;
  let timer;
  let panel;
  const control = button('界面主题', 'palette', toggle, 'window-button theme-toggle', true);
  control.setAttribute('aria-expanded', 'false');
  control.setAttribute('aria-controls', 'theme-panel');
  function apply() {
    const hour = new Date().getHours();
    const automatic = choice === 'auto';
    const mode = automatic ? (hour >= 7 && hour < 20 ? 'day' : 'night') : null;
    const current = mode === 'day' ? 'paper' : mode === 'night' ? 'folio' : choice;
    const root = document.documentElement;
    if (current !== resolved) {
      resolved = root.dataset.theme = current;
      window.desktop.windowTheme?.(current);
    }
    if (mode !== displayedMode) {
      displayedMode = mode;
      if (mode) root.dataset.workMode = mode;
      else delete root.dataset.workMode;
    }
    if (!panel) return;
    for (const item of panel.querySelectorAll('[data-theme-choice]')) item.setAttribute('aria-pressed', String(item.dataset.themeChoice === choice));
    panel.querySelector('.theme-current-mode').textContent = automatic ? (mode === 'day' ? '白天' : '夜晚') : '';
  }

  function watchTime() {
    clearInterval(timer);
    if (choice === 'auto') timer = setInterval(apply, 30_000);
  }

  function select(id) {
    choice = id;
    state.theme = id;
    apply();
    watchTime();
    save();
  }

  function option(theme) {
    const sample = el('span', { class: 'theme-sample', 'aria-hidden': 'true' },
      el('span', { class: 'theme-sample-card' }), el('span', { class: 'theme-check' }, icon('check', 12)));
    for (const [name, value] of Object.entries({ canvas: theme.canvas, surface: theme.surface, accent: theme.accent })) sample.style.setProperty(`--sample-${name}`, value);
    return el('button', { type: 'button', class: 'theme-option', data: { themeChoice: theme.id }, onclick: () => select(theme.id) },
      sample, el('span', { class: 'theme-name' }, theme.name));
  }

  function toggle(event) {
    if (close()) return;
    panel = el('section', { class: 'theme-panel float-panel', id: 'theme-panel', 'aria-label': '界面主题' },
      el('h2', {}, '界面主题'),
      el('button', { type: 'button', class: 'theme-automatic', data: { themeChoice: 'auto' },
        title: '本机时间 07:00–20:00 使用白天配色', onclick: () => select(choice === 'auto' ? resolved : 'auto') },
      icon('clock', 15), el('span', {}, '自动昼夜'), el('small', { class: 'theme-current-mode' }), el('span', { class: 'theme-switch', 'aria-hidden': 'true' })),
      el('div', { class: 'theme-options' }, themes.map(option)));
    const anchor = control.getBoundingClientRect();
    panel.style.setProperty('--theme-arrow', `${innerWidth - (anchor.left + anchor.width / 2) - 20}px`);
    document.body.append(panel);
    control.setAttribute('aria-expanded', 'true');
    apply();
    if (!event.detail) panel.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }

  function close() {
    if (!panel) return false;
    panel.remove();
    panel = undefined;
    control.setAttribute('aria-expanded', 'false');
    return true;
  }

  document.addEventListener('pointerdown', event => {
    if (panel && !panel.contains(event.target) && !control.contains(event.target)) close();
  }, true);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && choice === 'auto') apply(); });
  window.addEventListener('focus', () => { if (choice === 'auto') apply(); });
  apply();
  watchTime();
  return { control, close };
}
