import { $, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { SHORTCUTS, matchShortcut, isTyping, shortcutsTable } from '../ui/shortcuts.ts';
import { ctx } from './ctx.ts';
import { setMode, scene } from './scene.ts';
import { runAction } from './shell.ts';

// ---------- keyboard shortcuts ----------
export function shortcutsModal() {
  document.querySelector<HTMLElement>('#modal-root .modal-x, #modal-root [data-close]')?.click();
  modal({
    title: 'Keyboard shortcuts',
    body: `<p class="sub">Shortcuts with <kbd>Alt</kbd> or <kbd>Ctrl</kbd> work even while you type. Tab and Shift + Tab move between buttons; Enter or Space presses them.</p>${shortcutsTable(escape, ctx.prefs.singleKeys)}`,
    foot: '<button class="primary">Fechar</button>',
  });
}

/** Screen areas for F6: top, menu, scene/panel and the open side panel. */
export function cycleRegion(back: boolean) {
  const regions = ['.topbar', '.rail', '.scene-tools', '#scene', '#sidebar', '#meeting', '#board', '.base']
    .map((s) => document.querySelector<HTMLElement>(s))
    .filter((el) => el && !el.classList.contains('hidden') && el.offsetParent !== null);
  if (!regions.length) return;
  const cur = regions.findIndex((r) => r.contains(document.activeElement));
  const next = regions[(cur + (back ? -1 : 1) + regions.length) % regions.length];
  const target = next.querySelector<HTMLElement>('button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? next;
  if (target === next && !next.hasAttribute('tabindex')) next.tabIndex = -1;
  target.focus();
}

/** Shortcut 'view-3d' / 'view-2d' / 'view-panel' to the scene mode ('3d', '2d', 'painel'). */
const viewOf = (id: string) => ({ 'view-panel': 'painel' })[id] ?? id.slice(5);

export function runShortcut(id: string) {
  if (id === 'show-shortcuts') return shortcutsModal();
  if (id === 'next-region' || id === 'prev-region') return cycleRegion(id === 'prev-region');
  if (id.startsWith('view-')) {
    const b = document.querySelector<HTMLButtonElement>(`[data-view="${viewOf(id)}"]`);
    if (!b || b.disabled) return;
    return setMode(b.dataset.view);
  }
  runAction(id);
}

addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.repeat) return;
  const s = matchShortcut(e, isTyping(document.activeElement), ctx.prefs.singleKeys);
  if (!s || s.id === 'search') return; // Ctrl+K has its own (src/screens/palette.ts)
  const modalOpen = !!document.querySelector('#modal-root')?.children.length;
  if (modalOpen && s.id !== 'show-shortcuts') return;
  e.preventDefault();
  runShortcut(s.action ?? s.id);
});

/** Tells screen readers which shortcut each button has. */
for (const s of SHORTCUTS) {
  if (s.info || !s.aria) continue;
  const sel = s.id.startsWith('view-') ? `[data-view="${viewOf(s.id)}"]` : `[data-action="${s.action ?? s.id}"]`;
  document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
    const prev = el.getAttribute('aria-keyshortcuts');
    el.setAttribute('aria-keyshortcuts', prev ? `${prev} ${s.aria}` : s.aria);
    if (el.title && !el.title.includes('(')) el.title = `${el.title} (${s.keys})`;
    else if (!el.title) el.title = `${s.label} (${s.keys})`;
  });
}
