// W40 Confirm (V2 handoff 15.7): one modal before anything that deletes, disconnects or undoes. The title and the
// buttons name the action; the safe button ("Keep …") has the focus. Esc, the ✕ and a click outside keep things as
// they are. It sits above any open window, so a form can ask before deleting without losing what was typed.
import { escape } from './util.ts';
import { ic } from './kit.ts';

export interface ConfirmOptions {
  title: string;
  text?: string;
  /** The action, e.g. "Delete task". */
  confirm: string;
  /** The safe way out, e.g. "Keep task". */
  cancel?: string;
}

let open: ((ok: boolean) => void) | null = null;
export const isConfirmOpen = () => !!open;

export function confirmDialog({ title, text = '', confirm, cancel = 'Cancel' }: ConfirmOptions): Promise<boolean> {
  open?.(false);
  const before = document.activeElement as HTMLElement | null;
  const root = document.createElement('div');
  root.id = 'confirm-root';
  root.innerHTML = `<div class="modal-back confirm-back"><div class="modal confirm" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-text">
    <div class="modal-head"><h2 id="confirm-title">${escape(title)}</h2><button type="button" class="ghost" data-keep aria-label="Close">${ic('x')}</button></div>
    ${text ? `<div class="modal-body"><p id="confirm-text" class="sub">${escape(text)}</p></div>` : ''}
    <div class="modal-foot"><button type="button" data-keep data-cancel>${escape(cancel)}</button><button type="button" class="primary" data-ok>${escape(confirm)}</button></div>
  </div></div>`;
  document.body.append(root);
  return new Promise((resolve) => {
    const finish = (ok: boolean) => {
      open = null;
      root.remove();
      if (before?.isConnected) before.focus?.();
      resolve(ok);
    };
    open = finish;
    root.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-ok]')) finish(true);
      else if (t.closest('[data-keep]') || t.classList.contains('confirm-back')) finish(false);
    });
    root.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const [a, b] = [...root.querySelectorAll<HTMLElement>('.modal-foot button')];
      if (document.activeElement === b && !e.shiftKey) { e.preventDefault(); a.focus(); } else if (document.activeElement === a && e.shiftKey) { e.preventDefault(); b.focus(); }
    });
    root.querySelector<HTMLElement>('[data-cancel]')!.focus();
  });
}

/** Esc on the confirmation: same as Keep. */
export function cancelConfirm() { open?.(false); }

/** Throws "Canceled" when the person keeps things as they are (for modal onSubmit handlers). */
export async function confirmOrStop(o: ConfirmOptions) {
  if (!(await confirmDialog(o))) throw new Error('Canceled');
}
