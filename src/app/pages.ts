// Pages (V2 page 07): lists and records use the whole content area; the top bar, the menu and the bottom bar stay.
// One page at a time. Each page module registers how it draws itself; the state updates redraw the open page.
import { $ } from '../ui/util.ts';

export interface Page { render(el: HTMLElement, params: Record<string, string>): void | Promise<void>; refresh?: (el: HTMLElement) => void }
const pages: Record<string, Page> = {};
let open: { name: string; params: Record<string, string> } | null = null;

export const pageEl = () => $('#page');
export const openPageName = () => open?.name ?? null;
export function registerPage(name: string, page: Page) { pages[name] = page; }

export async function showPage(name: string, params: Record<string, string> = {}) {
  const el = pageEl();
  const same = open?.name === name;
  open = { name, params };
  el.dataset.page = name;
  el.classList.toggle('settings-page', name === 'settings');
  el.classList.remove('hidden');
  document.body.classList.add('page-open');
  if (!same) el.scrollTop = 0;
  await pages[name]?.render(el, params);
  if (!same) (el.querySelector('h1') as HTMLElement | null)?.focus({ preventScroll: true });
}

export function hidePage() {
  if (!open) return;
  open = null;
  const el = pageEl();
  el.classList.add('hidden');
  el.innerHTML = '';
  delete el.dataset.page;
  document.body.classList.remove('page-open');
}

/** On every state change: the open page redraws what depends on the state (filters and typed text stay). */
export function refreshPage() {
  if (!open) return;
  const p = pages[open.name];
  if (p?.refresh) p.refresh(pageEl()); else if (p) p.render(pageEl(), open.params);
}

/** A page that works like a form window (the review, W06/W29): a head with the close button, the body, and a foot
 *  whose buttons submit with their value. Close goes back to where you were. */
export function pageForm(o: { title: string; body: string; foot: string; onOpen?: (form: HTMLFormElement) => void; onSubmit: (f: FormData, action?: string) => unknown; onDone?: (action?: string) => void }) {
  const el = pageEl();
  el.innerHTML = `<form class="page-form"><div class="page-head"><div><h1 tabindex="-1">${o.title}</h1></div><button type="button" class="ghost" data-page-close aria-label="Close">✕</button></div>
    <div class="page-form-body">${o.body}</div><div class="page-foot">${o.foot}</div></form>`;
  const form = el.querySelector('form') as HTMLFormElement;
  form.querySelector('[data-page-close]')!.addEventListener('click', () => history.length > 1 ? history.back() : (location.hash = '#/deliverables'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const who = (e as SubmitEvent).submitter as HTMLButtonElement | null;
    const buttons = [...form.querySelectorAll<HTMLButtonElement>('.page-foot button')];
    buttons.forEach((b) => (b.disabled = true));
    try { await o.onSubmit(new FormData(form), who?.value); o.onDone?.(who?.value); }
    catch (err) { if (err.message !== 'Canceled') { const { toast } = await import('../ui/util.ts'); toast(err.message, 'erro'); } }
    finally { buttons.forEach((b) => (b.disabled = b.hasAttribute('data-off'))); }
  });
  o.onOpen?.(form);
  (el.querySelector('h1') as HTMLElement | null)?.focus({ preventScroll: true });
}
