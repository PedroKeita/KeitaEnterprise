import { voiceState } from '../voice.ts';
import { $, RANKS, api, toast, md, escape } from '../ui/util.ts';
import { ctx, dept, agent, room } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { modelSelect, modeLabel } from '../app/data.ts';
import { whereIs, switchBrain, teamModal, agentModal } from './team.ts';
import { startMic, stopMic, mic } from './mic.ts';
import { closeMeetingPanel } from './meeting.ts';
import { taskList, taskModal } from './tasks.ts';

let sidebarTab = 'chat';
const chatCache = {};
const pendingChat = new Set();

// ---------- painel do funcionário ----------
export async function openAgent(id) {
  if (ctx.selectedAgent !== id) { voiceState.parar(); stopMic(true); }
  closeMeetingPanel();
  ctx.selectedAgent = id;
  scene.select(id);
  scene.focus(id);
  $('#board').classList.add('hidden');
  if (!chatCache[id]) {
    try { chatCache[id] = await api(`/agents/${id}/chat`); } catch (err) { chatCache[id] = []; toast(`Não consegui carregar a conversa: ${err.message}`, 'erro'); }
  }
  renderSidebar();
}
export function closeSidebar() {
  voiceState.parar();
  stopMic(true);
  if (ctx.selectedAgent) scene.setSpeaking(ctx.selectedAgent, false);
  ctx.selectedAgent = null;
  scene.select(null);
  $('#sidebar').classList.add('hidden');
}

export function renderSidebar(soft = false) {
  const a = agent(ctx.selectedAgent);
  const d = dept(a.departmentId);
  const sb = $('#sidebar');
  sb.classList.remove('hidden');
  const head = `
    <div class="panel-head">
      <div class="row">
        <div class="avatar" style="background:${d?.color}">${escape(a.name[0])}</div>
        <div style="flex:1">
          <h2>${escape(a.name)}</h2>
          <div class="sub">${RANKS[a.rank] ?? ''} · ${escape(a.role)} · <span class="chip">${a.status}</span></div>
          <div class="sub" style="font-size:12px">${escape(d?.name)} · ${escape(room(a.roomId)?.name ?? 'Chefia')} · ${escape(whereIs(a))}</div>
          <div class="sub cerebro" style="font-size:12px">${modelSelect(a.model ?? '', 'cerebro-agente')} <span title="IA em uso agora">${escape(ctx.models.brains[a.id] ?? '…')}</span></div>
        </div>
        <button class="ghost" data-act="edit" title="Editar" aria-label="Editar funcionário">Editar</button>
        <button class="ghost" data-act="close" title="Fechar" aria-label="Fechar painel">✕</button>
      </div>
    </div>
    <div class="tabs">
      <button data-tab="chat" class="${sidebarTab === 'chat' ? 'on' : ''}">Conversa</button>
      <button data-tab="tasks" class="${sidebarTab === 'tasks' ? 'on' : ''}">Tarefas (${ctx.state.tasks.filter((t) => t.agentId === a.id).length})</button>
    </div>`;

  if (soft && sb.dataset.agent === a.id && sb.dataset.curTab === sidebarTab) {
    // só atualiza cabeçalho/lista sem apagar o que está sendo digitado
    $('.panel-head', sb).outerHTML = head.split('<div class="tabs">')[0].trim();
    sb.querySelector('.tabs').outerHTML = '<div class="tabs">' + head.split('<div class="tabs">')[1];
    if (sidebarTab === 'tasks') $('.agent-tasks', sb).innerHTML = taskList(a.id);
    return;
  }
  sb.dataset.agent = a.id;
  sb.dataset.curTab = sidebarTab;

  if (sidebarTab === 'chat') {
    sb.innerHTML = head + `
      <div class="panel-body"><div class="msgs"></div></div>
      <div class="panel-foot">
        <form class="chat-form">
          <textarea placeholder="Fale com ${escape(a.name)}… (Enter envia · Ctrl+M microfone)"></textarea>
          <button type="button" class="mic${mic.on ? ' rec' : ''}" data-act="mic" title="Falar pelo microfone (Ctrl+M)" aria-label="Microfone (Ctrl+M)" aria-pressed="${mic.on}">Mic</button>
          <button class="primary">Enviar</button>
        </form>
        <div class="chat-tools">
          <button type="button" class="ghost sub" data-act="voz" title="Ler as respostas em voz alta">${voiceState.ligada ? 'Voz ligada' : 'Voz desligada'}</button>
          <span class="mic-status sub"></span>
          <button class="ghost sub" data-act="clear-chat">Limpar conversa</button>
        </div>
      </div>`;
    renderMsgs();
    const form = $('.chat-form', sb), ta = $('textarea', form);
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text) return;
      ta.value = '';
      sendMessage(a.id, text, false);
    });
    if (!scene.fp.on) ta.focus();
  } else {
    sb.innerHTML = head + `
      <div class="panel-body">
        <form class="task-form">
          <label class="f">Nova tarefa para ${escape(a.name)}</label>
          <input name="title" placeholder="Título (ex.: Montar cronograma de provas)" required>
          <textarea name="description" placeholder="Detalhes, contexto, prazos…" style="margin-top:6px"></textarea>
          <div style="display:flex;gap:6px;margin-top:6px"><select name="modo" style="flex:1"><option value="urgente">Urgente (Claude)</option><option value="normal" selected>Normal</option><option value="prazo">Com prazo (local, grátis)</option></select><input type="date" name="prazo" style="flex:1"></div>
          <div style="margin-top:6px">${modelSelect('', 'model', 'IA: automática (pela urgência)')}</div>
          <div style="text-align:right;margin-top:8px"><button class="primary">Atribuir tarefa</button></div>
        </form>
        <h3 style="font-size:14px;margin:18px 0 8px">Histórico</h3>
        <div class="agent-tasks">${taskList(a.id)}</div>
      </div>`;
    $('.task-form', sb).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const btn = e.target.querySelector('button.primary');
      try {
        btn.disabled = true; btn.textContent = 'Enviando…';
        const t = await api('/tasks', { method: 'POST', body: { agentId: a.id, title: f.get('title'), description: f.get('description'), modo: f.get('modo'), prazo: f.get('prazo'), model: f.get('model') } });
        e.target.reset();
        toast(`Tarefa enviada para ${a.name}${modeLabel(t)}`);
      } catch (err) { toast(err.message, 'erro'); } finally { btn.disabled = false; btn.textContent = 'Atribuir tarefa'; }
    });
  }
}

