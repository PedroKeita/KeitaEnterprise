// Small pieces shared by the pages (V2 page 12): state pills, initials, AI chips, relative times.
import { escape, STATUS } from './util.ts';

export const initials = (name = '') => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
export const avatar = (name = '', cls = '') => `<span class="avatar ${cls}" aria-hidden="true">${escape(initials(name))}</span>`;

/** The state as the person sees it: a done task waiting for review is "Ready for review". */
export function stateOf(t: any): { key: string; label: string } {
  if (t.status === 'concluida' && t.revisao === 'pendente') return { key: 'pronto', label: 'Ready for review' };
  if (t.status === 'aguardando') return { key: 'em_andamento', label: 'In progress' };
  if (t.status === 'precisa_dono') return { key: 'precisa_dono', label: 'Needs you' };
  if (t.status === 'interrompida') return { key: 'interrompida', label: t.cancelada ? 'Canceled' : 'Stopped' };
  return { key: t.status, label: STATUS[t.status] ?? t.status };
}
/** Lucide 0.468 outlines (ISC), the icon set of the design system (page 12.6). */
const PATHS: Record<string, string> = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  circle: '<circle cx="12" cy="12" r="9"/>',
  half: '<circle cx="12" cy="12" r="9"/><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  flag: '<path d="M5 4h14L5 18z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M9 5v14M15 5v14"/>',
  square: '<rect x="6" y="6" width="12" height="12" rx="1" fill="currentColor" stroke="none"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/>',
  retry: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  chevron: '<path d="m9 18 6-6-6-6"/>',
  file: '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h6"/>',
  code: '<path d="m16 18 6-6-6-6M8 6l-6 6 6 6"/>',
  board: '<path d="M3 4h18M4 4v11h16V4M12 15v5M8 20h8"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  back: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5a3 3 0 0 1 0 6M21 20a6 6 0 0 0-4-5.6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
  database: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>',
  shield: '<path d="M12 3 4 6v6c0 5 3.4 8.5 8 9 4.6-.5 8-4 8-9V6z"/><path d="m9 12 2 2 4-4"/>',
  laptop: '<rect x="4" y="5" width="16" height="11" rx="1"/><path d="M2 20h20"/>',
  org: '<rect x="9" y="3" width="6" height="5" rx="1"/><rect x="3" y="16" width="6" height="5" rx="1"/><rect x="15" y="16" width="6" height="5" rx="1"/><path d="M12 8v4M6 16v-4h12v4"/>',
  userplus: '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0M19 8v6M16 11h6"/>',
  terminal: '<path d="m5 7 5 5-5 5M12 17h7"/>',
  folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
};
export const ic = (name: string, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name] ?? ''}</svg>`;
const ICON = { em_andamento: 'half', precisa_dono: 'flag', pronto: 'eye', pendente: 'circle', pausada: 'pause', erro: 'x', concluida: 'check', interrompida: 'square' };
export const statePill = (t: any) => { const s = stateOf(t); return `<span class="state-pill st-${s.key}">${ic(ICON[s.key] ?? 'circle')}${escape(s.label)}</span>`; };

/** The AI a label names ("Claude Pro · sonnet" → Claude), as a small chip with its initial. */
export function aiChip(label = '', withModel = false) {
  const clean = String(label || 'Automatic').replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, '').replace(/\s*\(.*\)$/, '');
  const [provider, model] = clean.split(' · ');
  const name = provider.replace(/ (Pro|Max|Team)$/, '') + (withModel && model ? ` ${model}` : '');
  const short = /local|ollama/i.test(name) ? 'Local AI' : name;
  const MARKS = { claude: 'C', gemini: 'G', copilot: 'CO', openrouter: 'OR', antigravity: 'A', openai: 'O', simulation: 'SI' };
  const mark = /local|ollama/i.test(name) ? '▭' : /^auto/i.test(name) ? '✱' : MARKS[provider.split(' ')[0].toLowerCase()] ?? short.slice(0, 1).toUpperCase();
  return `<span class="ai-chip"><span class="ai-mark" aria-hidden="true">${escape(mark)}</span>${escape(short)}</span>`;
}

const DAY = 86400000;
const startOfDay = (ms: number) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false });
export const shortDate = (ms: number) => new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
/** "Now", "12 min ago", "Today", "Yesterday", "Dec 18". */
export function when(ms: number, now = Date.now()) {
  if (!ms) return '—';
  const diff = now - ms;
  if (diff < 60000) return 'Now';
  if (diff < 3600000) return `${Math.round(diff / 60000)} min ago`;
  if (ms >= startOfDay(now)) return diff < 3 * 3600000 ? `${Math.round(diff / 3600000)}h ago` : 'Today';
  if (ms >= startOfDay(now) - DAY) return 'Yesterday';
  return shortDate(ms);
}
