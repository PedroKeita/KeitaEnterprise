// Keyboard shortcuts: a single table, used by the keyboard handler, the help screen and the buttons' aria-keyshortcuts.

export interface Shortcut {
  id: string;
  keys: string; // as shown on screen
  aria: string; // aria-keyshortcuts format
  label: string;
  /** Combination: key (lowercase) and modifiers. */
  key: string;
  ctrl?: boolean;
  alt?: boolean;
  shift?: boolean;
  /** Single key (no Ctrl/Alt): can be turned off in settings (WCAG 2.1.4). */
  single?: boolean;
  /** Listed in help only (handled elsewhere in the app). */
  info?: boolean;
  /** Physical key (KeyboardEvent.code), for digits: works on any keyboard layout and with Shift. */
  code?: string;
  /** Menu action it runs, when different from the id. */
  action?: string;
}

// Alt+1 … Alt+9: the nine places of the menu, in order (V2 handoff 15.5)
const MENU: [string, string][] = [['home', 'Home'], ['decisions', 'Decisions'], ['office', 'Office'], ['tasks', 'Tasks'], ['deliverables', 'Deliverables'], ['team', 'Team'], ['routines', 'Routines'], ['quotas', 'AIs'], ['connectors', 'Connectors']];

export const SHORTCUTS: Shortcut[] = [
  // the design's shortcuts (15.1 and W38)
  { id: 'search', keys: 'Ctrl + K', aria: 'Control+K', label: 'Search or run: employees, tasks, deliverables and actions', key: 'k', ctrl: true },
  { id: 'new-task-ctrl', keys: 'Ctrl + N', aria: 'Control+N', label: 'New task', key: 'n', ctrl: true },
  { id: 'meeting-ctrl', action: 'meeting', keys: 'Ctrl + M', aria: 'Control+M', label: 'General meeting', key: 'm', ctrl: true },
  { id: 'dictate', keys: 'Ctrl + Space (hold)', aria: 'Control+Space', label: 'Dictate in the chat or the meeting, while you hold the keys', key: ' ', info: true },
  ...MENU.map(([action, label], i): Shortcut => ({ id: `menu-${i + 1}`, action, keys: `Alt + ${i + 1}`, aria: `Alt+${i + 1}`, label: `Menu: ${label}`, key: String(i + 1), code: `Digit${i + 1}`, alt: true })),
  { id: 'settings-ctrl', action: 'settings', keys: 'Ctrl + ,', aria: 'Control+,', label: 'Settings', key: ',', ctrl: true },
  { id: 'help-f1', action: 'help', keys: 'F1', aria: 'F1', label: 'Help', key: 'f1' },
  { id: 'close', keys: 'Esc', aria: 'Escape', label: 'Go back one layer: popover, window, panel, then page. Text you typed is never thrown away', key: 'escape', info: true },
  { id: 'single-new-task', action: 'new-task', keys: 'N', aria: 'N', label: 'New task', key: 'n', single: true },
  { id: 'single-decisions', action: 'decisions', keys: 'D', aria: 'D', label: 'Decisions', key: 'd', single: true },
  { id: 'single-office', action: 'office', keys: 'O', aria: 'O', label: 'Office', key: 'o', single: true },
  { id: 'show-shortcuts', keys: '?', aria: 'Shift+?', label: 'Show this list of shortcuts', key: '?', single: true },
  // extras kept from V1
  { id: 'new-task', keys: 'Alt + N', aria: 'Alt+N', label: 'New task', key: 'n', alt: true },
  { id: 'home', keys: 'Alt + I', aria: 'Alt+I', label: 'Home', key: 'i', alt: true },
  { id: 'decisions', keys: 'Alt + D', aria: 'Alt+D', label: 'Decisions', key: 'd', alt: true },
  { id: 'tasks', keys: 'Alt + T', aria: 'Alt+T', label: 'Tasks', key: 't', alt: true },
  { id: 'deliverables', keys: 'Alt + E', aria: 'Alt+E', label: 'Deliverables', key: 'e', alt: true },
  { id: 'meeting', keys: 'Alt + R', aria: 'Alt+R', label: 'General meeting', key: 'r', alt: true },
  { id: 'connections', keys: 'Alt + C', aria: 'Alt+C', label: 'AI connections', key: 'c', alt: true },
  { id: 'quotas', keys: 'Alt + Q', aria: 'Alt+Q', label: 'AI quotas', key: 'q', alt: true },
  { id: 'settings', keys: 'Alt + S', aria: 'Alt+S', label: 'Settings', key: 's', alt: true },
  { id: 'help', keys: 'Alt + H', aria: 'Alt+H', label: 'Help', key: 'h', alt: true },
  { id: 'view-3d', keys: 'Alt + Shift + 1', aria: 'Alt+Shift+1', label: 'Office in 3D', key: '1', code: 'Digit1', alt: true, shift: true },
  { id: 'view-panel', keys: 'Alt + Shift + 3', aria: 'Alt+Shift+3', label: 'Office as a board (cards)', key: '3', code: 'Digit3', alt: true, shift: true },
  { id: 'next-region', keys: 'F6', aria: 'F6', label: 'Jump between screen areas (top, menu, scene, open panel)', key: 'f6' },
  { id: 'prev-region', keys: 'Shift + F6', aria: 'Shift+F6', label: 'Jump to the previous area', key: 'f6', shift: true },
  { id: 'send', keys: 'Enter', aria: 'Enter', label: 'Send message (Shift + Enter adds a line break)', key: 'enter', info: true },
  { id: 'fp', keys: 'W A S D, Shift, E / Q, P', aria: '', label: 'Walking the building: walk, run, go up / down a floor, back to the courtyard', key: '', info: true },
];

export interface KeyLike { key: string; code?: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }

/** Is the user typing? (text field, select or editable content) — then single keys don't count. */
export const isTyping = (el: Element | null) =>
  !!el && (el.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=color]), textarea, select') || (el as HTMLElement).isContentEditable);

/** Which shortcut the key presses (or null). AltGr on Windows arrives as Ctrl+Alt and never counts. */
export function matchShortcut(e: KeyLike, typing: boolean, singleKeys: boolean): Shortcut | null {
  const ctrl = !!(e.ctrlKey || e.metaKey), alt = !!e.altKey;
  if (ctrl && alt) return null;
  const key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  for (const s of SHORTCUTS) {
    if (s.info) continue;
    // digits match by physical key (Shift+1 is "!" on one keyboard and something else on another)
    if (s.code ? (e.code ? e.code !== s.code : s.key !== key) : s.key !== key) continue;
    if (s.code && !!s.shift !== !!e.shiftKey) continue;
    if (!!s.ctrl !== ctrl || !!s.alt !== alt) continue;
    if (s.single) {
      if (!singleKeys || typing) continue;
    } else if (s.key === 'f6' && !!s.shift !== !!e.shiftKey) continue;
    return s;
  }
  return null;
}

/** Table for the help screen. */
export function shortcutsTable(escape: (s: string) => string, singleKeys: boolean) {
  const rows = SHORTCUTS.map((s) => `<tr${s.single && !singleKeys ? ' class="off"' : ''}><td><kbd>${escape(s.keys)}</kbd>${s.single && !singleKeys ? ' <span class="sub">(off)</span>' : ''}</td><td>${escape(s.label)}</td></tr>`).join('');
  return `<table class="atalhos"><caption class="sr-only">Keyboard shortcuts</caption><thead><tr><th scope="col">Key</th><th scope="col">What it does</th></tr></thead><tbody>${rows}</tbody></table>`;
}
