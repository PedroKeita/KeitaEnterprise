// Router (V2 handoff 15.1): the address in the window says where you are (#/tasks, #/tasks/t_12, #/office/b1/2…).
// Going to a destination replaces the one open; a detail (task, employee) opens over it; closing anything goes back
// to what was under it. The last place is saved and the app reopens there.
import { $ } from '../ui/util.ts';
import { matchRoute, restorable, type Match } from './routes.ts';

const LAST_KEY = 'keita.route.last';
/** The address the window opened with (a notification's link), read before anything changes it. */
export const initialHash = location.hash.slice(1);
type Opener = (m: Match) => unknown;

const openers: Record<string, Opener> = {};
let closeAll: (keep: { detail?: boolean }) => void = () => {};
let escLayer: () => boolean = () => false;
let current: Match | null = null;
/** The office or page under panels, details and modals: where closing goes back to. */
let base = '/office';
let applying = false;

export const route = () => current;
let previous: Match | null = null;
/** Where you were before the current place (the review goes to the next decision when you came from Decisions). */
export const previousRoute = () => previous;
export const baseRoute = () => base;

/** Screens register what opens each route, and how to clear the screen before a new destination. */
export function defineRoutes(map: Record<string, Opener>, clear: typeof closeAll, esc: typeof escLayer) {
  Object.assign(openers, map);
  closeAll = clear;
  escLayer = esc;
}

const save = (path: string) => { if (restorable(path)) try { localStorage.setItem(LAST_KEY, path); } catch { /* no storage */ } };
export const lastRoute = () => { try { return localStorage.getItem(LAST_KEY); } catch { return null; } };

/** Goes to a path. The same path again re-runs it (e.g. Decisions on another decision). */
export function go(path: string, { replace = false } = {}) {
  const m = matchRoute(path);
  if (!m) return;
  const hash = '#' + m.path;
  if (location.hash === hash) return apply(m);
  if (replace) { history.replaceState(null, '', hash); apply(m); } else location.hash = hash;
}

function apply(m: Match) {
  const before = current;
  previous = before;
  current = m;
  const { layer } = m.def;
  if (layer === 'office' || layer === 'page' || layer === 'panel') {
    // a destination replaces the open one (page 07: L1, one at a time)
    const sameOffice = layer === 'office' && before?.def.layer === 'office';
    if (!sameOffice) closeAll({});
    if (layer !== 'panel') base = m.path;
  } else if (layer === 'detail') {
    closeAll({ detail: false });
  }
  save(m.path);
  applying = true;
  try { openers[m.def.name]?.(m); } finally { applying = false; }
}

/** Records a place without opening it again (the office camera moved, a panel opened from inside a screen). */
export function note(path: string) {
  const m = matchRoute(path);
  if (!m || (current && current.path === m.path)) return;
  current = m;
  if (m.def.layer === 'office' || m.def.layer === 'page') base = m.path;
  history.replaceState(null, '', '#' + m.path);
  save(m.path);
}

/** A layer closed by itself (✕, Esc, a click outside): the address goes back to what is under it. */
export function closed(layer: 'page' | 'panel' | 'detail' | 'modal', name?: string) {
  if (applying || !current) return;
  if (current.def.layer !== layer || (name && current.def.name !== name)) return;
  const back = layer === 'page' ? '/office' : base;
  current = matchRoute(back);
  history.replaceState(null, '', '#' + back);
  save(back);
}

addEventListener('hashchange', () => {
  const m = matchRoute(location.hash.slice(1));
  if (m && m.path !== current?.path) apply(m);
});

/** Esc after the windows and popovers (src/ui/modal.ts takes it first): detail, then panel, then page. */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented || !current) return;
  if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
  if ($('#modal-root').children.length) return;
  if (escLayer()) { e.preventDefault(); return; }
  if (current.def.layer === 'page') { e.preventDefault(); go('/office'); }
});

/** Opening from the start: the hash, if any, wins; otherwise startRoute() decides. */
export function startAt(path: string | null) {
  if (path) go(path, { replace: true });
}
