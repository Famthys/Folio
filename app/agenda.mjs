import { button, dateKey, dayLabel, el, icon, toast, uuid } from './ui.mjs';
import { pointerDrag } from './content.mjs';

export class Agenda {
  constructor(container, options) {
    this.options = options;
    this.day = dateKey();
    this.root = el('section', { class: 'agenda float-panel', 'aria-label': '清单与日程' });
    container.append(this.root);
    window.addEventListener('resize', () => this.position());
  }

  render() {
    const { state, project } = this.options;
    this.root.hidden = !state.agendaOpen;
    if (!state.agendaOpen) return;
    const tasks = project().checklist[this.day] || [];
    const events = project().events.filter(event => event.date === this.day).sort((a, b) => a.time.localeCompare(b.time));
    const pending = [...tasks, ...events].filter(item => !item.done).length;
    const collapsed = state.agendaCollapsed;
    const collapse = button(collapsed ? '展开清单与日程' : '折叠清单与日程', collapsed ? 'right' : 'left', () => {
      state.agendaCollapsed = !collapsed;
      this.options.save();
      this.render();
    }, `icon-button agenda-chevron${collapsed ? '' : ' is-expanded'}`, true);
    collapse.setAttribute('aria-expanded', String(!collapsed));
    const header = el('div', { class: 'float-header agenda-header', onpointerdown: event => this.drag(event) },
      icon('calendarDay', 16), el('h2', {}, '清单与日程'),
      collapsed && pending > 0 && el('span', { class: 'pending-count', title: `${pending} 项待完成` }, pending.toString()), collapse);
    if (collapsed) {
      this.root.classList.add('is-collapsed');
      this.root.replaceChildren(header);
      this.position();
      return;
    }
    this.root.classList.remove('is-collapsed');
    const date = el('input', { class: 'agenda-date-input', type: 'date', value: this.day, tabindex: '-1', 'aria-label': '选择日期', onchange: event => {
      if (event.target.value) { this.day = event.target.value; this.render(); }
    } });
    const controls = el('div', { class: 'agenda-date' },
      button('上一天', 'left', () => this.step(-1), 'icon-button', true),
      el('span', { class: 'agenda-date-label' }, dayLabel(this.day)),
      button('下一天', 'right', () => this.step(1), 'icon-button', true),
      el('span', { class: 'toolbar-sep' }),
      button('选择日期', 'calendar', () => date.showPicker(), 'icon-button', true), date);
    const today = this.day === dateKey() ? null : button('回到今天', null, () => { this.day = dateKey(); this.render(); }, 'text-button back-today');
    this.root.replaceChildren(header, controls, el('div', { class: 'agenda-body' },
      this.section('每日清单', '添加清单项', () => this.editTask(), tasks.map(task => this.taskLine(task)), '还没有清单项'),
      this.section('日程', '添加日程', () => this.editEvent(), events.map(event => this.eventLine(event)), '当天没有日程'), today));
    this.position();
  }

  section(title, action, create, contents, placeholder) {
    return el('section', { class: 'agenda-section' }, el('div', { class: 'agenda-section-title' },
      el('h3', {}, title), button(action, 'plus', create, 'icon-button', true)),
    contents.length ? contents : el('div', { class: 'agenda-placeholder' }, placeholder));
  }

  step(days) {
    const date = new Date(`${this.day}T12:00:00`);
    date.setDate(date.getDate() + days);
    this.day = dateKey(date);
    this.render();
  }

  commit(done) {
    done();
    this.render();
  }

  taskLine(task) {
    return el('div', { class: `agenda-row task-row${task.done ? ' completed' : ''}` },
      el('label', { class: 'task-label' }, el('input', { type: 'checkbox', checked: task.done, onchange: event => {
        const done = this.options.track(this.options.project(), '勾选清单项', [['checklist', this.day]]);
        task.done = event.target.checked;
        this.commit(done);
        [...this.root.querySelectorAll('.task-label input')].find(input => input.dataset.id === task.id)?.focus({ preventScroll: true });
      }, data: { id: task.id } }), el('span', {}, task.title)),
      button(`编辑清单项 ${task.title}`, 'edit', () => this.editTask(task), 'icon-button row-action', true),
      button(`删除清单项 ${task.title}`, 'close', () => {
        const done = this.options.track(this.options.project(), '移除清单项', [['checklist', this.day]]);
        const items = this.options.project().checklist[this.day];
        items.splice(items.indexOf(task), 1);
        this.commit(done);
      }, 'icon-button row-action', true));
  }

