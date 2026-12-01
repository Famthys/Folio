import { uuid } from './ui.mjs';

export function newProject(name) {
  return { id: uuid(), name, assets: [], cards: [], groups: [], connections: [], checklist: {}, events: [], camera: null };
}

export function emptyState() {
  return { version: 2, active: null, agendaOpen: false, agendaCollapsed: false, projects: [] };
}
