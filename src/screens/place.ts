// The place menu (Figma W34b): the place name at the top left of the office opens campus, buildings and rooms,
// with Edit room and New room. Also: Walk the building (W35) and Expand (W41).
import { $, escape } from '../ui/util.ts';
import { ctx } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { go } from '../app/router.ts';
import { popover, closePopover } from '../ui/popover.ts';
import { roomModal } from './team.ts';
import { ic } from '../ui/kit.ts';

const people = (n: number) => (n ? `${n} agent${n === 1 ? '' : 's'}` : 'Empty');
const enc = encodeURIComponent;

/** The name shown on the button: the floor, the building or Campus. */
export function placeName() {
  const f = scene.floors?.find((x) => x.key === scene.currentFloor);
  if (f) return f.name;
  const b = scene.buildings?.find((x) => x.id === scene.currentBuilding);
  return b ? b.name : 'Campus';
}
export function renderPlace() { const el = $('#place-name'); if (el && el.textContent !== placeName()) el.textContent = placeName(); }

function menu() {
  const floors = scene.floors ?? [];
  const rows = (scene.buildings ?? []).map((b) => {
    const fs = floors.filter((f) => f.b === b.id).sort((x, y) => x.level - y.level);
    return `<button type="button" class="pop-row lvl1${scene.currentBuilding === b.id && !scene.currentFloor ? ' on' : ''}" data-go="/office/${enc(b.id)}"><span class="grow">${escape(b.name)}</span><span class="sub">${fs.length} floor${fs.length === 1 ? '' : 's'}</span></button>
      ${fs.map((f) => {
        const room = ctx.state.rooms?.find((r) => r.departmentId === f.deptId);
        const n = ctx.state.agents.filter((a) => a.departmentId === f.deptId).length;
        const waits = ctx.state.tasks.some((t) => t.status === 'precisa_dono' && ctx.state.agents.find((a) => a.id === t.agentId)?.departmentId === f.deptId);
        return `<div class="pop-row lvl2${scene.currentFloor === f.key ? ' on' : ''}"><button type="button" class="grow link-row" data-go="/office/${enc(b.id)}/${enc(f.key)}">${waits ? '<span class="amber-dot" aria-label="Needs you"></span>' : ''}${escape(f.name)}</button><span class="sub">${people(n)}</span>${room ? `<button type="button" class="icon-btn" data-edit-room="${escape(room.id)}" aria-label="Edit ${escape(room.name)}">${ic('pencil')}</button>` : ''}</div>`;
      }).join('')}`;
  }).join('');
  return `<button type="button" class="pop-row${!scene.currentBuilding ? ' on' : ''}" data-go="/office"><span class="grow"><b>Campus</b></span><span class="sub">All buildings</span></button>${rows}
    <div class="pop-foot" style="justify-content:flex-start"><button type="button" class="link-btn" data-new-room>+ New room</button></div>`;
}

$('#place-btn').addEventListener('click', (e) => {
  e.stopPropagation();
  popover($('#place-btn'), menu(), {
    label: 'Choose a place', align: 'left',
    onClick: (t) => {
      const to = t.closest<HTMLElement>('[data-go]')?.dataset.go;
      if (to) { closePopover(); return go(to); }
      const r = t.closest<HTMLElement>('[data-edit-room]')?.dataset.editRoom;
      if (r) { closePopover(); return roomModal(ctx.state.rooms.find((x) => x.id === r)); }
      if (t.closest('[data-new-room]')) { closePopover(); roomModal(null); }
    },
  });
});

// Walk the building (W35): first person on the current floor, or the ground floor
document.querySelector('[data-walk]')?.addEventListener('click', () => {
  if (scene.fp.on) return scene.exitFirstPerson();
  scene.enterFirstPerson(scene.currentFloor ?? undefined);
});

// Expand (W41): hides the menu and the panels; Esc brings them back
const expand = document.querySelector<HTMLButtonElement>('[data-expand]')!;
const setExpanded = (on: boolean) => { document.body.classList.toggle('expanded', on); expand.setAttribute('aria-pressed', String(on)); };
expand.addEventListener('click', () => setExpanded(!document.body.classList.contains('expanded')));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('expanded')) { setExpanded(false); e.stopPropagation(); } }, true);
document.addEventListener('keita:floor', renderPlace);

// Zoom (W41): the buttons and the mouse wheel do the same
const level = document.querySelector<HTMLElement>('[data-zoom-level]');
document.querySelector('.scene-zoom')?.addEventListener('click', (e) => {
  const z = (e.target as HTMLElement).closest<HTMLElement>('[data-zoom]')?.dataset.zoom;
  if (!z) return;
  const now = scene.zoomBy(z === 'in' ? 1.2 : 1 / 1.2);
  if (level) level.textContent = `${Math.round(now * 100)}%`;
});

// General meeting and Walk (W41): at the bottom left on the campus, beside the view selector with a building, a floor
// or the board open (W42, W34, W33), and back to the bottom when a panel needs the space
const actions = document.querySelector<HTMLElement>('.scene-actions')!;
const tools = document.querySelector<HTMLElement>('.scene-tools')!;
const PANELS = '#task-panel:not(.hidden), #sidebar:not(.hidden), #home:not(.hidden), #meeting:not(.hidden), #decisions:not(.hidden)';
function placeActions() {
  const inline = (scene.mode === 'painel' || !!scene.currentBuilding) && !document.querySelector(PANELS);
  const home = inline ? tools : document.body;
  if (actions.parentElement === home) return;
  if (inline) tools.append(actions); else tools.after(actions);
}
for (const name of ['keita:floor', 'keita:mode']) document.addEventListener(name, placeActions);
const watch = new MutationObserver(placeActions);
for (const id of ['task-panel', 'sidebar', 'home', 'meeting', 'decisions']) watch.observe($(`#${id}`), { attributes: true, attributeFilter: ['class'] });
