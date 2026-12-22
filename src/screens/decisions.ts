// Decisions (Figma W02 and W03): questions the agents left for the owner. The task stays stopped,
// without spending quota, and resumes on its own when you confirm an option or write another solution.
import { $, api, ago, toast, escape } from '../ui/util.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { pendingReviews } from './review.ts';
import { avatar, ic } from '../ui/kit.ts';

/** Tasks stopped waiting for the owner, from the oldest question to the newest. */
export const pendingDecisions = () => ctx.state.tasks
  .filter((t) => t.status === 'precisa_dono' && t.decisao)
  .sort((a, b) => (a.decisao.pedidaEm ?? 0) - (b.decisao.pedidaEm ?? 0));

const who = (t) => {
  const a = agent(t.agentId);
  return { name: a?.name ?? 'Someone', dept: dept(a?.departmentId)?.name ?? '' };
};

const panel = () => document.getElementById('decisions') as HTMLElement;
let current: string | null = null;
export const isDecisionsOpen = () => !panel().classList.contains('hidden');

function listItem(t, selected: boolean) {
  const w = who(t);
  const review = t.status === 'concluida';
  const icon = review ? 'eye' : t.decisao?.mcp ? 'shield' : 'file';
  return `<button type="button" class="decision-item${selected ? ' on' : ''}" data-${review ? 'review' : 'decision'}="${escape(t.id)}" aria-pressed="${selected}">
    <span class="decision-ic">${ic(icon)}</span>
    <span class="cell-main"><b>${escape(review ? 'Deliverable ready for review' : t.decisao.pergunta)}</b><span class="sub">${escape(w.name)} · ${escape(ago(review ? t.updatedAt : t.decisao.pedidaEm).replace(/( min| h)$/, '$1 ago'))}</span></span>
  </button>`;
}

function detail(t) {
  const d = t.decisao, w = who(t);
  const head = `<div class="decision-head">${avatar(w.name, 'lg')}<div><div class="text-body-strong">${escape(w.name)}${w.dept ? ` · ${escape(w.dept)}` : ''}</div><div class="text-mono sub">${escape(t.title)}</div></div>
      <button type="button" class="ghost" data-close aria-label="Close">${ic('x')}</button></div>`;
  if (d.mcp) {
    return `${head}<div class="decision-body"><h3 class="decision-title">${escape(d.pergunta)}</h3>${d.contexto ? `<p class="decision-context">${escape(d.contexto)}</p>` : ''}
      <p class="sub">Always allow also changes this tool's permission in Connectors.</p></div>
      <div class="decision-foot"><button type="button" class="decision-confirm" data-allow="0">Allow once</button><button type="button" data-allow="1">Always allow</button><button type="button" data-allow="2">Deny</button><button type="button" data-see-task style="margin-left:auto">View task</button></div>`;
  }
  const options = d.opcoes.map((o, i) => `<label class="decision-option">
      <input type="radio" name="opcao" value="${i}" ${i === (d.recomendada ?? -1) ? 'checked' : ''}>
      <span class="decision-option-text"><span class="decision-option-title">${escape(o.titulo)}${i === d.recomendada ? '<span class="tag-recommended">Recommended</span>' : ''}</span>
      ${o.detalhe ? `<span class="sub">${escape(o.detalhe)}</span>` : ''}</span>
    </label>`).join('');
  return `${head}<form class="decision-body" data-decision-form>
    <h3 class="decision-title">${escape(d.pergunta)}</h3>
    ${d.contexto ? `<p class="decision-context">${escape(d.contexto)}</p>` : ''}
    ${options ? `<div class="text-label sub">Options</div><div class="decision-options" role="radiogroup" aria-label="Options">${options}</div>` : ''}
    <label class="sr-only" for="decision-text">Your answer</label>
    <textarea id="decision-text" name="texto" placeholder="${options ? 'Or write another answer…' : 'Write your answer…'}"></textarea>
    <p class="decision-note sub">${escape(w.name)} resumes the task as soon as you confirm.</p></form>
    <div class="decision-foot"><button type="button" class="decision-confirm" data-confirm ${options && d.recomendada == null ? 'disabled' : ''}>Confirm choice</button><button type="button" data-see-task>View task</button></div>`;
}

const items = () => [...pendingDecisions(), ...pendingReviews()];

/** Decisions (W02, W02b, W03): the waiting list on the left, the chosen one on the right, over the office. */
export function decisionsModal(taskId?: string) {
  const list = pendingDecisions();
  current = list.find((t) => t.id === taskId)?.id ?? list[0]?.id ?? null;
  panel().classList.remove('hidden');
  drawDecisions();
  (panel().querySelector('h2') as HTMLElement | null)?.focus();
}
export function closeDecisions() { panel().classList.add('hidden'); panel().innerHTML = ''; current = null; }

