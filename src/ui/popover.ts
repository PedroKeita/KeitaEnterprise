// Popover (V2 handoff 15.1): a small box next to the control that opened it. Closes on a click outside, on Esc
// (src/ui/modal.ts sends "popover-close") and when another one opens: only one at a time.
let openPop: { el: HTMLElement; anchor: HTMLElement } | null = null;

export function closePopover(focusAnchor = false) {
  if (!openPop) return;
  const { el, anchor } = openPop;
  openPop = null;
  el.remove();
  anchor.setAttribute('aria-expanded', 'false');
  if (focusAnchor) anchor.focus();
}

/** Opens (or, if it is already open for this control, closes) a popover under `anchor`. */
export function popover(anchor: HTMLElement, html: string, opts: { label: string; align?: 'left' | 'right'; up?: boolean; onClick?: (t: HTMLElement) => void }) {
  if (openPop?.anchor === anchor) return closePopover();
  closePopover();
  const el = document.createElement('div');
  el.className = `popover${opts.up ? ' up' : ''}`;
  el.setAttribute('data-popover', '');
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', opts.label);
  el.innerHTML = html;
  document.body.append(el);
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth;
  const left = opts.align === 'left' ? r.left : r.right - w;
  el.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
  if (opts.up) el.style.bottom = `${innerHeight - r.top + 8}px`; else el.style.top = `${r.bottom + 8}px`;
  anchor.setAttribute('aria-expanded', 'true');
  openPop = { el, anchor };
  el.addEventListener('popover-close', () => closePopover(true));
  el.addEventListener('click', (e) => opts.onClick?.(e.target as HTMLElement));
  (el.querySelector('button, [href]') as HTMLElement | null)?.focus();
}

document.addEventListener('mousedown', (e) => {
  if (!openPop) return;
  const t = e.target as Node;
  if (!openPop.el.contains(t) && !openPop.anchor.contains(t)) closePopover();
}, true);
