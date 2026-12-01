const maximumEntries = 80;
const maximumBytes = 24 * 1024 * 1024;
const mergeDelay = 850;
const copy = value => value && typeof value === 'object' ? structuredClone(value) : value;

function slot(project, path) {
  let container = project;
  for (const key of path.slice(0, -1)) {
    container = Array.isArray(container) ? container.find(item => item.id === key) : container?.[key];
    if (!container) return null;
  }
  const tail = path.at(-1);
  const key = Array.isArray(container) ? container.findIndex(item => item.id === tail) : tail;
  return { container, key };
}

function take(project, path) {
  const target = slot(project, path);
  if (!target || !Object.hasOwn(target.container, target.key)) return { present: false };
  const { container, key } = target;
  return { present: true, value: copy(container[key]), index: Array.isArray(container) ? key : undefined };
}

function apply(project, path, snapshot) {
  const target = slot(project, path);
  if (!target) return;
  const { container, key } = target;
  if (Array.isArray(container)) {
    if (!snapshot.present) { if (key >= 0) container.splice(key, 1); }
    else if (key >= 0) container[key] = copy(snapshot.value);
    else container.splice(snapshot.index, 0, copy(snapshot.value));
  } else if (snapshot.present) container[key] = copy(snapshot.value);
  else delete container[key];
}

function equal(a, b) {
  if (a.present !== b.present || a.index !== b.index) return false;
  if (a.value === b.value) return true;
  return typeof a.value === 'object' && typeof b.value === 'object' && JSON.stringify(a.value) === JSON.stringify(b.value);
}

function size(value) {
  if (typeof value === 'string') return value.length * 2;
  if (value && typeof value === 'object') return JSON.stringify(value).length * 2;
  return 16;
}

export class WorkspaceHistory {
  constructor(notify) {
    this.notify = notify;
    this.projects = new Map();
  }

  state(project) {
    if (!this.projects.has(project.id)) this.projects.set(project.id, { undo: [], redo: [], locks: 0, bytes: 0 });
    return this.projects.get(project.id);
  }

  status(project) {
    const state = this.state(project);
    return { undo: !state.locks && state.undo.at(-1)?.label, redo: !state.locks && state.redo.at(-1)?.label };
  }

  separate(project) {
    const last = this.state(project).undo.at(-1);
    if (last) last.mergeKey = null;
  }

  reset(project) { this.projects.delete(project.id); }

  rewriteAssets(project, update) {
    const state = this.state(project);
    for (const entry of [...state.undo, ...state.redo]) {
      for (const patch of entry.patches) if (patch.path[0] === 'assets') {
        update(patch.before.value);
        update(patch.after.value);
      }
    }
  }

  track(project, label, paths, { lock = false } = {}) {
    const state = this.state(project);
    const before = paths.map(path => ({ path, before: take(project, path) }));
    if (lock) { state.locks++; this.notify(false); }
    let completed = false;
    return ({ mergeKey, caret, cancel = false } = {}) => {
      if (completed) return false;
      completed = true;
      if (lock) state.locks--;
      if (cancel) {
        for (const patch of before) apply(project, patch.path, patch.before);
        this.notify(true);
        return false;
      }
      const patches = before.map(patch => ({ ...patch, after: take(project, patch.path) }))
        .filter(patch => !equal(patch.before, patch.after));
      if (!patches.length) { if (lock) this.notify(false); return false; }
      const now = performance.now();
      const last = state.undo.at(-1);
      const coalesce = mergeKey && last?.mergeKey === mergeKey && now - last.time <= mergeDelay &&
        patches.length === 1 && last.patches.length === 1 && equal(last.patches[0].after, patches[0].before);
      if (coalesce) {
        state.bytes -= last.bytes;
        last.patches[0].after = patches[0].after;
        if (caret) last.caret = { before: last.caret?.before, after: caret.after };
        last.time = now;
        if (equal(last.patches[0].before, last.patches[0].after)) state.undo.pop();
        else {
          last.bytes = size(last.patches[0].before.value) + size(last.patches[0].after.value) + 120;
          state.bytes += last.bytes;
        }
      } else {
        const bytes = patches.reduce((total, patch) => total + size(patch.before.value) + size(patch.after.value) + 120, 0);
        state.undo.push({ label, patches, mergeKey, caret, time: now, bytes });
        state.bytes += bytes;
      }
      state.redo = [];
      while (state.undo.length > maximumEntries || (state.undo.length > 1 && state.bytes > maximumBytes)) state.bytes -= state.undo.shift().bytes;
      this.notify(true);
      return true;
    };
  }

  step(project, direction) {
    const state = this.state(project);
    if (state.locks || !state[direction].length) return null;
    const entry = state[direction].pop();
    entry.mergeKey = null;
    const undo = direction === 'undo';
    const patches = undo ? [...entry.patches].reverse() : entry.patches;
    for (const patch of patches) apply(project, patch.path, undo ? patch.before : patch.after);
    if (undo) {
      state.redo.push(entry);
      state.bytes -= entry.bytes;
    } else {
      state.undo.push(entry);
      state.bytes += entry.bytes;
    }
    this.notify(true);
    return entry;
  }
}
