// Decisões (Figma W02 e W03): perguntas que os agentes deixaram para o dono. A tarefa fica parada,
// sem gastar cota, e retoma sozinha quando você confirma uma opção ou escreve outra solução.
import { $, api, ago, toast, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { taskModal } from './tasks.ts';

/** Tarefas paradas esperando o dono, da pergunta mais antiga para a mais recente. */
export const pendingDecisions = () => ctx.state.tasks
  .filter((t) => t.status === 'precisa_dono' && t.decisao)
  .sort((a, b) => (a.decisao.pedidaEm ?? 0) - (b.decisao.pedidaEm ?? 0));

const initials = (name = '') => name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || '?';
const who = (t) => {
  const a = agent(t.agentId);
  return { name: a?.name ?? 'Alguém', dept: dept(a?.departmentId)?.name ?? '' };
};

function listItem(t, selected: boolean) {
  const w = who(t);
  return `<button type="button" class="decision-item${selected ? ' on' : ''}" data-decision="${escape(t.id)}" aria-pressed="${selected}">
    <span class="decision-who"><span class="initials" aria-hidden="true">${escape(initials(w.name))}</span>${escape(w.name)}${w.dept ? ` · ${escape(w.dept)}` : ''}<span class="decision-age">há ${escape(ago(t.decisao.pedidaEm))}</span></span>
    <span class="decision-question">${escape(t.decisao.pergunta)}</span>
  </button>`;
}

function detail(t) {
  const d = t.decisao, w = who(t);
  const options = d.opcoes.map((o, i) => `<label class="decision-option">
      <input type="radio" name="opcao" value="${i}" ${i === (d.recomendada ?? -1) ? 'checked' : ''}>
      <span class="decision-option-text"><span class="decision-option-title">${escape(o.titulo)}${i === d.recomendada ? '<span class="tag-recommended">Recomendado</span>' : ''}</span>
      ${o.detalhe ? `<span class="sub">${escape(o.detalhe)}</span>` : ''}</span>
    </label>`).join('');
  return `<div class="decision-head">
      <span class="initials" aria-hidden="true">${escape(initials(w.name))}</span>
      <div><div class="text-body-strong">${escape(w.name)}${w.dept ? ` · ${escape(w.dept)}` : ''}</div><div class="text-mono sub">${escape(t.title)}</div></div>
    </div>
    <h3 class="decision-title">${escape(d.pergunta)}</h3>
    ${d.contexto ? `<p class="decision-context">${escape(d.contexto)}</p>` : ''}
    ${options ? `<div class="text-label sub">Opções</div><div class="decision-options" role="radiogroup" aria-label="Opções">${options}</div>` : ''}
    <label class="sr-only" for="decision-text">Sua resposta</label>
    <textarea id="decision-text" name="texto" placeholder="${options ? 'Ou escreva outra solução…' : 'Escreva a sua resposta…'}"></textarea>
    <p class="decision-note sub">${escape(w.name)} retoma a tarefa assim que você confirmar.</p>`;
}

/** Abre a tela Decisões. Com `taskId`, já mostra a pergunta daquela tarefa. */
export function decisionsModal(taskId?: string) {
  const list = pendingDecisions();
  if (!list.length) {
    return modal({
      title: 'Decisões',
      body: `<div class="decision-empty"><span class="decision-empty-icon" aria-hidden="true">✓</span>
        <h3>Nada espera por você.</h3>
        <p class="sub">Quando um agente precisar de uma escolha sua, o pedido aparece aqui e como aviso do Windows.</p></div>`,
      foot: '<button class="primary">Voltar ao escritório</button>',
    });
  }
  let current = list.find((t) => t.id === taskId) ?? list[0];
  modal({
    title: 'Decisões',
    wide: true,
    body: `<p class="sub">${list.length} esperando, da mais antiga à mais recente.</p>
      <div class="decisions">
        <div class="decision-list">${list.map((t) => listItem(t, t.id === current.id)).join('')}</div>
        <div class="decision-detail">${detail(current)}</div>
      </div>`,
    foot: '<button type="button" data-see-task style="margin-right:auto">Ver a tarefa</button><button class="decision-confirm">Confirmar escolha</button>',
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
      toast(`${who(current).name} vai continuar a tarefa`, 'ok');
    },
  });
}

/** Contadores de decisões no menu e no topo (o botão do topo só aparece quando há alguma). */
export function renderDecisionCount() {
  const n = pendingDecisions().length;
  $('#decision-count').textContent = n || '';
  const top = $('#decisions-button');
  top.hidden = !n;
  top.textContent = n === 1 ? '1 decisão' : `${n} decisões`;
}
