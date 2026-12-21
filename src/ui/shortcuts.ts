// Atalhos de teclado: uma tabela só, usada pelo teclado, pela tela de ajuda e pelos aria-keyshortcuts dos botões.

export interface Shortcut {
  id: string;
  keys: string; // como aparece na tela
  aria: string; // formato do aria-keyshortcuts
  label: string;
  /** Combinação: tecla (minúscula) e modificadores. */
  key: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  /** Tecla única (sem Ctrl/Alt): pode ser desligada nas configurações (WCAG 2.1.4). */
  single?: boolean;
  /** Só lista na ajuda (tratado em outro lugar do app). */
  info?: boolean;
}

export const SHORTCUTS: Shortcut[] = [
  { id: 'show-shortcuts', keys: '?', aria: 'Shift+?', label: 'Mostrar esta lista de atalhos', key: '?', single: true },
  { id: 'team', keys: 'Ctrl + K', aria: 'Control+K', label: 'Achar funcionário, sala ou IA', key: 'k', ctrl: true },
  { id: 'new-task', keys: 'Alt + N', aria: 'Alt+N', label: 'Nova tarefa', key: 'n', alt: true },
  { id: 'decisions', keys: 'Alt + D', aria: 'Alt+D', label: 'Decisões', key: 'd', alt: true },
  { id: 'tasks', keys: 'Alt + T', aria: 'Alt+T', label: 'Abrir ou fechar o quadro de tarefas', key: 't', alt: true },
  { id: 'deliverables', keys: 'Alt + E', aria: 'Alt+E', label: 'Entregas', key: 'e', alt: true },
  { id: 'meeting', keys: 'Alt + R', aria: 'Alt+R', label: 'Reunião geral', key: 'r', alt: true },
  { id: 'connections', keys: 'Alt + C', aria: 'Alt+C', label: 'Conexões (ligar as IAs)', key: 'c', alt: true },
  { id: 'quotas', keys: 'Alt + Q', aria: 'Alt+Q', label: 'Cotas das IAs', key: 'q', alt: true },
  { id: 'settings', keys: 'Alt + S', aria: 'Alt+S', label: 'Configurações', key: 's', alt: true },
  { id: 'help', keys: 'Alt + H', aria: 'Alt+H', label: 'Ajuda', key: 'h', alt: true },
  { id: 'view-3d', keys: 'Alt + 1', aria: 'Alt+1', label: 'Ver em 3D', key: '1', alt: true },
  { id: 'view-2d', keys: 'Alt + 2', aria: 'Alt+2', label: 'Ver em 2D (pixel)', key: '2', alt: true },
  { id: 'view-panel', keys: 'Alt + 3', aria: 'Alt+3', label: 'Ver o Painel (cartões)', key: '3', alt: true },
  { id: 'next-region', keys: 'F6', aria: 'F6', label: 'Pular entre as áreas da tela (topo, menu, cena, painel aberto)', key: 'f6' },
  { id: 'prev-region', keys: 'Shift + F6', aria: 'Shift+F6', label: 'Pular para a área anterior', key: 'f6', shift: true },
  { id: 'mic', keys: 'Ctrl + M', aria: 'Control+M', label: 'Ligar ou desligar o microfone na conversa', key: 'm', ctrl: true, info: true },
  { id: 'send', keys: 'Enter', aria: 'Enter', label: 'Enviar mensagem (Shift + Enter quebra a linha)', key: 'enter', info: true },
  { id: 'close', keys: 'Esc', aria: 'Escape', label: 'Fechar janela ou painel aberto', key: 'escape', info: true },
  { id: 'play', keys: 'W A S D / setas, Shift, E, Q, Esc', aria: '', label: 'No 2D, com "Jogar" ligado: andar, correr, falar com quem está perto (E), subir / descer no elevador (E / Q), sair (Esc)', key: '', info: true },
  { id: 'fp', keys: 'W A S D, Shift, E / Q, P', aria: '', label: 'Na 1ª pessoa: andar, correr, subir / descer de andar, voltar ao pátio', key: '', info: true },
];

export interface KeyLike { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }

/** Está digitando? (campo de texto, seleção ou conteúdo editável) — aí as teclas únicas não valem. */
export const isTyping = (el: Element | null) =>
  !!el && (el.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=color]), textarea, select') || (el as HTMLElement).isContentEditable);

/** Qual atalho a tecla aperta (ou null). AltGr no Windows chega como Ctrl+Alt e nunca conta. */
export function matchShortcut(e: KeyLike, typing: boolean, singleKeys: boolean): Shortcut | null {
  const ctrl = !!(e.ctrlKey || e.metaKey), alt = !!e.altKey;
  if (ctrl && alt) return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  for (const s of SHORTCUTS) {
    if (s.info || s.key !== key) continue;
    if (!!s.ctrl !== ctrl || !!s.alt !== alt) continue;
    if (s.single) {
      if (!singleKeys || typing) continue;
    } else if (s.key === 'f6' && !!s.shift !== !!e.shiftKey) continue;
    return s;
  }
  return null;
}

/** Tabela para a tela de ajuda. */
export function shortcutsTable(escape: (s: string) => string, singleKeys: boolean) {
  const rows = SHORTCUTS.map((s) => `<tr${s.single && !singleKeys ? ' class="off"' : ''}><td><kbd>${escape(s.keys)}</kbd>${s.single && !singleKeys ? ' <span class="sub">(desligado)</span>' : ''}</td><td>${escape(s.label)}</td></tr>`).join('');
  return `<table class="atalhos"><caption class="sr-only">Atalhos de teclado</caption><thead><tr><th scope="col">Tecla</th><th scope="col">O que faz</th></tr></thead><tbody>${rows}</tbody></table>`;
}
