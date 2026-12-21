// "Search or run" (V2 / M1), Ctrl+K: finds employees, departments, rooms, tasks and deliverables, and runs actions.
import { api, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { ctx, dept, room } from '../app/ctx.ts';
import { entriesFrom, search, KIND_LABEL, type Entry } from '../app/palette.ts';
import { runShortcut } from '../app/keys.ts';
import { openAgent } from './agent.ts';
import { deptModal, roomModal } from './team.ts';
import { taskModal } from './tasks.ts';
import { deliverablesModal } from './deliverables.ts';
import { scene } from '../app/scene.ts';

let deliverables: { path: string }[] = [];

function run(e: Entry) {
  if (e.kind === 'action') return runShortcut(e.id);
  if (e.kind === 'agent') { scene.focus(e.id); return openAgent(e.id); }
  if (e.kind === 'dept') return deptModal(dept(e.id));
  if (e.kind === 'room') return roomModal(room(e.id));
  if (e.kind === 'task') return taskModal(e.id);
  if (e.kind === 'deliverable') return deliverablesModal(e.id);
}

export function paletteModal() {
  let results: Entry[] = [];
  let active = 0;
  const all = () => entriesFrom(ctx.state, deliverables);
  modal({
    title: 'Search or run',
    body: `<label class="sr-only" for="palette-q">Search employees, tasks, deliverables or actions</label>
      <input id="palette-q" name="q" autocomplete="off" placeholder="Type a name, a task, a file or an action (e.g. new task)" role="combobox" aria-expanded="true" aria-controls="palette-list">
      <ul id="palette-list" class="palette-list" role="listbox" aria-label="Results"></ul>
      <p class="sub palette-help">↑ ↓ to move · Enter to open · Esc to close</p>`,
    onOpen: (form) => {
      const input = form.querySelector<HTMLInputElement>('#palette-q');
      const list = form.querySelector<HTMLElement>('#palette-list');
      const draw = () => {
        results = search(all(), input.value);
        active = Math.min(active, Math.max(0, results.length - 1));
        let lastKind = '';
        list.innerHTML = results.map((e, i) => {
          const head = e.kind !== lastKind ? `<li class="palette-kind text-label" role="presentation">${KIND_LABEL[e.kind]}</li>` : '';
          lastKind = e.kind;
          return `${head}<li id="palette-${i}" role="option" aria-selected="${i === active}" class="palette-item${i === active ? ' on' : ''}" data-i="${i}">
            <span class="palette-label">${escape(e.label)}</span>${e.detail ? `<span class="sub">${escape(String(e.detail).slice(0, 80))}</span>` : ''}${e.keys ? `<kbd>${escape(e.keys)}</kbd>` : ''}</li>`;
        }).join('') || '<li class="sub" role="presentation">Nothing found.</li>';
        input.setAttribute('aria-activedescendant', results.length ? `palette-${active}` : '');
      };
      const choose = (i: number) => {
        const e = results[i];
        if (!e) return;
        (document.querySelector('#modal-root') as HTMLElement).innerHTML = '';
        setTimeout(() => run(e), 20);
      };
      input.addEventListener('input', () => { active = 0; draw(); });
      input.addEventListener('keydown', (ev) => {
        if (ev.key === 'ArrowDown') { ev.preventDefault(); active = Math.min(results.length - 1, active + 1); draw(); }
        else if (ev.key === 'ArrowUp') { ev.preventDefault(); active = Math.max(0, active - 1); draw(); }
        else if (ev.key === 'Enter') { ev.preventDefault(); choose(active); }
      });
      list.addEventListener('click', (ev) => {
        const li = (ev.target as HTMLElement).closest<HTMLElement>('[data-i]');
        if (li) choose(Number(li.dataset.i));
      });
      draw();
      input.focus();
      // deliverables come from the server; the list fills in when they arrive
      api('/entregas').then((d) => { deliverables = Array.isArray(d) ? d : []; draw(); }).catch(() => {});
    },
    onSubmit: async () => {},
  });
}

addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); paletteModal(); }
});
