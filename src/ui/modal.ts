// Janela modal genérica (formulário com foco preso, Esc fecha).
import { $, toast } from './util.ts';

export interface ModalOptions {
  title: string;
  body: string;
  foot?: string;
  wide?: boolean;
  onSubmit?: (payload: FormData, action?: string) => unknown;
  onOpen?: (form: HTMLFormElement, close: () => void) => void;
}

export function modal({ title, body, foot = '', wide = false, onSubmit, onOpen }: ModalOptions) {
  const root = $('#modal-root');
  const before = document.activeElement;
  root.innerHTML = `<div class="modal-back"><form class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-titulo">
    <div class="modal-head"><h2 id="modal-titulo">${title}</h2><button type="button" class="ghost" data-close aria-label="Fechar">✕</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
  </form></div>`;
  const back = $('.modal-back', root), form = $('form', root);
  const close = () => { root.innerHTML = ''; if (before?.isConnected) (before as HTMLElement).focus?.(); };
  // Tab fica dentro do modal
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focusables = [...form.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && el.offsetParent);
    if (!focusables.length) return;
    const [firstItem, lastOne] = [focusables[0], focusables.at(-1)];
    if (e.shiftKey && document.activeElement === firstItem) { e.preventDefault(); lastOne.focus(); } else if (!e.shiftKey && document.activeElement === lastOne) { e.preventDefault(); firstItem.focus(); }
  });
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  $('[data-close]', root).addEventListener('click', close);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    // trava os botões enquanto envia (evita tarefa ou contratação em dobro)
    const buttons = [...form.querySelectorAll('button[type=submit], .modal-foot button:not([type=button])')];
    const who = e.submitter, textValue = who?.textContent;
    buttons.forEach((b) => (b.disabled = true));
    if (who) who.textContent = 'Enviando…';
    try { await onSubmit?.(new FormData(form), who?.value); close(); } catch (err) {
      if (err.message !== 'Exclusão cancelada') toast(err.message, 'erro');
      buttons.forEach((b) => (b.disabled = false));
      if (who) who.textContent = textValue;
    }
  });
  onOpen?.(form, close);
  $('input, textarea', form)?.focus();
  return close;
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#modal-root').innerHTML = ''; });
