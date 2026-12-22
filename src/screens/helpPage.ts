// Help (Figma W38): short answers that open the screen with the answer, the shortcuts, the tour and the diagnostics.
import { toast, escape } from '../ui/util.ts';
import { registerPage } from '../app/pages.ts';
import { go } from '../app/router.ts';
import { ic } from '../ui/kit.ts';
import { settingsAt } from './settingsPage.ts';

const QUESTIONS: [string, string, string][] = [
  ['Where do I see what needs me?', 'Decisions. The number in the menu is the same as in the tray.', '/decisions'],
  ['Why did a task stop?', 'Open the task. The reason and the ways to continue are at the top.', '/tasks'],
  ['How do I spend less?', 'Choose Whenever in New task. It uses local AI before the due date.', '/tasks/new'],
  ['Can agents change my code?', 'Only if you turn it on in Settings, Safety. Each task uses its own branch.', '/settings#safety'],
  ['Where are my files?', 'Approved deliverables go to the folder set in Settings, Files.', '/settings#files'],
];
const SHORTCUTS: [string, string][] = [
  ['Search or run', 'Ctrl K'], ['New task', 'Ctrl N'], ['General meeting', 'Ctrl M'], ['Dictate, hold', 'Ctrl Space'],
  ['Home to Connectors', 'Alt 1 to Alt 9'], ['Settings', 'Ctrl ,'], ['Go back one layer', 'Esc'], ['New task, decisions, office', 'N   D   O'],
];

export async function copyDiagnostics() {
  try {
    const r = await fetch('/api/diagnostico', { headers: { 'X-Keita': '1' } });
    await navigator.clipboard.writeText(await r.text());
    toast('Diagnostics copied. Paste them into your help message.');
  } catch (err) { toast(`Could not copy: ${err.message}`, 'erro'); }
}

let wired: HTMLElement | null = null;
registerPage('help', {
  render(el) {
    el.innerHTML = `
      <div class="page-head"><div><h1 tabindex="-1">Help</h1><p class="sub">Short answers, shortcuts and what to send when something breaks.</p></div>
        <div class="page-actions"><button type="button" data-tour>Replay the tour</button><button type="button" data-diag>Copy diagnostics</button></div></div>
      <div class="kcols-2">
        <section><h2 class="section-label">Common questions</h2>
          <div class="ktable" style="--cols: minmax(0,1fr) 24px">${QUESTIONS.map(([q, a, to]) => `<button type="button" class="ktable-row" data-go="${escape(to)}" style="min-height:62px"><span class="cell-main"><b>${escape(q)}</b><span class="sub">${escape(a)}</span></span>${ic('chevron')}</button>`).join('')}</div></section>
        <section><h2 class="section-label">Shortcuts</h2>
          <div class="ktable" style="--cols: minmax(0,1fr) auto">${SHORTCUTS.map(([what, keys]) => `<div class="ktable-row" style="cursor:default;min-height:44px"><span>${escape(what)}</span><kbd class="kbd-box">${escape(keys)}</kbd></div>`).join('')}</div>
          <p class="sub">Single-key shortcuts can be turned off in Settings, Accessibility.</p></section>
      </div>`;
    if (wired === el) return;
    wired = el;
    el.addEventListener('click', (e) => {
      if (el.dataset.page !== 'help') return;
      const t = e.target as HTMLElement;
      const to = t.closest<HTMLElement>('[data-go]')?.dataset.go;
      if (to?.startsWith('/settings#')) return settingsAt(to.split('#')[1]);
      if (to) return go(to);
      if (t.closest('[data-diag]')) return void copyDiagnostics();
      if (t.closest('[data-tour]')) { go('/office'); setTimeout(() => document.dispatchEvent(new CustomEvent('keita:tour')), 300); }
    });
  },
});