  eventLine(entry) {
    const time = entry.end ? `${entry.time}–${entry.end}` : entry.time;
    return el('div', { class: `agenda-row event-row${entry.done ? ' completed' : ''}` },
      el('input', { type: 'checkbox', checked: entry.done, title: '标记完成', 'aria-label': `完成 ${entry.title}`, onchange: event => {
        const done = this.options.track(this.options.project(), '更新日程状态', [['events', entry.id]]);
        entry.done = event.target.checked;
        this.commit(done);
        [...this.root.querySelectorAll('.event-row input')].find(input => input.dataset.id === entry.id)?.focus({ preventScroll: true });
      }, data: { id: entry.id } }),
      button(`${time}　${entry.title}`, null, () => this.editEvent(entry), 'event-entry'),
      button(`删除日程 ${entry.title}`, 'close', () => {
        const done = this.options.track(this.options.project(), '移除日程', [['events', entry.id]]);
        const entries = this.options.project().events;
        entries.splice(entries.indexOf(entry), 1);
        this.commit(done);
      }, 'icon-button row-action', true));
  }

  async editTask(task) {
    const project = this.options.project();
    const day = this.day;
    const result = await this.options.modal(task ? '编辑清单项' : '添加清单项', [
      { name: 'title', label: '任务', value: task?.title, placeholder: '输入要完成的事项', max: 120 }
    ], task ? '保存' : '添加');
    const title = result?.title.trim();
    if (!title) return;
    const done = this.options.track(project, task ? '编辑清单项' : '添加清单项', [['checklist', day]]);
    if (task) task.title = title;
    else (project.checklist[day] ||= []).push({ id: uuid(), title, done: false });
    this.commit(done);
  }

  async editEvent(entry) {
    const project = this.options.project();
    const input = [
      { name: 'title', label: '日程', value: entry?.title, max: 120 },
      { name: 'date', label: '日期', type: 'date', value: entry?.date || this.day },
      { name: 'time', label: '开始时间', type: 'time', value: entry?.time || '09:00' },
      { name: 'end', label: '结束时间（可选）', type: 'time', value: entry?.end || '', required: false }
    ];
    let result;
    while ((result = await this.options.modal(entry ? '编辑日程' : '添加日程', input, entry ? '保存' : '添加'))) {
      if (!result.title.trim() || (result.end && result.end < result.time)) {
        toast(result.title.trim() ? '结束时间需要晚于开始时间' : '请输入日程名称', true);
        for (const field of input) field.value = result[field.name];
        continue;
      }
      const values = { title: result.title.trim(), date: result.date, time: result.time, end: result.end };
      const id = entry?.id || uuid();
      const done = this.options.track(project, entry ? '编辑日程' : '添加日程', [['events', id]]);
      if (entry) Object.assign(entry, values);
      else project.events.push({ ...values, id, done: false });
      this.day = values.date;
      this.commit(done);
      return;
    }
  }

  position() {
    const panel = this.options.state.agendaPosition;
    if (!panel) { this.root.style.left = ''; this.root.style.top = ''; this.root.style.right = ''; return; }
    const frame = this.root.parentElement.getBoundingClientRect();
    const top = Math.max(8, Math.min(panel.y, frame.height - this.root.offsetHeight - 8));
    const left = Math.max(8, Math.min(panel.x, frame.width - this.root.offsetWidth - 8));
    this.root.style.left = `${left}px`;
    this.root.style.top = `${top}px`;
    this.root.style.right = 'auto';
  }

  drag(event) {
    if (event.button !== 0 || event.target.closest('button')) return;
    const { left, top } = this.root.getBoundingClientRect();
    const parent = this.root.parentElement.getBoundingClientRect();
    pointerDrag(event, event.currentTarget, (dx, dy) => {
      this.options.state.agendaPosition = { x: left - parent.left + dx, y: top - parent.top + dy };
      this.position();
    }, this.options.save);
  }
}
