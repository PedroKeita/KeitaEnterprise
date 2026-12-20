import { $, api, ago, toast, md, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';

export async function deliverablesModal(open?) {
  let files;
  try { files = await api('/entregas'); } catch (err) { return toast(`Não consegui listar as entregas: ${err.message}`, 'erro'); }
  modal({
    title: 'Entregas da equipe',
    wide: true,
    body: files.length ? `<div class="split" style="margin-top:10px">
        <div class="filelist">${files.map((f) => `<button type="button" data-f="${escape(f.path)}"><b>${escape(f.name)}</b><br><span class="sub">${escape(f.department)} · ${ago(f.mtime)}</span></button>`).join('')}</div>
        <div class="md viewer"><div class="sub">Escolha um documento.</div></div>
      </div>
      <p class="sub">Os arquivos ficam na pasta <code>data/entregas</code> do projeto.</p>`
      : '<p class="sub">Nenhuma entrega ainda. Quando os agentes salvarem documentos, eles aparecem aqui.</p>',
    onOpen: (form) => {
      const show = async (p) => {
        form.querySelectorAll<HTMLElement>('[data-f]').forEach((b) => b.classList.toggle('on', b.dataset.f === p));
        $('.viewer', form).innerHTML = '<div class="sub">Carregando…</div>';
        try { $('.viewer', form).innerHTML = md(await api(`/entregas/arquivo?path=${encodeURIComponent(p)}`)); } catch (err) {
          $('.viewer', form).innerHTML = `<div class="sub">Não consegui carregar (${escape(err.message)}). <button type="button" data-f="${escape(p)}">Tentar de novo</button></div>`;
        }
      };
      form.addEventListener('click', (e) => { const p = (e.target as any).closest('[data-f]')?.dataset.f; if (p) show(p); });
      if (open || files[0]) show(open || files[0].path);
    },
  });
}
