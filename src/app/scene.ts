import { FEATURES, allowedMode } from './features.ts';
import { createScene, webglFailed } from '../scene/factory.ts';
import { SceneHost } from './sceneHost.ts';
import { $, toast, escape } from '../ui/util.ts';
import { savePrefs, applyPrefs } from '../ui/prefs.ts';
import { avatarModal } from '../ui/avatar.ts';
import { ctx, dept, room } from './ctx.ts';
import { deptModal, roomModal } from '../screens/team.ts';
import { openAgent } from '../screens/agent.ts';
import { openMeeting } from '../screens/meeting.ts';

// ---------- 3D ----------
export const scene = new SceneHost((mode) => createScene(mode, $('#scene')), {
  onSelectAgent: (id) => openAgent(id),
  onSelectDept: (id) => deptModal(dept(id)),
  onSelectRoom: (id) => roomModal(room(id)),
  onLayout: (floors) => renderFloors(floors),
  onSelectMeeting: () => openMeeting(),
  onQuality: (tier, fps) => toast(tier === 1 ? `3D was slow (${fps} FPS): lowered the sharpness` : `3D still slow (${fps} FPS): turned off shadows`),
  onFloorChange: (current, fp, locked, building) => floorChanged(current, fp, locked, building),
}, allowedMode(ctx.prefs.sceneMode));
(window as any).__scene = scene;
/** Shows the current mode on the top buttons and hides what only matters in 3D (floors, hint, crosshair). */
export function showMode() {
  const mode = webglFailed && scene.mode === '3d' ? 'painel' : scene.mode;
  document.querySelectorAll<HTMLElement>('[data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === mode)));
  document.body.classList.toggle('view-panel', mode === 'painel');
  document.body.classList.toggle('view-2d', mode === '2d');
}
export function setMode(mode) {
  mode = allowedMode(mode);
  if (scene.fp.on) scene.exitFirstPerson();
  scene.switchTo(mode);
  ctx.prefs = { ...ctx.prefs, sceneMode: mode };
  savePrefs(ctx.prefs);
  showMode();
  document.dispatchEvent(new Event('keita:mode'));
  renderFloors(scene.floors);
}
document.querySelector('.view-modes').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-view]');
  if (b && !b.disabled) setMode(b.dataset.view);
});
document.querySelectorAll<HTMLElement>('[data-view="2d"]').forEach((b) => (b.hidden = !FEATURES.view2d));
showMode();
if (webglFailed) setTimeout(() => toast('This computer could not open the 3D view. Showing the Panel.', 'erro'), 500);
Object.defineProperty(window, '__office', { get: () => scene.view }); // auditRoutes() in the console
export const usePrefs = () => { applyPrefs(ctx.prefs); scene.setLowPower(ctx.prefs.lowPower); scene.setReduceMotion(ctx.prefs.reduceMotion); (scene.view as any).setLook?.(ctx.prefs); };
usePrefs();
export let buildingPanel; // building open in the panel (to redraw only when it changes)
export function floorChanged(current, fp, locked, building = null) {
  document.dispatchEvent(new Event('keita:floor')); // floor queue (src/screens/floorQueue.ts)
  if (building !== buildingPanel) return renderFloors(scene.floors ?? []);
  document.querySelectorAll<HTMLElement>('#floors [data-floor]').forEach((b) => b.classList.toggle('on', b.dataset.floor === String(current)));
  document.querySelectorAll<HTMLElement>('#floors [data-building]').forEach((b) => b.classList.toggle('on', !current && b.dataset.building === building));
  $('#floors [data-campus]')?.classList.toggle('on', !current && !building && !fp);
  $('#floors [data-fp]').classList.toggle('on', fp);
  $('#floors [data-fp]').textContent = fp ? 'Leave first person' : 'First person';
  document.body.classList.toggle('fp', fp);
  document.body.classList.toggle('fp-locked', !!locked);
  $('.hint').textContent = fp
    ? (locked ? 'WASD walks · Shift runs · E up / Q down a floor · P back to the courtyard · aim and click an employee · Esc releases the mouse'
      : 'Click the scene to walk in first person')
    : scene.mode === '2d' ? 'Click an employee to chat · pick the building and floor below'
    : 'Drag to rotate · right button pans · wheel zooms · pick a building and a floor to look inside';
}

// campus panel: buildings and, in the open building, one button per floor
export function renderFloors(floors) {
  const el = $('#floors');
  const cur = scene.currentBuilding ?? null;
  buildingPanel = cur;
  const towers = scene.buildings ?? [];
  el.innerHTML = `<div class="ftitle">Campus</div>
    <button data-campus>Whole campus</button>
    ${towers.map((b) => `<button data-building="${escape(b.id)}" class="bld">${escape(b.name)}</button>
      ${b.id === cur ? floors.filter((f) => f.b === b.id).sort((x, y) => y.level - x.level)
        .map((f) => `<button data-floor="${escape(f.key)}" class="sub"><span class="fn">${f.level === 0 ? 'T' : f.level}</span><span class="sw" style="background:${f.color}"></span>${escape(f.name)}</button>`).join('') : ''}`).join('')}
    <button data-fp>First person</button>
    <button data-play aria-pressed="${!!(scene.view as any).playing}">${(scene.view as any).playing ? 'Stop playing' : 'Play'}</button>
    <button data-avatar>My character</button>`;
  scene.onFloorChange?.(scene.currentFloor, scene.fp.on, scene.fp.controls.isLocked, cur);
}
$('#floors').addEventListener('click', (e) => {
  const b = (e.target as any).closest('button');
  if (!b) return;
  if (b.dataset.play !== undefined) { (scene.view as any).togglePlay?.(); return renderFloors(scene.floors ?? []); }
  if (b.dataset.avatar !== undefined) return avatarModal(ctx.prefs, (avatar) => { ctx.prefs = { ...ctx.prefs, avatar }; savePrefs(ctx.prefs); usePrefs(); });
  if (b.dataset.fp !== undefined) return scene.fp.on ? scene.exitFirstPerson() : scene.enterFirstPerson();
  if (b.dataset.campus !== undefined) return scene.fp.on ? scene.exitFirstPerson() : scene.focusFloor(null);
  if (b.dataset.building) return scene.fp.on ? scene.enterFirstPerson(`${b.dataset.building}:0`) : scene.focusBuilding(b.dataset.building);
  scene.focusFloor(b.dataset.floor);
});
