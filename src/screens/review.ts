// Deliverable review (Figma W06): the finished deliverable, what changed, how the agent got there and the checks.
// The owner approves or asks for a change (the task goes back to the same agent, who starts from the previous deliverable).
import { boardEmbed } from './board.ts';
import { $, api, toast, md, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { ctx, agent, dept } from '../app/ctx.ts';

const minutesBetween = (a: number, b: number) => Math.max(1, Math.round((b - a) / 60000));

/** Finished main tasks waiting for your review. */
export const pendingReviews = () => ctx.state.tasks
  .filter((t) => t.status === 'concluida' && t.revisao === 'pendente')
  .sort((a, b) => a.updatedAt - b.updatedAt);

/** What changed: saved deliverables and code files created or changed (read from the timeline; old logs are in Portuguese). */
function changes(t) {
  const code = t.log.map((l) => /^(Criou|Alterou|Created|Changed) (.+)$/.exec(l.text)).filter(Boolean).map((m) => ({ kind: /^(Criou|Created)$/.test(m[1]) ? 'created' : 'changed', file: m[2] }));
  return { files: t.files ?? [], code };
}

/** How it got here: a one-sentence summary from the timeline. */
function howItWent(t) {
  const texts = t.log.map((l) => l.text);
  const parts = [];
  const delegated = texts.filter((x) => /^(Delegou|Delegated) /.test(x)).length;
  if (delegated) parts.push(`split the work into ${delegated} part(s) with the team`);
  if (texts.some((x) => /^(Usou|Used) (ler_projeto|buscar_projeto|listar_projeto|buscar_docs|ler_doc)/.test(x))) parts.push('read the project files and documents');
  if (texts.some((x) => /^(Usou|Used) pesquisar_web|WebSearch/.test(x))) parts.push('searched the web');
  if (texts.some((x) => /^(Reflexão|Reflection) \d/.test(x))) parts.push('reviewed its own draft');
  if (texts.some((x) => /^QA: /.test(x))) parts.push('ran the code checks');
  if (t.decisoes?.length) parts.push(`followed ${t.decisoes.length === 1 ? 'your decision' : `your ${t.decisoes.length} decisions`}`);
  if (t.ajustes?.length) parts.push(`applied ${t.ajustes.length === 1 ? 'the change you asked for' : `the ${t.ajustes.length} changes you asked for`}`);
  return parts.length ? `${parts.join(', ').replace(/^./, (c) => c.toUpperCase())}.` : 'Did the task directly, with no intermediate steps recorded.';
}

/** Code checks (QA) recorded in the timeline. */
const checks = (t) => t.log.filter((l) => l.tipo === 'qa' || /^QA: /.test(l.text)).map((l) => l.text.replace(/^QA: /, ''));

export async function reviewModal(id: string) {
  let t;
  try { t = await api(`/tasks/${id}`); } catch (err) { return toast(`Could not open the deliverable: ${err.message}`, 'erro'); }
  const a = agent(t.agentId), d = dept(a?.departmentId);
  const started = t.log.find((l) => /(começou a tarefa|started the task)$/.test(l.text))?.at ?? t.createdAt;
  const ch = changes(t);
  const mainFile = ch.files.at(-1);
  let body = t.result || '';
  if (mainFile) { try { body = await api(`/entregas/arquivo?path=${encodeURIComponent(mainFile)}`); } catch { /* keep the result */ } }
  const approved = t.revisao === 'aprovada';
  const qa = checks(t);
  modal({
    title: escape(t.title),
    wide: true,
    body: `
      <div class="review-meta">
        <span class="state-pill ${approved ? 'st-concluida' : 'st-pronto'}">${approved ? 'Approved' : 'Ready for review'}</span>
        <span class="text-mono sub">${escape(a?.name ?? '—')}${d ? ` / ${escape(d.name)}` : ''} · ${minutesBetween(started, t.updatedAt)} min${t.model ? ` · ${escape(t.model)}` : ''}${mainFile ? ` · ${escape(mainFile)}` : ''}</span>
      </div>
      <div class="review">
        <article class="review-doc md">${body ? md(body) : '<span class="sub">No text.</span>'}${boardEmbed(t, false)}</article>
        <aside class="review-side">
          <div class="text-label sub">What changed</div>
          ${ch.files.length || ch.code.length ? `<ul class="review-changes">
            ${ch.files.map((f) => `<li class="text-mono"><button type="button" class="link" data-open="${escape(f)}">+ ${escape(f)}</button></li>`).join('')}
            ${ch.code.map((c) => `<li class="text-mono">${c.kind === 'created' ? '+' : '~'} ${escape(c.file)}</li>`).join('')}
          </ul>${ch.code.length ? '' : '<p class="sub">No project file was changed.</p>'}` : '<p class="sub">The deliverable is just the text alongside.</p>'}
          <div class="text-label sub">How ${escape(a?.name ?? 'the agent')} got here</div>
          <p>${escape(howItWent(t))}</p>
          ${qa.length ? `<div class="text-label sub">Checks</div><ul class="review-checks">${qa.map((q) => `<li>${escape(q)}</li>`).join('')}</ul>` : ''}
          ${ch.code.length ? '<p class="sub">If something in the code is not right, you can undo it in Settings → Agent changes.</p>' : ''}
          ${approved ? '' : `<div class="text-label sub">Ask for a change</div>
          <label class="sr-only" for="adjust-text">What needs to change</label>
          <textarea id="adjust-text" name="texto" placeholder="E.g.: Include the refund flow."></textarea>
          <p class="sub">What was already delivered is kept; ${escape(a?.name ?? 'the agent')} starts from this version.</p>`}
        </aside>
      </div>`,
    foot: `${mainFile ? `<button type="button" data-open="${escape(mainFile)}" style="margin-right:auto">Open in Explorer</button>` : '<span style="margin-right:auto"></span>'}
      ${approved ? '<button type="submit" value="close" class="primary">Close</button>' : '<button type="submit" value="adjust">Ask for a change</button><button type="submit" value="approve" class="primary">Approve</button>'}`,
    onOpen: (form) => form.addEventListener('click', async (e) => {
      const file = (e.target as HTMLElement).closest<HTMLElement>('[data-open]')?.dataset.open;
      if (!file) return;
      e.preventDefault();
      try { await api('/entregas/abrir', { method: 'POST', body: { path: file } }); } catch (err) { toast(err.message, 'erro'); }
    }),
    onSubmit: async (f, action) => {
      if (action === 'approve') { await api(`/tasks/${id}/aprovar`, { method: 'POST' }); toast('Entrega aprovada', 'ok'); }
      if (action === 'adjust') {
        const texto = String(f.get('texto') ?? '').trim();
        if (!texto) { ($('#adjust-text') as HTMLElement).focus(); throw new Error('Write what needs to change'); }
        await api(`/tasks/${id}/ajuste`, { method: 'POST', body: { texto } });
        toast(`${a?.name ?? 'The agent'} will revise the deliverable`, 'ok');
      }
    },
  });
}
