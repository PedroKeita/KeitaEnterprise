// Decisions (Figma W02 and W03): questions the agents left for the owner. The task stays stopped,
// without spending quota, and resumes on its own when you confirm an option or write another solution.
import { $, api, ago, toast, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { taskModal } from './tasks.ts';

/** Tasks stopped waiting for the owner, from the oldest question to the newest. */
export const pendingDecisions = () => ctx.state.tasks
  .filter((t) => t.status === 'precisa_dono' && t.decisao)
  .sort((a, b) => (a.decisao.pedidaEm ?? 0) - (b.decisao.pedidaEm ?? 0));

const initials = (name = '') => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
const who = (t) => {
  const a = agent(t.agentId);
  return { name: a?.name ?? 'Someone', dept: dept(a?.departmentId)?.name ?? '' };
};

function listItem(t, selected: boolean) {
  const w = who(t);
  return `<button type="button" class="decision-item${selected ? ' on' : ''}" data-decision="${escape(t.id)}" aria-pressed="${selected}">
    <span class="decision-who"><span class="initials" aria-hidden="true">${escape(initials(w.name))}</span>${escape(w.name)}${w.dept ? ` · ${escape(w.dept)}` : ''}<span class="decision-age">${escape(ago(t.decisao.pedidaEm))} ago</span></span>
    <span class="decision-question">${escape(t.decisao.pergunta)}</span>
  </button>`;
}

function detail(t) {
  const d = t.decisao, w = who(t);
  const options = d.opcoes.map((o, i) => `<label class="decision-option">
      <input type="radio" name="opcao" value="${i}" ${i === (d.recomendada ?? -1) ? 'checked' : ''}>
      <span class="decision-option-text"><span class="decision-option-title">${escape(o.titulo)}${i === d.recomendada ? '<span class="tag-recommended">Recommended</span>' : ''}</span>
      ${o.detalhe ? `<span class="sub">${escape(o.detalhe)}</span>` : ''}</span>
    </label>`).join('');
  return `<div class="decision-head">
      <span class="initials" aria-hidden="true">${escape(initials(w.name))}</span>
      <div><div class="text-body-strong">${escape(w.name)}${w.dept ? ` · ${escape(w.dept)}` : ''}</div><div class="text-mono sub">${escape(t.title)}</div></div>
    </div>
    <h3 class="decision-title">${escape(d.pergunta)}</h3>
    ${d.contexto ? `<p class="decision-context">${escape(d.contexto)}</p>` : ''}
    ${options ? `<div class="text-label sub">Options</div><div class="decision-options" role="radiogroup" aria-label="Options">${options}</div>` : ''}
    <label class="sr-only" for="decision-text">Sua resposta</label>
    <textarea id="decision-text" name="texto" placeholder="${options ? 'Or write another solution…' : 'Write your answer…'}"></textarea>
    <p class="decision-note sub">${escape(w.name)} resumes the task as soon as you confirm.</p>`;
}

/** Opens the Decisions screen. With `taskId`, it shows that task's question right away. */
export function decisionsModal(taskId?: string) {
  const list = pendingDecisions();
  if (!list.length) {
    return modal({
      title: 'Decisions',
      body: `<div class="decision-empty"><span class="decision-empty-icon" aria-hidden="true">✓</span>
        <h3>Nothing is waiting for you.</h3>
        <p class="sub">When an agent needs a choice from you, the request shows up here and as a Windows notification.</p></div>`,
      foot: '<button class="primary">Back to the office</button>',
    });
  }
  let current = list.find((t) => t.id === taskId) ?? list[0];
  modal({
    title: 'Decisions',
    wide: true,
    body: `<p class="sub">${list.length} waiting, from oldest to newest.</p>
      <div class="decisions">
        <div class="decision-list">${list.map((t) => listItem(t, t.id === current.id)).join('')}</div>
        <div class="decision-detail">${detail(current)}</div>
      </div>`,
    foot: '<button type="button" data-see-task style="margin-right:auto">See the task</button><button class="decision-confirm">Confirm choice</button>',
    onOpen: (form, close) => {
      form.addEventListener('click', (e) => {
        const id = (e.target as HTMLElement).closest<HTMLElement>('[data-decision]')?.dataset.decision;
        if (!id) return;
        current = pendingDecisions().find((t) => t.id === id) ?? current;
        form.querySelectorAll<HTMLElement>('[data-decision]').forEach((b) => { const on = b.dataset.decision === current.id; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
        $('.decision-detail', form).innerHTML = detail(current);
      });
      $('[data-see-task]', form).addEventListener('click', () => { const id = current.id; close(); taskModal(id); });
    },
    onSubmit: async (f) => {
      await api(`/tasks/${current.id}/decisao`, { method: 'POST', body: { opcao: f.get('opcao') ?? null, texto: f.get('texto') ?? '' } });
      toast(`${who(current).name} will continue the task`, 'ok');
    },
  });
}

/** Decision counters in the menu and at the top (the top button only shows when there is one). */
export function renderDecisionCount() {
  const n = pendingDecisions().length;
  $('#decision-count').textContent = n || '';
  const top = $('#decisions-button');
  top.hidden = !n;
  top.textContent = n === 1 ? '1 decision' : `${n} decisions`;
}
