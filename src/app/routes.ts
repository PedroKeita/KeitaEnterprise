// Routes of the app (V2 handoff 15.1 and 15.5): every page and panel has an address, and opening the app again
// returns to the last one. Pure: matching and the layer of each route; src/app/router.ts does the opening.

/** Layers of page 07: the office is the floor; a destination is a panel over it or a page over the whole area;
 *  a detail (task, employee, conversation) sits on the right; a modal covers everything. */
export type Layer = 'office' | 'page' | 'panel' | 'detail' | 'modal';

export interface RouteDef { pattern: string; name: string; layer: Layer; screen?: string }

export const ROUTES: RouteDef[] = [
  { pattern: '/office', name: 'office', layer: 'office', screen: 'office' },
  { pattern: '/office/board', name: 'office-board', layer: 'office', screen: 'office' },
  { pattern: '/office/meeting', name: 'meeting', layer: 'panel', screen: 'office' },
  { pattern: '/office/walk', name: 'walk', layer: 'office', screen: 'office' },
  { pattern: '/office/:building', name: 'office-building', layer: 'office', screen: 'office' },
  { pattern: '/office/:building/:floor', name: 'office-floor', layer: 'office', screen: 'office' },
  { pattern: '/home', name: 'home', layer: 'panel', screen: 'home' },
  { pattern: '/decisions', name: 'decisions', layer: 'panel', screen: 'decisions' },
  { pattern: '/decisions/:id', name: 'decision', layer: 'panel', screen: 'decisions' },
  { pattern: '/tasks', name: 'tasks', layer: 'page', screen: 'tasks' },
  { pattern: '/tasks/new', name: 'new-task', layer: 'modal' },
  { pattern: '/tasks/:id', name: 'task', layer: 'detail' },
  { pattern: '/deliverables', name: 'deliverables', layer: 'page', screen: 'deliverables' },
  { pattern: '/deliverables/:id', name: 'deliverable', layer: 'page', screen: 'deliverables' },
  { pattern: '/team', name: 'team', layer: 'page', screen: 'team' },
  { pattern: '/team/chart', name: 'team-chart', layer: 'page', screen: 'team' },
  { pattern: '/team/skills', name: 'team-skills', layer: 'page', screen: 'team' },
  { pattern: '/team/:id', name: 'employee', layer: 'page', screen: 'team' },
  { pattern: '/team/:id/memory', name: 'employee-memory', layer: 'page', screen: 'team' },
  { pattern: '/team/:id/tasks', name: 'employee-tasks', layer: 'page', screen: 'team' },
  { pattern: '/chat/:id', name: 'chat', layer: 'detail' },
  { pattern: '/routines', name: 'routines', layer: 'page', screen: 'routines' },
  { pattern: '/ais/quotas', name: 'quotas', layer: 'page', screen: 'ai' },
  { pattern: '/ais/connections', name: 'connections', layer: 'page', screen: 'ai' },
  { pattern: '/connectors', name: 'connectors', layer: 'page', screen: 'connectors' },
  { pattern: '/connectors/:id', name: 'connector', layer: 'page', screen: 'connectors' },
  { pattern: '/settings', name: 'settings', layer: 'page', screen: 'settings' },
  { pattern: '/help', name: 'help', layer: 'page', screen: 'help' },
];

export interface Match { def: RouteDef; params: Record<string, string>; path: string }

/** The route for a path ("/tasks/t_12"), or null. Fixed segments win over parameters. */
export function matchRoute(path: string): Match | null {
  const clean = '/' + String(path ?? '').replace(/^#?\/*/, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
  const parts = clean.split('/').filter(Boolean);
  let best: Match | null = null, bestScore = -1;
  for (const def of ROUTES) {
    const segs = def.pattern.split('/').filter(Boolean);
    if (segs.length !== parts.length) continue;
    const params: Record<string, string> = {};
    let score = 0, ok = true;
    for (let i = 0; i < segs.length; i++) {
      if (segs[i].startsWith(':')) { try { params[segs[i].slice(1)] = decodeURIComponent(parts[i]); } catch { ok = false; break; } }
      else if (segs[i] === parts[i]) score++;
      else { ok = false; break; }
    }
    if (ok && score > bestScore) { best = { def, params, path: clean }; bestScore = score; }
  }
  return best;
}

/** Builds a path from a route name and its parameters. */
export function pathOf(name: string, params: Record<string, string> = {}): string {
  const def = ROUTES.find((r) => r.name === name);
  if (!def) throw new Error(`Unknown route: ${name}`);
  return def.pattern.replace(/:(\w+)/g, (_, k) => encodeURIComponent(params[k] ?? ''));
}

/** What a reopened app may return to: the office, a page or a panel. Modals and details are not restored. */
export const restorable = (path: string | null | undefined) => {
  const m = path ? matchRoute(path) : null;
  return !!m && ['office', 'page', 'panel'].includes(m.def.layer) && m.def.name !== 'meeting';
};

/** Where the app opens (page 07, "When the app opens"): first run → setup; a notification → its decision;
 *  something changed since the last visit → Home; otherwise the office, at the last place seen. */
export function startRoute(o: { onboarded: boolean; hash: string; changed: boolean; last: string | null }): string | null {
  if (!o.onboarded) return null;
  const fromHash = o.hash && matchRoute(o.hash) ? matchRoute(o.hash)!.path : null;
  if (fromHash && fromHash !== '/') return fromHash;
  if (o.changed) return '/home';
  if (o.last && restorable(o.last) && matchRoute(o.last)!.def.name !== 'home') return matchRoute(o.last)!.path;
  return '/office';
}
