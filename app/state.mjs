import { uuid } from './ui.mjs';

export function newCanvas() {
  return { cards: [], groups: [], connections: [], camera: null };
}

export function newProject(name) {
  return { id: uuid(), name, assets: [], ...newCanvas(), checklist: {}, events: [] };
}

export function emptyState() {
  return { version: 2, active: null, agendaOpen: false, agendaCollapsed: false, projects: [] };
}
