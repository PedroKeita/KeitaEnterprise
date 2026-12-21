// Simulated mode (V2 / M3, Figma W09): with no AI connected the agents simulate, so Keita can be tried at once.
// A band says so, offers to connect an AI or to try a suggested first task, and a 3-step tour shows the basics.
import { $, escape } from '../ui/util.ts';
import { ctx } from '../app/ctx.ts';

const TOUR_KEY = 'keita.tour.done';
const DRAFT_KEY = 'keita.newTask.draft';
export const FIRST_TASK = 'Plan my week: list my 5 most important tasks, each with a deadline and the first step.';

/** No agent has a real AI right now (every brain is the simulation). */
export const noAiConnected = () => {
  const brains = Object.values(ctx.models?.brains ?? {});
  return brains.length > 0 && brains.every((b) => /simula/i.test(String(b)));
};

let run: (action: string) => void = () => {};
/** shell.ts hands its runAction (avoids an import cycle). */
export function setSimulationActions(fn: (action: string) => void) { run = fn; }

export function renderSimulationBand() {
  let band = $('#sim-band');
  const show = noAiConnected() && !!ctx.state?.settings?.onboarded;
  if (!show) { band?.remove(); return; }
  if (band) return;
  band = document.createElement('div');
  band.id = 'sim-band';
  band.setAttribute('role', 'status');
  band.innerHTML = `<span><b>No AI connected.</b> The agents are simulating so you can try Keita.</span>
    <button type="button" data-sim="connect">Connect an AI</button>
    <button type="button" class="primary" data-sim="try">Try a first task</button>`;
  document.body.appendChild(band);
  band.addEventListener('click', (e) => {
    const act = (e.target as HTMLElement).closest<HTMLElement>('[data-sim]')?.dataset.sim;
    if (act === 'connect') run('connections');
    if (act === 'try') {
      try { localStorage.setItem(DRAFT_KEY, JSON.stringify({ description: FIRST_TASK })); } catch { /* no storage */ }
      run('new-task');
    }
  });
}

const STEPS = [
  { target: '[data-action="new-task"]', title: 'Ask for anything', text: 'Write what you need. The Board picks who does it, or you choose.' },
  { target: '#scene', title: 'Watch the company work', text: 'Each desk shows its state. Click an agent to chat; pick a floor to see the queue.' },
  { target: '[data-screen="decisions"]', title: 'When they need you', text: 'Questions and deliverables to review show up here and on the bell.' },
];

/** The 3-step tour, once per computer (after the first use). */
export function maybeStartTour(force = false) {
  try { if (!force && localStorage.getItem(TOUR_KEY)) return; } catch { return; }
  if (!ctx.state?.settings?.onboarded) return;
  let i = 0;
  const pop = document.createElement('div');
  pop.id = 'tour';
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Quick tour');
  document.body.appendChild(pop);
  const finish = () => { pop.remove(); document.querySelectorAll('.tour-target').forEach((el) => el.classList.remove('tour-target')); try { localStorage.setItem(TOUR_KEY, '1'); } catch { /* no storage */ } };
  const draw = () => {
    document.querySelectorAll('.tour-target').forEach((el) => el.classList.remove('tour-target'));
    const s = STEPS[i];
    const el = document.querySelector<HTMLElement>(s.target);
    el?.classList.add('tour-target');
    const r = el?.getBoundingClientRect();
    pop.innerHTML = `<div class="text-label">Step ${i + 1} of ${STEPS.length}</div><h3>${escape(s.title)}</h3><p>${escape(s.text)}</p>
      <div class="tour-foot"><button type="button" class="ghost" data-tour="skip">Skip</button><button type="button" class="primary" data-tour="next">${i === STEPS.length - 1 ? 'Done' : 'Next'}</button></div>`;
    const left = r ? Math.min(innerWidth - 300, Math.max(12, r.left + (r.width > 400 ? r.width / 2 - 140 : r.width + 12))) : innerWidth / 2 - 140;
    const top = r ? Math.min(innerHeight - 190, Math.max(60, r.width > 400 ? r.top + 80 : r.top - 10)) : 120;
    Object.assign(pop.style, { left: `${left}px`, top: `${top}px` });
    pop.querySelector<HTMLButtonElement>('[data-tour="next"]').focus();
  };
  pop.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-tour]')?.dataset.tour;
    if (a === 'skip') finish();
    if (a === 'next') { i += 1; if (i >= STEPS.length) finish(); else draw(); }
  });
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') finish(); });
  draw();
}
