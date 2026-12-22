// "Floor queue" beside the 3D scene (Figma 3D-M3 / 3D-M4): breadcrumb Campus / building / floor,
// the agents on the open floor with their desk state, and Esc to step back out.
import { $, escape } from '../ui/util.ts';
import { ctx, agent } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { deskState, DESK_STATE_TEXT } from '../app/deskState.ts';
import { openTaskPanel } from './taskPanel.ts';
import { decisionsModal } from './decisions.ts';

const panel = () => $('#floor-queue');

function latestTask(agentId: string, statuses: string[]) {
  return ctx.state.tasks.filter((t) => t.agentId === agentId && statuses.includes(t.status)).sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))[0];
}

export function renderFloorQueue() {
  const el = panel();
  if (!el) return;
  const key = scene.mode === '3d' && !scene.fp.on ? scene.currentFloor : null;
  const floor = key ? scene.floors?.find((f) => f.key === key) : null;
  el.classList.toggle('hidden', !floor);
  if (!floor) return;
  const ids = scene.agentsOnFloor(key);
  const now = Date.now();
  const rows = ids.map((id) => {
    const a = agent(id);
    const ds = deskState(a, ctx.state.tasks, now);
    return `<li><button type="button" class="fq-row" data-agent="${escape(id)}" data-state="${ds ?? 'free'}">
      <span class="fq-dot" aria-hidden="true"></span><b>${escape(a?.name ?? id)}</b>
      <span class="fq-state">${ds ? DESK_STATE_TEXT[ds] : 'Free'}</span></button></li>`;
  }).join('');
  const level = floor.level === 0 ? 'Ground floor' : `Floor ${floor.level}`;
  el.innerHTML = `
    <nav class="fq-crumbs text-caption" aria-label="Where you are">
      <button type="button" class="link" data-go="campus">Campus</button><span aria-hidden="true">/</span>
      <button type="button" class="link" data-go="building">${escape(floor.bname ?? '')}</button><span aria-hidden="true">/</span>
      <span aria-current="location">${escape(floor.name)}</span>
    </nav>
    <div class="fq-head">
      <div class="text-label">Floor queue · ${ids.length} ${ids.length === 1 ? 'agent' : 'agents'}</div>
      <h3>${escape(floor.name)}</h3><div class="sub">${level} · Pick a name to find the desk. Esc goes back.</div>
    </div>
    <ul class="fq-list">${rows || '<li class="sub">Nobody on this floor yet.</li>'}</ul>`;
}

panel()?.addEventListener('click', (e) => {
  const t = e.target as HTMLElement;
  const go = t.closest<HTMLElement>('[data-go]')?.dataset.go;
  if (go === 'campus') return scene.focusFloor(null);
  if (go === 'building' && scene.currentBuilding) return scene.focusBuilding(scene.currentBuilding);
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
