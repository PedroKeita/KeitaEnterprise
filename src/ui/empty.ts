// Empty and error states (V2 / L3), in the pattern of Figma W03: a mark, one line saying what is happening,
// one saying what comes next, and at most one action.
import { escape } from './util.ts';

export function emptyState({ icon = '✓', title, text = '', action = '', act = '', tone = 'empty' }: { icon?: string; title: string; text?: string; action?: string; act?: string; tone?: 'empty' | 'error' }) {
  return `<div class="empty-state ${tone}" role="${tone === 'error' ? 'alert' : 'status'}">
    <span class="empty-state-icon" aria-hidden="true">${escape(icon)}</span>
    <h3>${escape(title)}</h3>${text ? `<p class="sub">${escape(text)}</p>` : ''}
    ${action ? `<button type="button" class="primary" data-empty-act="${escape(act)}">${escape(action)}</button>` : ''}</div>`;
}