export function drawDecisions() {
  if (!isDecisionsOpen()) return;
  const all = items();
  const t = pendingDecisions().find((x) => x.id === current) ?? null;
  const typed = (panel().querySelector('#decision-text') as HTMLTextAreaElement | null)?.value ?? '';
  const choice = (panel().querySelector('[name=opcao]:checked') as HTMLInputElement | null)?.value;
  panel().innerHTML = `<section class="dec-list" aria-label="Decisions"><div class="dec-list-head"><h2 tabindex="-1">Decisions</h2><button type="button" class="ghost" data-close aria-label="Close">${ic('x')}</button></div>
      ${all.length ? `<p class="sub">${all.length} waiting, oldest first.</p><div class="decision-list">${all.map((x) => listItem(x, x.id === current)).join('')}</div>`
        : `<div class="decision-empty"><span class="decision-empty-icon" aria-hidden="true">✓</span><h3>Nothing is waiting for you.</h3>
          <p class="sub">When an agent needs a choice from you, it shows up here and as a Windows notification.</p><button type="button" class="btn primary" data-back-office>Back to the office</button></div>`}
    </section>${t ? `<section class="dec-detail" aria-label="Decision">${detail(t)}</section>` : ''}`;
  // a redraw keeps what was typed and chosen
  const area = panel().querySelector<HTMLTextAreaElement>('#decision-text');
  if (area && typed) area.value = typed;
  if (choice !== undefined) panel().querySelector<HTMLInputElement>(`[name=opcao][value="${choice}"]`)?.click();
}

async function answer(t, opcao: string | null, texto: string) {
  const next = pendingDecisions().filter((x) => x.id !== t.id)[0]?.id ?? null;
  await api(`/tasks/${t.id}/decisao`, { method: 'POST', body: { opcao, texto } });
  toast(`${who(t).name} will continue the task`, 'ok');
  current = next;
  const { go } = await import('../app/router.ts');
  go(next ? `/decisions/${encodeURIComponent(next)}` : '/decisions', { replace: true });
}

panel().addEventListener('click', async (e) => {
  const el = e.target as HTMLElement;
  const { go } = await import('../app/router.ts');
  if (el.closest('[data-close]') || el.closest('[data-back-office]')) return go('/office');
  const id = el.closest<HTMLElement>('[data-decision]')?.dataset.decision;
  if (id) return go(`/decisions/${encodeURIComponent(id)}`);
  const rv = el.closest<HTMLElement>('[data-review]')?.dataset.review;
  if (rv) return go(`/deliverables/${encodeURIComponent(rv)}`);
  const t = pendingDecisions().find((x) => x.id === current);
  if (!t) return;
  if (el.closest('[data-see-task]')) return go(`/tasks/${encodeURIComponent(t.id)}`);
  const allow = el.closest<HTMLElement>('[data-allow]')?.dataset.allow;
  try {
    if (allow !== undefined) return await answer(t, allow, '');
    if (el.closest('[data-confirm]')) {
      const b = el.closest<HTMLButtonElement>('[data-confirm]')!;
      b.disabled = true; b.textContent = 'Saving…';
      const f = new FormData(panel().querySelector('[data-decision-form]') as HTMLFormElement);
      return await answer(t, (f.get('opcao') as string) ?? null, String(f.get('texto') ?? ''));
    }
  } catch (err) { toast(err.message, 'erro'); drawDecisions(); }
});
// typing another answer clears the chosen option; choosing one turns Confirm on
panel().addEventListener('input', (e) => {
  const el = e.target as HTMLElement;
  const confirmBtn = panel().querySelector<HTMLButtonElement>('[data-confirm]');
  if (el.matches('#decision-text') && (el as HTMLTextAreaElement).value.trim()) { panel().querySelectorAll<HTMLInputElement>('[name=opcao]').forEach((r) => (r.checked = false)); if (confirmBtn) confirmBtn.disabled = false; }
  if (el.matches('[name=opcao]') && confirmBtn) { confirmBtn.disabled = false; const area = panel().querySelector<HTMLTextAreaElement>('#decision-text'); if (area) area.value = ''; }
});

/** Decision counters in the menu and at the top (the top button only shows when there is one). */
export function renderDecisionCount() {
  const n = pendingDecisions().length;
  $('#decision-count').textContent = n || '';
  const top = $('#decisions-button');
  top.hidden = !n;
  top.textContent = n === 1 ? '1 decision' : `${n} decisions`;
}
