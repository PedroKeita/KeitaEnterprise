// "Search or run" (V2 / M1): one box finds employees, rooms, departments, tasks and deliverables, and runs actions.
// Pure: builds the entries from the state and ranks them for a query.

export interface Entry { kind: 'action' | 'agent' | 'dept' | 'room' | 'task' | 'deliverable'; id: string; label: string; detail?: string; keys?: string }

export const KIND_LABEL: Record<Entry['kind'], string> = {
  action: 'Actions', agent: 'Employees', dept: 'Departments', room: 'Rooms', task: 'Tasks', deliverable: 'Deliverables',
};

export const ACTIONS: Entry[] = [
  { kind: 'action', id: 'new-task', label: 'New task', keys: 'Ctrl N' },
  { kind: 'action', id: 'meeting', label: 'General meeting', keys: 'Ctrl M' },
  { kind: 'action', id: 'radar', label: 'Run AI radar now' },
  { kind: 'action', id: 'home', label: 'Open Home', keys: 'Alt 1' },
  { kind: 'action', id: 'decisions', label: 'Open Decisions', keys: 'Alt 2' },
  { kind: 'action', id: 'office', label: 'Open the Office', keys: 'Alt 3' },
  { kind: 'action', id: 'tasks', label: 'Open Tasks', keys: 'Alt 4' },
  { kind: 'action', id: 'deliverables', label: 'Open Deliverables', keys: 'Alt 5' },
  { kind: 'action', id: 'team', label: 'Open Team', keys: 'Alt 6' },
  { kind: 'action', id: 'routines', label: 'Open Routines', keys: 'Alt 7' },
  { kind: 'action', id: 'quotas', label: 'Open AIs', keys: 'Alt 8' },
  { kind: 'action', id: 'connectors', label: 'Open Connectors', keys: 'Alt 9' },
  { kind: 'action', id: 'connections', label: 'Connect an AI' },
  { kind: 'action', id: 'new-dept', label: 'New department' },
  { kind: 'action', id: 'new-agent', label: 'Hire an employee' },
  { kind: 'action', id: 'view-3d', label: 'Office in 3D' },
  { kind: 'action', id: 'view-panel', label: 'Office as a board' },
  { kind: 'action', id: 'settings', label: 'Settings', keys: 'Ctrl ,' },
  { kind: 'action', id: 'help', label: 'Help', keys: 'F1' },
  { kind: 'action', id: 'tour', label: 'Replay the tour' },
];

export function entriesFrom(state: any, deliverables: { path: string }[] = []): Entry[] {
  const dept = (id) => state.departments?.find((d) => d.id === id);
  return [
    ...ACTIONS,
    ...(state.agents ?? []).map((a) => ({ kind: 'agent' as const, id: a.id, label: a.name, detail: [a.role, dept(a.departmentId)?.name].filter(Boolean).join(' · ') })),
    ...(state.departments ?? []).map((d) => ({ kind: 'dept' as const, id: d.id, label: d.name, detail: d.description })),
    ...(state.rooms ?? []).map((r) => ({ kind: 'room' as const, id: r.id, label: r.name, detail: dept(r.departmentId)?.name })),
    ...(state.tasks ?? []).filter((t) => !t.parentId).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 200)
      .map((t) => ({ kind: 'task' as const, id: t.id, label: t.title, detail: state.agents?.find((a) => a.id === t.agentId)?.name })),
    ...deliverables.slice(0, 200).map((d) => ({ kind: 'deliverable' as const, id: d.path, label: d.path.split('/').pop(), detail: d.path })),
  ];
}

const norm = (s: string) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Higher is better; 0 = no match. Name start > word start > anywhere in the name > only in the detail. */
export function score(e: Entry, query: string): number {
  const q = norm(query).trim();
  if (!q) return e.kind === 'action' ? 1 : 0;
  const label = norm(e.label), detail = norm(e.detail ?? '');
  let total = 0;
  for (const w of q.split(/\s+/)) {
    if (label.startsWith(w)) total += 100;
    else if (new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`).test(label)) total += 60;
    else if (label.includes(w)) total += 30;
    else if (detail.includes(w)) total += 10;
    else return 0; // every word must match somewhere
  }
  return total + (e.kind === 'action' ? 5 : 0);
}

/** Up to `limit` best entries, grouped by kind; the group with the best match comes first. */
export function search(entries: Entry[], query: string, limit = 12): Entry[] {
  const hits = entries.map((e) => ({ e, s: score(e, query) })).filter((x) => x.s > 0).sort((a, b) => b.s - a.s).slice(0, limit);
  const best = new Map<string, number>();
  for (const h of hits) if (!best.has(h.e.kind)) best.set(h.e.kind, h.s);
  return hits.sort((a, b) => best.get(b.e.kind) - best.get(a.e.kind) || b.s - a.s).map((x) => x.e);
}
