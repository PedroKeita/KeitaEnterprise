import { emptyState } from '../ui/empty.ts';
import { $, api, ago, toast, md, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';

export async function deliverablesModal(open?) {
  let files;
  try { files = await api('/entregas'); } catch (err) { return toast(`Could not list the deliverables: ${err.message}`, 'erro'); }
  modal({
    title: 'Team deliverables',
    wide: true,
    body: files.length ? `<div class="split" style="margin-top:10px">
        <div class="filelist">${files.map((f) => `<button type="button" data-f="${escape(f.path)}"><b>${escape(f.name)}</b><br><span class="sub">${escape(f.department)} · ${ago(f.mtime)}</span></button>`).join('')}</div>
        <div class="md viewer"><div class="sub">Pick a document.</div></div>
      </div>
      <p class="sub">The files are in the project's <code>data/entregas</code> folder.</p>`
      : emptyState({ icon: '📄', title: 'No deliverables yet.', text: 'When an agent saves a document, it shows up here, grouped by department.', action: 'New task', act: 'new-task' }),
    onOpen: (form) => {
      const show = async (p) => {
        form.querySelectorAll<HTMLElement>('[data-f]').forEach((b) => b.classList.toggle('on', b.dataset.f === p));
        $('.viewer', form).innerHTML = '<div class="sub">Carregando…</div>';
        try { $('.viewer', form).innerHTML = md(await api(`/entregas/arquivo?path=${encodeURIComponent(p)}`)); } catch (err) {
          $('.viewer', form).innerHTML = `<div class="sub">Could not load (${escape(err.message)}). <button type="button" data-f="${escape(p)}">Try again</button></div>`;
        }
      };
      form.addEventListener('click', (e) => { const p = (e.target as any).closest('[data-f]')?.dataset.f; if (p) show(p); });
      if (open || files[0]) show(open || files[0].path);
    },
  });
}
