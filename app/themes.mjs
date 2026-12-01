import { button, el, icon } from './ui.mjs';

const themes = [
  { id: 'folio', name: '墨绿', canvas: '#111b19', surface: '#22312b', accent: '#e5ce9d' },
  { id: 'blue', name: '雾蓝', canvas: '#111a26', surface: '#223247', accent: '#96c4fa' },
  { id: 'paper', name: '纸白', canvas: '#eef1f4', surface: '#ffffff', accent: '#305c97' }
];

export function createThemePicker(state, save) {
  let choice = themes.some(theme => theme.id === state.theme) ? state.theme : 'folio';
  let panel;
  const control = button('界面主题', 'palette', toggle, 'window-button theme-toggle', true);
  control.setAttribute('aria-expanded', 'false');
  control.setAttribute('aria-controls', 'theme-panel');
  function apply() {
    document.documentElement.dataset.theme = choice;
    window.desktop.windowTheme?.(choice);
    if (!panel) return;
    for (const item of panel.querySelectorAll('[data-theme-choice]')) item.setAttribute('aria-pressed', String(item.dataset.themeChoice === choice));
  }

  function select(id) {
    choice = id;
    state.theme = id;
    apply();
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
      el('h2', {}, '界面主题'), el('div', { class: 'theme-options' }, themes.map(option)));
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
  apply();
  return { control, close };
}