export async function sendMessage(id, text, spoken) {
  chatCache[id].push({ role: 'user', content: text, falado: spoken });
  pendingChat.add(id);
  renderMsgs();
  let reply = null;
  try {
    reply = (await api(`/agents/${id}/chat`, { method: 'POST', body: { message: text, falado: spoken } })).reply;
  } catch (err) {
    toast(`Mensagem não enviada: ${err.message}. O texto voltou para a caixa.`, 'erro');
    // devolve o texto para você tentar de novo
    const ta = ctx.selectedAgent === id && $('#sidebar .chat-form textarea');
    if (ta && !ta.value.trim()) ta.value = text;
  }
  pendingChat.delete(id);
  try { chatCache[id] = await api(`/agents/${id}/chat`); } catch { chatCache[id] = chatCache[id].filter((m) => !(m.role === 'user' && m.content === text && !reply)); }
  if (ctx.selectedAgent === id) renderMsgs();
  // lê a resposta em voz alta, com a boca mexendo
  if (reply && ctx.selectedAgent === id && voiceState.ligada) {
    voiceState.falar(agent(id), reply, {
      onStart: () => scene.setSpeaking(id, true),
      onEnd: () => scene.setSpeaking(id, false),
      onWord: () => scene.pulseMouth(id),
    });
  }
}

$('#sidebar').addEventListener('click', async (e) => {
  const tab = (e.target as any).closest('.tabs [data-tab]')?.dataset.tab;
  if (tab) { sidebarTab = tab; renderSidebar(); return; }
  const act = (e.target as any).closest('[data-act]')?.dataset.act;
  if (act === 'mic') return mic.on ? stopMic() : startMic();
  if (act === 'voz') {
    voiceState.ligada = !voiceState.ligada;
    if (!voiceState.ligada && ctx.selectedAgent) scene.setSpeaking(ctx.selectedAgent, false);
    (e.target as any).closest('[data-act]').textContent = voiceState.ligada ? 'Voz ligada' : 'Voz desligada';
    return;
  }
  if (act === 'close') closeSidebar();
  if (act === 'equipe') teamModal();
  if (act === 'edit') agentModal(agent(ctx.selectedAgent));
  if (act === 'clear-chat' && confirm('Apagar o histórico desta conversa?')) {
    await api(`/agents/${ctx.selectedAgent}/chat`, { method: 'DELETE' });
    chatCache[ctx.selectedAgent] = [];
    renderMsgs();
  }
  const task = (e.target as any).closest('[data-task]')?.dataset.task;
  if (task) taskModal(task);
});

export function renderMsgs() {
  const box = $('#sidebar .msgs');
  if (!box) return;
  const a = agent(ctx.selectedAgent);
  const msgs = chatCache[ctx.selectedAgent] ?? [];
  box.innerHTML = (msgs.length ? '' : `<div class="sub">Diga oi para ${escape(a.name)}! Peça ajuda, ideias, ou que ele(a) crie tarefas para a equipe.</div>`) +
    msgs.map((m) => `<div class="msg ${m.role}${m.error ? ' erro' : ''}">${m.falado ? '' : ''}${m.role === 'assistant' ? md(m.content) : escape(m.content)}</div>`).join('') +
    (pendingChat.has(ctx.selectedAgent) ? `<div class="msg assistant typing">${escape(a.name)} está pensando…</div>` : '');
  box.parentElement.scrollTop = 1e9;
}

// troca a IA do funcionário direto no cabeçalho do painel
$('#sidebar').addEventListener('change', async (e) => {
  if ((e.target as any).name !== 'cerebro-agente' || !ctx.selectedAgent) return;
  try { await switchBrain(ctx.selectedAgent, (e.target as any).value); renderSidebar(true); } catch (err) { toast(err.message, 'erro'); }
});
