// "Floor queue" beside the 3D scene (Figma W34 / W42): breadcrumb Campus > building > floor,
// the floors of the open building or the agents on the open floor, and Esc to step back out.
import { $, escape } from '../ui/util.ts';
import { ctx, agent } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { deskState, DESK_STATE_TEXT } from '../app/deskState.ts';
import { ic } from '../ui/kit.ts';
import { openTaskPanel } from './taskPanel.ts';
import { decisionsModal } from './decisions.ts';

const panel = () => $('#floor-queue');

function latestTask(agentId: string, statuses: string[]) {
  return ctx.state.tasks.filter((t) => t.agentId === agentId && statuses.includes(t.status)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
}

const crumbs = (parts: { name: string; go?: string }[]) => `<nav class="fq-crumbs" aria-label="Where you are">${parts.map((p, i) =>
  `${i ? ic('chevronRight') : ''}${p.go ? `<button type="button" class="link" data-go="${p.go}">${escape(p.name)}</button>` : `<span aria-current="location">${escape(p.name)}</span>`}`).join('')}</nav>`;

/** A building open (W42): its floors from the top down, with who is there and who needs you. */
function renderBuilding(el: HTMLElement, id: string) {
  const building = scene.buildings?.find((b) => b.id === id);
  const floors = (scene.floors ?? []).filter((f) => f.b === id).sort((x, y) => y.level - x.level);
  const now = Date.now();
  const rows = floors.map((f) => {
    const ids = scene.agentsOnFloor(f.key);
    const needs = ids.filter((a) => deskState(agent(a), ctx.state.tasks, now) === 'needs-decision').length;
    const note = `${ids.length ? `${ids.length} agent${ids.length === 1 ? '' : 's'}` : 'Free'}${needs ? `, ${needs} need${needs === 1 ? 's' : ''} you` : ''}`;
    return `<li><button type="button" class="fq-row" data-floor="${escape(f.key)}"><b>${f.level === 0 ? 'G' : f.level} · ${escape(f.name)}</b><span class="fq-state">${note}</span>${ic('chevronRight')}</button></li>`;
  }).join('');
  el.innerHTML = `${crumbs([{ name: 'Campus', go: 'campus' }, { name: building?.name ?? '' }])}<ul class="fq-list">${rows}</ul>`;
}

export function renderFloorQueue() {
  const el = panel();
  if (!el) return;
  const free = scene.mode === '3d' && !scene.fp.on;
  const key = free ? scene.currentFloor : null;
  const floor = key ? scene.floors?.find((f) => f.key === key) : null;
  const buildingId = free && !floor ? scene.currentBuilding : null;
  el.classList.toggle('hidden', !floor && !buildingId);
  if (buildingId) return renderBuilding(el, buildingId);
  if (!floor) return;
  const now = Date.now();
  const people = scene.agentsOnFloor(key).map((id) => ({ id, name: agent(id)?.name ?? id, state: deskState(agent(id), ctx.state.tasks, now) }));
  const rows = people.map((p) => `<li><button type="button" class="fq-row" data-agent="${escape(p.id)}" data-state="${p.state ?? 'free'}">
      <span class="fq-dot" aria-hidden="true"></span><b>${escape(p.name)}</b><span class="fq-state">${p.state ? DESK_STATE_TEXT[p.state] : 'Free'}</span></button></li>`).join('');
  const waiting = people.find((p) => p.state === 'needs-decision');
  el.innerHTML = `${crumbs([{ name: 'Campus', go: 'campus' }, { name: floor.bname ?? '', go: 'building' }, { name: floor.name }])}
    <ul class="fq-list">${rows || '<li class="sub">Nobody on this floor yet.</li>'}</ul>
    ${waiting ? `<button type="button" class="fq-review" data-review="${escape(waiting.id)}">Review request</button>` : ''}`;
}

panel()?.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const go = t.closest<HTMLElement>('[data-go]')?.dataset.go;
  if (go === 'campus') return scene.focusFloor(null);
  if (go === 'building' && scene.currentBuilding) return scene.focusBuilding(scene.currentBuilding);
  const floorKey = t.closest<HTMLElement>('[data-floor]')?.dataset.floor;
  if (floorKey) return scene.focusFloor(floorKey);
  const waits = t.closest<HTMLElement>('[data-review]')?.dataset.review;
  if (waits) return decisionsModal(latestTask(waits, ['precisa_dono'])?.id);
  const row = t.closest<HTMLElement>('[data-agent]');
  if (!row) return;
  const id = row.dataset.agent;
  scene.focus(id);
  // a desk that waits for you opens what it needs
  if (row.dataset.state === 'needs-decision') return decisionsModal(latestTask(id, ['precisa_dono'])?.id);
  if (row.dataset.state === 'ready-for-review' || row.dataset.state === 'in-progress') {
    const task = latestTask(id, row.dataset.state === 'in-progress' ? ['em_andamento'] : ['concluida']);
    if (task) openTaskPanel(task.id);
  }
});

/** Esc steps out: floor → building → campus (only when no window or panel is open). */
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || scene.mode !== '3d' || scene.fp.on) return;
  if (document.querySelector('#modal-root .modal') || document.querySelector('#task-panel:not(.hidden), #home:not(.hidden), #sidebar:not(.hidden), #meeting:not(.hidden), #page:not(.hidden)')) return;
  if ((e.target as HTMLElement)?.closest?.('input, textarea, select')) return;
  if (scene.currentFloor && scene.currentBuilding) scene.focusBuilding(scene.currentBuilding);
  else if (scene.currentBuilding) scene.focusFloor(null);
}, { capture: true }); // runs before the panels' own Esc, so closing a panel doesn't also step out
document.addEventListener('keita:floor', () => renderFloorQueue());
