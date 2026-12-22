// Deliverable review (Figma W06): the finished deliverable, what changed, how the agent got there and the checks.
// The owner approves or asks for a change (the task goes back to the same agent, who starts from the previous deliverable).
import { boardEmbed } from './board.ts';
import { confirmOrStop } from '../ui/confirm.ts';
import { $, api, toast, md, escape } from '../ui/util.ts';
import { pageForm, registerPage } from '../app/pages.ts';
import { previousRoute } from '../app/router.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { parseUnified, notesText, type DiffFile } from '../app/diff.ts';
import { treeUsage, usageText } from '../app/usage.ts';

type Note = { path: string; line: number; quote: string; note: string };

/** The task's code changes on its branch, with a note per line (V2 / O2). */
function diffSection(branches: { root: string; branch: string; diff: string }[], editable: boolean) {
  const parts = branches.map((b) => ({ ...b, files: parseUnified(b.diff) })).filter((b) => b.files.length);
  if (!parts.length) return '';
  const fileHtml = (f: DiffFile) => `<details class="diff-file" open><summary><span class="text-mono">${escape(f.path)}</span>
      <span class="diff-count"><span class="add">+${f.added}</span> <span class="del">−${f.removed}</span></span></summary>
    <table class="diff"><tbody>${f.hunks.map((h) => `<tr class="diff-hunk"><td colspan="3" class="text-mono">${escape(h.header)}</td></tr>
      ${h.lines.map((l) => `<tr class="diff-${l.kind}" ${editable ? `tabindex="0" data-path="${escape(f.path)}" data-line="${l.newNo ?? l.oldNo}" title="Add a note on this line"` : ''}>
        <td class="ln">${l.oldNo ?? ''}</td><td class="ln">${l.newNo ?? ''}</td><td class="code"><span class="mark">${l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ' '}</span>${escape(l.text)}</td></tr>`).join('')}`).join('')}
    </tbody></table></details>`;
  return `<section class="review-code" aria-label="Code changes">
    <div class="review-code-head"><div class="text-label">Code changes</div>
      ${parts.map((b) => `<span class="chip text-mono" title="${escape(b.root)}">${escape(b.branch)}</span>`).join(' ')}
      <span class="sub">${editable ? 'Not in the project yet. Approve to merge; click a line to leave a note.' : ''}</span></div>
    ${parts.map((b) => b.files.map(fileHtml).join('')).join('')}
  </section>`;
}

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

/** Review (W06 a document, W29 code): a page at /deliverables/:id; the kind of deliverable decides what shows. */
let fromDecisions = false;
export async function reviewModal(id: string) {
  fromDecisions = previousRoute()?.def.screen === 'decisions';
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
  let branches = [];
  if (t.workspaces) { try { branches = await api(`/tasks/${id}/diff`); } catch { /* the review still opens without the diff */ } }
  const hasCode = !!t.workspaces && !approved;
  const notes: Note[] = [];
  const failedCheck = qa.find((q) => /fail|falh|error|erro/i.test(q));
  pageForm({
    title: escape(t.title),
    body: `
      <div class="review-meta">
        <span class="state-pill ${approved ? 'st-concluida' : 'st-pronto'}">${approved ? 'Approved' : 'Ready for review'}</span>
        <span class="text-mono sub">${escape(a?.name ?? '—')}${d ? ` / ${escape(d.name)}` : ''} · ${minutesBetween(started, t.updatedAt)} min${t.model ? ` · ${escape(t.model)}` : ''}${usageText(treeUsage(t, ctx.state.tasks)) ? ` · ${escape(usageText(treeUsage(t, ctx.state.tasks)))}` : ''}${mainFile ? ` · ${escape(mainFile)}` : ''}</span>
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
      </div>
      ${diffSection(branches, hasCode)}`,
    foot: `${mainFile ? `<button type="button" data-open="${escape(mainFile)}" style="margin-right:auto">Open in Explorer</button>` : '<span style="margin-right:auto"></span>'}
      ${hasCode ? '<button type="submit" value="discard" class="danger" formnovalidate>Discard code</button>' : ''}
      ${failedCheck && hasCode ? `<span class="sub text-error">A check failed: ${escape(failedCheck.slice(0, 80))}</span>` : approved ? '' : '<span class="sub">Approving saves to your deliverables folder.</span>'}
      ${approved ? '' : `<button type="submit" value="adjust">Ask for a change</button><button type="submit" value="approve" class="primary" ${failedCheck && hasCode ? 'disabled data-off' : ''}>${hasCode ? 'Approve and merge' : 'Approve'}</button>`}`,
    onOpen: (form) => form.addEventListener('click', async (e) => {
      const row = (e.target as HTMLElement).closest<HTMLElement>('tr[data-line]');
      if (row && !(e.target as HTMLElement).closest('.diff-note')) {
        // note on a line: a small field right under it
        if (row.nextElementSibling?.classList.contains('diff-note')) return (row.nextElementSibling.querySelector('input') as HTMLInputElement).focus();
        const tr = document.createElement('tr');
        tr.className = 'diff-note';
        tr.innerHTML = `<td colspan="3"><input aria-label="Note on ${escape(row.dataset.path)} line ${row.dataset.line}" placeholder="What should change here?"></td>`;
        row.after(tr);
        const input = tr.querySelector('input');
        const entry: Note = { path: row.dataset.path, line: Number(row.dataset.line), quote: row.querySelector('.code').textContent.slice(1), note: '' };
        notes.push(entry);
        input.addEventListener('input', () => { entry.note = input.value; });
        input.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') ev.preventDefault(); });
        input.focus();
        return;
      }
      const file = (e.target as HTMLElement).closest<HTMLElement>('[data-open]')?.dataset.open;
      if (!file) return;
      e.preventDefault();
      try { await api('/entregas/abrir', { method: 'POST', body: { path: file } }); } catch (err) { toast(err.message, 'erro'); }
    }),
    onDone: async (action) => {
      const { go } = await import('../app/router.ts');
      if (action === 'adjust') return go(`/tasks/${encodeURIComponent(id)}`);
      // coming from Decisions, the next one opens; otherwise back to Deliverables
      const next = ctx.state.tasks.find((x) => x.status === 'precisa_dono' && x.decisao);
      go(action === 'approve' && fromDecisions && next ? `/decisions/${encodeURIComponent(next.id)}` : '/deliverables');
    },
    onSubmit: async (f, action) => {
      if (action === 'approve') { await api(`/tasks/${id}/aprovar`, { method: 'POST' }); toast(hasCode ? 'Approved and merged into the project' : 'Deliverable approved', 'ok'); }
      if (action === 'discard') {
        await confirmOrStop({ title: 'Undo the code changes?', text: 'The branch of this task is deleted and the project stays as it was. This cannot be undone.', confirm: 'Undo changes', cancel: 'Keep changes' });
        await api(`/tasks/${id}/descartar-codigo`, { method: 'POST' });
        toast('Code changes discarded', 'ok');
      }
      if (action === 'adjust') {
        const texto = [String(f.get('texto') ?? '').trim(), notesText(notes.filter((n) => n.note.trim()))].filter(Boolean).join('\n\n');
        if (!texto) { ($('#adjust-text') as HTMLElement).focus(); throw new Error('Write what needs to change'); }
        await api(`/tasks/${id}/ajuste`, { method: 'POST', body: { texto } });
        toast(`${a?.name ?? 'The agent'} will revise the deliverable`, 'ok');
      }
    },
  });
}

// the review is a page (W06/W29)
registerPage('deliverable', { render: (_el, params) => reviewModal(params.id), refresh() { /* a review is not redrawn under the person reading it */ } });
