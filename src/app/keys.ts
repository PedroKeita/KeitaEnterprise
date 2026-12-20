import { $, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { SHORTCUTS, matchShortcut, isTyping, shortcutsTable } from '../ui/shortcuts.ts';
import { ctx } from './ctx.ts';
import { setMode, scene } from './scene.ts';
import { runAction } from './shell.ts';

// ---------- atalhos de teclado ----------
export function shortcutsModal() {
  document.querySelector<HTMLElement>('#modal-root .modal-x, #modal-root [data-close]')?.click();
  modal({
    title: 'Atalhos do teclado',
    body: `<p class="sub">Os atalhos com <kbd>Alt</kbd> ou <kbd>Ctrl</kbd> funcionam até enquanto você digita. Tab e Shift + Tab andam entre os botões; Enter ou Espaço apertam.</p>${shortcutsTable(escape, ctx.prefs.singleKeys)}`,
    foot: '<button class="primary">Fechar</button>',
  });
}

/** Áreas da tela para o F6: topo, menu, cena/painel e o painel lateral aberto. */
export function cycleRegion(back: boolean) {
  const regions = ['.topbar', '.rail', '.cena-ferramentas', '#scene', '#sidebar', '#meeting', '#board', '.base']
    .map((s) => document.querySelector<HTMLElement>(s))
    .filter((el) => el && !el.classList.contains('hidden') && el.offsetParent !== null);
  if (!regions.length) return;
  const cur = regions.findIndex((r) => r.contains(document.activeElement));
  const next = regions[(cur + (back ? -1 : 1) + regions.length) % regions.length];
  const target = next.querySelector<HTMLElement>('button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? next;
  if (target === next && !next.hasAttribute('tabindex')) next.tabIndex = -1;
  target.focus();
}

export function runShortcut(id: string) {
  if (id === 'ajuda-atalhos') return shortcutsModal();
  if (id === 'regiao' || id === 'regiao-volta') return cycleRegion(id === 'regiao-volta');
  if (id.startsWith('modo-')) {
    const b = document.querySelector<HTMLButtonElement>(`[data-modo="${id.slice(5)}"]`);
    if (!b || b.disabled) return;
    return setMode(b.dataset.modo);
  }
  runAction(id);
}

addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.repeat) return;
  const s = matchShortcut(e, isTyping(document.activeElement), ctx.prefs.singleKeys);
  if (!s || s.id === 'equipe') return; // Ctrl+K já tem o seu
  const modalOpen = !!document.querySelector('#modal-root')?.children.length;
  if (modalOpen && s.id !== 'ajuda-atalhos') return;
  e.preventDefault();
  runShortcut(s.id);
});

/** Diz aos leitores de tela qual atalho cada botão tem. */
for (const s of SHORTCUTS) {
  if (s.info || !s.aria) continue;
  const sel = s.id.startsWith('modo-') ? `[data-modo="${s.id.slice(5)}"]` : `[data-action="${s.id}"]`;
  document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
    const prev = el.getAttribute('aria-keyshortcuts');
    el.setAttribute('aria-keyshortcuts', prev ? `${prev} ${s.aria}` : s.aria);
    if (el.title && !el.title.includes('(')) el.title = `${el.title} (${s.keys})`;
    else if (!el.title) el.title = `${s.label} (${s.keys})`;
  });
}
