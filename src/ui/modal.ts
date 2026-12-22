// Generic modal window (form with trapped focus, Esc closes).
import { $, toast } from './util.ts';
import { ic } from './kit.ts';
import { confirmDialog, isConfirmOpen, cancelConfirm } from './confirm.ts';

export interface ModalOptions {
  title: string;
  body: string;
  foot?: string;
  wide?: boolean;
  onSubmit?: (payload: FormData, action?: string) => unknown;
  onOpen?: (form: HTMLFormElement, close: () => void) => void;
  /** The window keeps its own draft (New task): closing never needs to ask. */
  keepsDraft?: boolean;
}

/** Closes the open window like Esc: asks first when it holds typed text (V2 handoff 15.1). */
let guardedClose: (() => void) | null = null;

export function modal({ title, body, foot = '', wide = false, onSubmit, onOpen, keepsDraft = false }: ModalOptions) {
  const root = $('#modal-root');
  const before = document.activeElement;
  root.innerHTML = `<div class="modal-back"><form class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-titulo">
    <div class="modal-head"><h2 id="modal-titulo">${title}</h2><button type="button" class="ghost" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
  </form></div>`;
  const back = $('.modal-back', root), form = $('form', root);
  const close = () => {
    if (guardedClose === tryClose) guardedClose = null;
    root.innerHTML = '';
    if (before?.isConnected) (before as HTMLElement).focus?.();
  };
  // typed text is never thrown away without asking
  let dirty = false;
  const tryClose = async () => {
    if (!dirty || keepsDraft) return close();
    if (await confirmDialog({ title: 'Discard what you typed?', text: 'The changes in this window are not saved yet.', confirm: 'Discard', cancel: 'Keep editing' })) close();
  };
  guardedClose = tryClose;
  // Tab stays inside the modal
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusables = [...form.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && el.offsetParent);
    if (!focusables.length) return;
    const [firstItem, lastOne] = [focusables[0], focusables.at(-1)];
    if (e.shiftKey && document.activeElement === firstItem) { e.preventDefault(); lastOne.focus(); } else if (!e.shiftKey && document.activeElement === lastOne) { e.preventDefault(); firstItem.focus(); }
  });
  form.addEventListener('input', (e) => { if ((e.target as HTMLElement).matches?.('input:not([type=checkbox]):not([type=radio]), textarea')) dirty = true; });
  back.addEventListener('mousedown', (e) => { if (e.target === back) tryClose(); });
  $('[data-close]', root).addEventListener('click', tryClose);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    // lock the buttons while submitting (avoids duplicate tasks or hires)
    const buttons = [...form.querySelectorAll('button[type=submit], .modal-foot button:not([type=button])')];
    const who = e.submitter, textValue = who?.textContent;
    buttons.forEach((b) => (b.disabled = true));
    if (who) who.textContent = 'Saving…';
    try { await onSubmit?.(new FormData(form), who?.value); close(); } catch (err) {
      if (err.message !== 'Canceled') toast(err.message, 'erro');
      buttons.forEach((b) => (b.disabled = false));
      if (who) who.textContent = textValue;
    }
  });
  onOpen?.(form, close);
  $('input, textarea', form)?.focus();
  return close;
}
/** Esc goes back one layer (V2 handoff 15.1): the confirmation, then a popover, then the window. Panels and pages
 *  handle their own Esc after this, only when no layer above them took it. */
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const take = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (isConfirmOpen()) { take(); return cancelConfirm(); }
  const pop = document.querySelector<HTMLElement>('[data-popover]:not([hidden])');
  if (pop) { take(); pop.dispatchEvent(new CustomEvent('popover-close')); return; }
  if ($('#modal-root').children.length) { take(); (guardedClose ?? (() => { $('#modal-root').innerHTML = ''; }))(); }
}, true);
