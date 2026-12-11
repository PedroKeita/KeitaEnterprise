// Interface: liga o escritório 3D ao servidor dos agentes
import { Office, escape } from './office.ts';
import { Gravador, voz } from './voz.ts';

/** Busca um elemento da tela. Devolve `any` de propósito: os elementos variam (input, select, div) e já são checados em uso. */
const $ = (s: string, el: ParentNode = document): any => el.querySelector(s);
const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b7cf6', '#ef4444', '#14b8a6', '#f97316', '#84cc16', '#06b6d4'];
const RANKS = { diretora: '👑 Diretora', chefe: '⭐ Chefe', braco: '🤝 Braço direito', agente: '🔧 Agente' };
const STATUS = { pendente: 'Pendente', em_andamento: 'Em andamento', aguardando: 'Aguardando colega', concluida: 'Concluída', erro: 'Erro', interrompida: 'Interrompida' };

/** Estado público que o servidor manda (GET /api/state e eventos SSE). */
interface EstadoApp {
  departments: any[];
  rooms: any[];
  agents: any[];
  tasks: any[];
  settings: Record<string, any>;
  grupos?: any[];
  reuniao?: any;
}
/** Cérebros disponíveis (GET /api/models). */
interface Modelos {
  providers: Record<string, any>;
  options: any[];
  brains: Record<string, any>;
  cerebros?: any[];
}

let state: EstadoApp = { departments: [], rooms: [], agents: [], tasks: [], settings: {} };
let models: Modelos = { providers: { ollama: {}, gemini: {} }, options: [], brains: {} };
let selectedAgent = null;
let sidebarTab = 'chat';
let chatCache = {};
let pendingChat = new Set();

const api = async (url: string, opts: { method?: string; body?: unknown } = {}): Promise<any> => {
  const res = await fetch('/api' + url, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json', 'X-Keita': '1' },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('json') ? await res.json() : await res.text();
  if (!res.ok) throw new Error(data.error || 'Erro');
  return data;
};

const dept = (id) => state.departments.find((d) => d.id === id);
const agent = (id) => state.agents.find((a) => a.id === id);
const room = (id) => (state.rooms ?? []).find((r) => r.id === id);
const ago = (ts) => {
  const s = (Date.now() - ts) / 1000;
  if (s < 60) return 'agora';
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return new Date(ts).toLocaleDateString('pt-BR');
};

// ---------- 3D ----------
const office = new Office($('#scene'), {
  onSelectAgent: (id) => openAgent(id),
  onSelectDept: (id) => deptModal(dept(id)),
  onSelectRoom: (id) => roomModal(room(id)),
  onLayout: (floors) => renderFloors(floors),
});
office.onSelectMeeting = () => abrirReuniao();
(window as any).__office = office;
let painelPredio; // prédio aberto no painel (para redesenhar só quando muda)
office.onFloorChange = (current, fp, locked, building = null) => {
  if (building !== painelPredio) return renderFloors(office.floors ?? []);
  document.querySelectorAll<HTMLElement>('#floors [data-floor]').forEach((b) => b.classList.toggle('on', b.dataset.floor === String(current)));
  document.querySelectorAll<HTMLElement>('#floors [data-building]').forEach((b) => b.classList.toggle('on', !current && b.dataset.building === building));
  $('#floors [data-campus]')?.classList.toggle('on', !current && !building && !fp);
  $('#floors [data-fp]').classList.toggle('on', fp);
  $('#floors [data-fp]').textContent = fp ? '🚪 Sair da 1ª pessoa' : '🚶 1ª pessoa';
  document.body.classList.toggle('fp', fp);
  document.body.classList.toggle('fp-locked', !!locked);
  $('.hint').textContent = fp
    ? (locked ? 'WASD anda · Shift corre · E sobe / Q desce de andar · P volta ao pátio · mire e clique num funcionário · Esc solta o mouse'
      : 'Clique na cena para andar em 1ª pessoa')
    : 'Arraste para girar · botão direito move · roda dá zoom · escolha um prédio e um andar para ver por dentro';
};

// painel do campus: prédios e, no prédio aberto, um botão por andar
function renderFloors(floors) {
  const el = $('#floors');
  const cur = office.currentBuilding ?? null;
  painelPredio = cur;
  const predios = office.buildings ?? [];
  el.innerHTML = `<div class="ftitle">Campus</div>
    <button data-campus>🏙️ Campus todo</button>
    ${predios.map((b) => `<button data-building="${escape(b.id)}" class="bld">🏢 ${escape(b.name)}</button>
      ${b.id === cur ? floors.filter((f) => f.b === b.id).sort((x, y) => y.level - x.level)
        .map((f) => `<button data-floor="${escape(f.key)}" class="sub"><span class="fn">${f.level === 0 ? 'T' : f.level}</span><span class="sw" style="background:${f.color}"></span>${escape(f.name)}</button>`).join('') : ''}`).join('')}
    <button data-fp>🚶 1ª pessoa</button>`;
  office.onFloorChange?.(office.currentFloor, office.fp.on, office.fp.controls.isLocked, cur);
}
$('#floors').addEventListener('click', (e) => {
  const b = (e.target as any).closest('button');
  if (!b) return;
  if (b.dataset.fp !== undefined) return office.fp.on ? office.exitFirstPerson() : office.enterFirstPerson();
  if (b.dataset.campus !== undefined) return office.fp.on ? office.exitFirstPerson() : office.focusFloor(null);
  if (b.dataset.building) return office.fp.on ? office.enterFirstPerson(`${b.dataset.building}:0`) : office.focusBuilding(b.dataset.building);
  office.focusFloor(b.dataset.floor);
});

// ---------- eventos ao vivo ----------
function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    semConexao(false);
    const ev = JSON.parse(m.data);
    if (ev.type === 'state') { state = ev.state; render(); atualizarTarefaAberta(); }
    if (ev.type === 'speech') office.speech(ev.agentId, ev.text);
    if (ev.type === 'visit') office.visit(ev.from, ev.to, ev.text);
    if (ev.type === 'toast') toast(ev.text, ev.kind);
    if (ev.type === 'reuniao') eventoReuniao(ev);
  };
  es.onerror = () => { semConexao(true); es.close(); setTimeout(connect, 2000); };
}

async function init() {
  state = await api('/state');
  await loadModels();
  render();
  connect();
  setInterval(() => loadModels().then(() => selectedAgent && renderSidebar(true)), 30000);
}

async function loadModels() {
  models = await api('/models');
  const { ollama, gemini } = models.providers;
  const badge = $('#mode-badge');
  // indicador dos cérebros que rendem: Claude, Copilot e Antigravity (verde = conectado, amarelo = sem cota, cinza = desligado)
  const ic = { ok: '🟢', sem_cota: '🟡', desligado: '⚫' };
  const falta = (t) => { const h = Math.max(0, Math.round((t - Date.now()) / 3600000)); return h >= 24 ? `${Math.round(h / 24)}d` : `${h}h`; };
  const cb = models.cerebros ?? [];
  badge.textContent = cb.map((c) => `${ic[c.estado] ?? '⚫'} ${c.nome}${c.estado === 'sem_cota' ? ` (volta ${falta(c.volta)})` : ''}`).join(' · ');
  badge.className = 'badge ' + (cb.some((c) => c.estado === 'ok') ? 'live' : 'mock');
  badge.title = cb.map((c) => `${c.nome}: ${c.estado === 'ok' ? `conectado${c.versao ? ` (${c.versao})` : ''}${c.chamadas ? ` · ${c.chamadas} tarefas ok desde que abriu` : ''}`
    : c.estado === 'sem_cota' ? `sem cota, volta ${new Date(c.volta).toLocaleString('pt-BR')}` : 'não instalado ou não logado'}${c.ultimoErro && c.estado === 'ok' ? `\n   último erro: ${c.ultimoErro}` : ''}`).join('\n') +
    `\n\nLocal (Ollama): ${ollama.online ? 'ligado' : 'desligado'} · Gemini API: ${gemini.configured ? 'configurado' : 'sem chave'}`;
}

const modelSelect = (current = '', name = 'model', auto = 'Automático') => {
  const groups: Record<string, any[]> = {};
  for (const o of models.options) (groups[o.group ?? ''] ??= []).push(o);
  const opt = (o) => `<option value="${escape(o.id)}" ${o.id === current ? 'selected' : ''}>${escape(o.id ? o.label : auto)}</option>`;
  const known = models.options.some((o) => o.id === current);
  return `<select name="${name}">${!known && current ? `<option value="${escape(current)}" selected>${escape(current)} (indisponível)</option>` : ''}${
    Object.entries(groups).map(([g, os]) => (g ? `<optgroup label="${g}">${os.map(opt).join('')}</optgroup>` : os.map(opt).join(''))).join('')}</select>`;
};

function render() {
  office.setState(state);
  const active = state.tasks.filter((t) => ['pendente', 'em_andamento', 'aguardando'].includes(t.status)).length;
  $('#task-count').textContent = active || '';
  if (selectedAgent) {
    if (!agent(selectedAgent)) closeSidebar();
    else renderSidebar(true);
  }
  if (!$('#board').classList.contains('hidden')) renderBoard();
  sincronizarReuniao();
  barraReuniao();
}

// ---------- barra superior ----------
document.querySelector('.topbar nav').addEventListener('click', (e) => {
  const a = (e.target as any).closest('button')?.dataset.action;
  if (a === 'reuniao') abrirReuniao();
  if (a === 'equipe') equipeModal();
  if (a === 'cotas') cotasModal();
  if (a === 'radar') {
    api('/rotinas/radar', { method: 'POST', body: {} })
      .then((r) => toast(r.ok ? '🔎 Pesquisa começou: acompanhe em Tarefas' : r.motivo, r.ok ? 'ok' : 'erro'))
      .catch((err) => toast(err.message, 'erro'));
  }
  if (a === 'melhorias') {
    Promise.all(['ux', 'qa'].map((c) => api(`/rotinas/${c}`, { method: 'POST', body: {} })))
      .then((rs) => toast(rs.some((r) => r.ok) ? '🧪 Revisão de UX e QA começou: acompanhe em Tarefas' : rs[0].motivo, rs.some((r) => r.ok) ? 'ok' : 'erro'))
      .catch((err) => toast(err.message, 'erro'));
  }
  if (a === 'arquiteto') {
    api('/rotinas/arquiteto', { method: 'POST', body: {} })
      .then((r) => toast(r.ok ? '🏗️ O arquiteto começou a planejar: leva alguns minutos (ele revisa o próprio plano)' : r.motivo, r.ok ? 'ok' : 'erro'))
      .catch((err) => toast(err.message, 'erro'));
  }
  if (a === 'new-dept') deptModal();
  if (a === 'new-agent') agentModal();
  if (a === 'tasks') toggleBoard();
  if (a === 'entregas') entregasModal();
  if (a === 'settings') settingsModal();
});

// ---------- rastreabilidade: onde está cada funcionário ----------
function ondeEsta(a) {
  const f = office.floors?.find((x) => x.deptId === a.departmentId);
  if (!f) return dept(a.departmentId)?.name ?? '—';
  return `${f.bname} · ${f.level === 0 ? 'Térreo' : `${f.level}º andar`}`;
}
function tarefaAtual(a) {
  return state.tasks.filter((t) => t.agentId === a.id && ['em_andamento', 'aguardando', 'pendente'].includes(t.status)).sort((x, y) => y.updatedAt - x.updatedAt)[0];
}
async function trocarCerebro(agentId, spec) {
  await api(`/agents/${agentId}`, { method: 'PATCH', body: { model: spec } });
  await loadModels();
  toast(`${agent(agentId)?.name}: agora com ${models.brains[agentId] ?? 'automático'}`);
}

/** Equipe (Ctrl+K): busca rápida por nome, cargo, departamento ou prédio; troca de IA na hora. */
function equipeModal() {
  const linhas = () => state.agents.map((a) => {
    const d = dept(a.departmentId), t = tarefaAtual(a);
    const feitas = state.tasks.filter((x) => x.agentId === a.id && x.status === 'concluida').length;
    const busca = `${a.name} ${a.role} ${d?.name ?? ''} ${ondeEsta(a)} ${models.brains[a.id] ?? ''}`.toLowerCase();
    return `<tr data-busca="${escape(busca)}">
      <td><button type="button" class="link" data-abrir="${a.id}"><b>${escape(a.name)}</b></button><div class="sub">${RANKS[a.rank] ?? ''} · ${escape(a.role)}</div></td>
      <td><span class="sw" style="background:${d?.color}"></span> ${escape(d?.name ?? '—')}<div class="sub">📍 ${escape(ondeEsta(a))}</div></td>
      <td><span class="chip">${escape(a.status)}</span><div class="sub">${t ? `📋 ${escape(t.title)}` : `${feitas} concluída(s)`}</div></td>
      <td>${modelSelect(a.model ?? '', `cerebro:${a.id}`)}<div class="sub">agora: ${escape(models.brains[a.id] ?? '…')}</div></td>
    </tr>`;
  }).join('');
  modal({
    title: '👥 Equipe',
    wide: true,
    body: `<input name="q" placeholder="Buscar por nome, cargo, departamento, prédio ou IA… (Ctrl+K abre esta tela)" autocomplete="off">
      <div class="equipe"><table><thead><tr><th>Funcionário</th><th>Onde</th><th>Agora</th><th>IA</th></tr></thead><tbody>${linhas()}</tbody></table></div>`,
    onOpen: (form, close) => {
      const q = $('input[name=q]', form);
      q.addEventListener('input', () => {
        const v = q.value.toLowerCase().trim();
        form.querySelectorAll<HTMLElement>('tbody tr').forEach((tr) => (tr.style.display = !v || tr.dataset.busca.includes(v) ? '' : 'none'));
      });
      q.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const primeiro = [...form.querySelectorAll<HTMLElement>('tbody tr')].find((tr) => tr.style.display !== 'none');
        primeiro?.querySelector<HTMLElement>('[data-abrir]')?.click();
      });
      form.addEventListener('click', (e) => {
        const id = (e.target as any).closest('[data-abrir]')?.dataset.abrir;
        if (id) { close(); openAgent(id); }
      });
      form.addEventListener('change', async (e) => {
        const n = (e.target as any).name ?? '';
        if (!n.startsWith('cerebro:')) return;
        try { await trocarCerebro(n.slice(8), (e.target as any).value); (e.target as any).closest('td').querySelector('.sub').textContent = `agora: ${models.brains[n.slice(8)] ?? '…'}`; } catch (err) { toast(err.message, 'erro'); }
      });
    },
  });
}
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); equipeModal(); }
});

// ---------- painel do funcionário ----------
async function openAgent(id) {
  if (selectedAgent !== id) { voz.parar(); pararMicrofone(true); }
  fecharPainelReuniao();
  selectedAgent = id;
  office.select(id);
  office.focus(id);
  $('#board').classList.add('hidden');
  if (!chatCache[id]) {
    try { chatCache[id] = await api(`/agents/${id}/chat`); } catch (err) { chatCache[id] = []; toast(`Não consegui carregar a conversa: ${err.message}`, 'erro'); }
  }
  renderSidebar();
}
function closeSidebar() {
  voz.parar();
  pararMicrofone(true);
  if (selectedAgent) office.setSpeaking(selectedAgent, false);
  selectedAgent = null;
  office.select(null);
  $('#sidebar').classList.add('hidden');
}

function renderSidebar(soft = false) {
  const a = agent(selectedAgent);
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
          <div class="sub" style="font-size:12px">🏢 ${escape(d?.name)} · ${escape(room(a.roomId)?.name ?? 'Chefia')} · 📍 ${escape(ondeEsta(a))}</div>
          <div class="sub cerebro" style="font-size:12px">🧠 ${modelSelect(a.model ?? '', 'cerebro-agente')} <span title="IA em uso agora">${escape(models.brains[a.id] ?? '…')}</span></div>
        </div>
        <button class="ghost" data-act="edit" title="Editar" aria-label="Editar funcionário">✏️</button>
        <button class="ghost" data-act="close" title="Fechar" aria-label="Fechar painel">✕</button>
      </div>
    </div>
    <div class="tabs">
      <button data-tab="chat" class="${sidebarTab === 'chat' ? 'on' : ''}">💬 Conversa</button>
      <button data-tab="tasks" class="${sidebarTab === 'tasks' ? 'on' : ''}">📋 Tarefas (${state.tasks.filter((t) => t.agentId === a.id).length})</button>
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
          <button type="button" class="mic${mic.on ? ' rec' : ''}" data-act="mic" title="Falar pelo microfone (Ctrl+M)" aria-label="Microfone (Ctrl+M)" aria-pressed="${mic.on}">🎤</button>
          <button class="primary">Enviar</button>
        </form>
        <div class="chat-tools">
          <button type="button" class="ghost sub" data-act="voz" title="Ler as respostas em voz alta">${voz.ligada ? '🔊 Voz ligada' : '🔇 Voz desligada'}</button>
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
      enviarMensagem(a.id, text, false);
    });
    if (!office.fp.on) ta.focus();
  } else {
    sb.innerHTML = head + `
      <div class="panel-body">
        <form class="task-form">
          <label class="f">Nova tarefa para ${escape(a.name)}</label>
          <input name="title" placeholder="Título (ex.: Montar cronograma de provas)" required>
          <textarea name="description" placeholder="Detalhes, contexto, prazos…" style="margin-top:6px"></textarea>
          <div style="display:flex;gap:6px;margin-top:6px"><select name="modo" style="flex:1"><option value="urgente">⚡ Urgente (Claude)</option><option value="normal" selected>Normal</option><option value="prazo">🐢 Com prazo (local, grátis)</option></select><input type="date" name="prazo" style="flex:1"></div>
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
        toast(`Tarefa enviada para ${a.name}${rotuloModo(t)}`);
      } catch (err) { toast(err.message, 'erro'); } finally { btn.disabled = false; btn.textContent = 'Atribuir tarefa'; }
    });
  }
}

async function enviarMensagem(id, text, falado) {
  chatCache[id].push({ role: 'user', content: text, falado });
  pendingChat.add(id);
  renderMsgs();
  let reply = null;
  try {
    reply = (await api(`/agents/${id}/chat`, { method: 'POST', body: { message: text, falado } })).reply;
  } catch (err) {
    toast(`Mensagem não enviada: ${err.message}. O texto voltou para a caixa.`, 'erro');
    // devolve o texto para você tentar de novo
    const ta = selectedAgent === id && $('#sidebar .chat-form textarea');
    if (ta && !ta.value.trim()) ta.value = text;
  }
  pendingChat.delete(id);
  try { chatCache[id] = await api(`/agents/${id}/chat`); } catch { chatCache[id] = chatCache[id].filter((m) => !(m.role === 'user' && m.content === text && !reply)); }
  if (selectedAgent === id) renderMsgs();
  // lê a resposta em voz alta, com a boca mexendo
  if (reply && selectedAgent === id && voz.ligada) {
    voz.falar(agent(id), reply, {
      onStart: () => office.setSpeaking(id, true),
      onEnd: () => office.setSpeaking(id, false),
      onWord: () => office.pulseMouth(id),
    });
  }
}

// ---------- microfone ----------
const mic = { on: false, busy: false, rec: null };
function micUI(status = '') {
  document.querySelectorAll<HTMLElement>('[data-act="mic"]').forEach((b) => { b.setAttribute('aria-pressed', String(mic.on)); b.classList.toggle('rec', mic.on); b.classList.toggle('busy', mic.busy); });
  document.querySelectorAll<HTMLElement>('.mic-status').forEach((st) => { st.textContent = status; });
}
async function iniciarMicrofone() {
  if (mic.on || mic.busy || (!selectedAgent && !reuniaoAberta)) return;
  voz.parar();
  if (selectedAgent) office.setSpeaking(selectedAgent, false);
  mic.rec = new Gravador();
  try {
    await mic.rec.start({ onSilence: () => pararMicrofone() });
  } catch (err) {
    mic.rec = null;
    return toast(`Não consegui usar o microfone: ${err.message}`, 'erro');
  }
  mic.on = true;
  micUI('🔴 Ouvindo… fale e faça uma pausa para enviar');
}
async function pararMicrofone(descartar = false) {
  if (!mic.on) return;
  mic.on = false;
  const id = reuniaoAberta ? 'reuniao' : selectedAgent;
  const audio = await mic.rec.stop();
  mic.rec = null;
  if (descartar || !audio || !id) return micUI('');
  mic.busy = true;
  micUI('✍️ Transcrevendo…');
  try {
    const r = await fetch('/api/transcrever', { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Keita': '1' }, body: audio });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.statusText);
    const texto = (j.texto || '').trim();
    mic.busy = false;
    micUI(texto ? '' : 'Não entendi nada, tente de novo.');
    if (texto && id === 'reuniao' && reuniaoAberta) falarNaReuniao(texto, true);
    else if (texto && selectedAgent === id) enviarMensagem(id, texto, true);
  } catch (err) {
    mic.busy = false;
    micUI('');
    toast(err.message, 'erro');
  }
}
addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'm' && (selectedAgent || reuniaoAberta)) {
    e.preventDefault();
    mic.on ? pararMicrofone() : iniciarMicrofone();
  } else if (e.key === 'Escape' && voz.atual) {
    voz.parar();
  }
});

// ---------- reunião geral ----------
let reuniaoAberta = false, reuniaoEmCurso = false, pensandoId = null, filaVoz = Promise.resolve();
const ORDEM_RANK = { diretora: 0, chefe: 1, braco: 2, agente: 3 };
const reuniaoModo = () => { try { return localStorage.getItem('reuniaoModo') || 'lideres'; } catch { return 'lideres'; } };

/** O 3D acompanha o estado do servidor: reunião ativa = todo mundo na sala. */
function sincronizarReuniao() {
  const ativa = !!state.reuniao?.ativa;
  if (ativa && !reuniaoEmCurso) {
    reuniaoEmCurso = true;
    const ids = [...state.agents].sort((a, b) => (ORDEM_RANK[a.rank] ?? 3) - (ORDEM_RANK[b.rank] ?? 3)).map((a) => a.id);
    office.startMeeting(ids);
  } else if (!ativa && reuniaoEmCurso) {
    reuniaoEmCurso = false;
    office.endMeeting();
    voz.parar();
    filaVoz = Promise.resolve();
  }
  $('.btn-reuniao')?.classList.toggle('ativa', ativa);
  if (reuniaoAberta) renderReuniao(true);
}

async function abrirReuniao() {
  if (!state.reuniao?.ativa) {
    try { await api('/reuniao/iniciar', { method: 'POST' }); } catch (err) { return toast(`Não consegui começar a reunião: ${err.message}`, 'erro'); }
    toast('📣 Todo mundo foi chamado para a sala de reunião');
  }
  closeSidebar();
  $('#board').classList.add('hidden');
  reuniaoAberta = true;
  if (!office.fp.on) office.goToMeeting(false);
  renderReuniao();
}

function fecharPainelReuniao() {
  if (!reuniaoAberta) return;
  reuniaoAberta = false;
  setTimeout(barraReuniao);
  pararMicrofone(true);
  $('#meeting').classList.add('hidden');
}

function eventoReuniao(ev) {
  if (ev.acao === 'pensando') { pensandoId = ev.agentId; office.setThinking(ev.agentId, true); }
  if (ev.acao === 'pronto') { pensandoId = null; office.setThinking(null, false); }
  if (ev.acao === 'fala' && ev.msg.from !== 'ceo') {
    pensandoId = null;
    office.setThinking(null, false);
    const id = ev.msg.from;
    office.speech(id, ev.msg.text.length > 90 ? ev.msg.text.slice(0, 90) + '…' : ev.msg.text, 8);
    if (voz.ligada) {
      filaVoz = filaVoz.then(() => (state.reuniao?.ativa ? voz.falar(agent(id) ?? { id, name: '' }, ev.msg.text, {
        onStart: () => office.setSpeaking(id, true),
        onEnd: () => office.setSpeaking(id, false),
        onWord: () => office.pulseMouth(id),
      }) : null));
    }
  }
  if (ev.acao === 'fim') fecharPainelReuniao();
  if (reuniaoAberta) renderReuniao(true);
}

async function falarNaReuniao(texto, falado = false) {
  try {
    await api('/reuniao/falar', { method: 'POST', body: { texto, falado, modo: reuniaoModo() } });
  } catch (err) {
    toast(err.message, 'erro');
  }
}

function renderReuniao(soft = false) {
  const el = $('#meeting');
  el.classList.remove('hidden');
  const r = state.reuniao ?? { mensagens: [] };
  const dono = state.settings.ownerName || 'CEO';
  const msgs = r.mensagens.map((m) => {
    if (m.from === 'ceo') return `<div class="msg user">${m.falado ? '🎤 ' : ''}${escape(m.text)}</div>`;
    const a = agent(m.from), d = a && dept(a.departmentId);
    return `<div class="msg assistant"><div class="quem" style="color:${d?.color ?? '#475569'}">${escape(a?.name ?? 'Alguém')} <span>${escape(a?.role ?? '')}</span></div>${escape(m.text)}</div>`;
  }).join('') + (pensandoId ? `<div class="msg assistant typing">${escape(agent(pensandoId)?.name ?? '')} está pensando…</div>` : '');
  const vazia = `<div class="sub" style="padding:6px 2px">Você é o CEO, ${escape(dono)}. Fale com a empresa toda: dê avisos, peça opiniões ou chame alguém pelo nome. Quem responde depende da opção lá embaixo.</div>`;
  if (soft && el.dataset.built) {
    const box = $('.msgs', el);
    const fim = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.innerHTML = msgs || vazia;
    if (fim) box.scrollTop = box.scrollHeight;
    $('.presentes', el).textContent = `${state.agents.length} presentes`;
    return;
  }
  el.dataset.built = '1';
  const modo = reuniaoModo();
  el.innerHTML = `
    <div class="panel-head">
      <div class="row"><h2>📣 Reunião geral</h2><button class="ghost" data-mt="fechar" title="Esconder o painel (a reunião continua)">✕</button></div>
      <div class="sub"><span class="presentes">${state.agents.length} presentes</span> · você fala como CEO</div>
      <div class="row" style="margin-top:8px;gap:6px">
        <button data-mt="ver">🎥 Ver a sala</button>
        <button data-mt="palco">🚶 Subir no palco (1ª pessoa)</button>
      </div>
    </div>
    <div class="panel-body"><div class="msgs">${msgs || vazia}</div></div>
    <div class="panel-foot">
      <form class="chat-form">
        <textarea placeholder="Fale com a empresa… (Enter envia · Ctrl+M microfone)"></textarea>
        <button type="button" class="mic${mic.on ? ' rec' : ''}" data-act="mic" title="Falar pelo microfone (Ctrl+M)" aria-label="Microfone (Ctrl+M)" aria-pressed="${mic.on}">🎤</button>
        <button class="primary">Falar</button>
      </form>
      <div class="chat-tools">
        <select data-mt="modo" title="Quem responde">
          <option value="lideres"${modo === 'lideres' ? ' selected' : ''}>Respondem: diretoria e chefes</option>
          <option value="todos"${modo === 'todos' ? ' selected' : ''}>Respondem: todos</option>
          <option value="ninguem"${modo === 'ninguem' ? ' selected' : ''}>Só comunicar (ninguém responde)</option>
        </select>
        <button type="button" class="ghost sub" data-act="voz" aria-label="Ler respostas em voz alta" aria-pressed="${voz.ligada}">${voz.ligada ? '🔊' : '🔇'}</button>
        <span class="mic-status sub"></span>
        <button type="button" class="danger" data-mt="encerrar">Encerrar</button>
      </div>
      <div class="sub" style="font-size:11px;margin-top:4px">Dica: diga o nome de alguém (ex.: "Marina, o que acha?") para só essa pessoa responder.</div>
    </div>`;
  const box = $('.msgs', el);
  box.scrollTop = box.scrollHeight;
  const ta = $('textarea', el), form = $('form', el);
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const texto = ta.value.trim();
    if (!texto) return;
    ta.value = '';
    falarNaReuniao(texto, false);
  });
  if (!office.fp.on) ta.focus();
}

$('#meeting').addEventListener('change', (e) => {
  if ((e.target as any).dataset.mt === 'modo') try { localStorage.setItem('reuniaoModo', (e.target as any).value); } catch {}
});
$('#meeting').addEventListener('click', async (e) => {
  const mt = (e.target as any).closest('[data-mt]')?.dataset.mt;
  const act = (e.target as any).closest('[data-act]')?.dataset.act;
  if (act === 'mic') return mic.on ? pararMicrofone() : iniciarMicrofone();
  if (act === 'voz') { voz.ligada = !voz.ligada; (e.target as any).closest('[data-act]').textContent = voz.ligada ? '🔊' : '🔇'; return; }
  if (mt === 'fechar') fecharPainelReuniao();
  if (mt === 'ver') office.goToMeeting(false);
  if (mt === 'palco') office.goToMeeting(true);
  if (mt === 'encerrar') {
    if (!confirm('Encerrar a reunião? Todo mundo volta para a sua mesa (o que foi dito fica guardado como ata).')) return;
    try { await api('/reuniao/encerrar', { method: 'POST' }); } catch (err) { return toast(`Não consegui encerrar: ${err.message}`, 'erro'); }
    fecharPainelReuniao();
    toast('Reunião encerrada. Todos voltando ao trabalho.');
  }
});

$('#sidebar').addEventListener('click', async (e) => {
  const tab = (e.target as any).closest('.tabs [data-tab]')?.dataset.tab;
  if (tab) { sidebarTab = tab; renderSidebar(); return; }
  const act = (e.target as any).closest('[data-act]')?.dataset.act;
  if (act === 'mic') return mic.on ? pararMicrofone() : iniciarMicrofone();
  if (act === 'voz') {
    voz.ligada = !voz.ligada;
    if (!voz.ligada && selectedAgent) office.setSpeaking(selectedAgent, false);
    (e.target as any).closest('[data-act]').textContent = voz.ligada ? '🔊 Voz ligada' : '🔇 Voz desligada';
    return;
  }
  if (act === 'close') closeSidebar();
  if (act === 'equipe') equipeModal();
  if (act === 'edit') agentModal(agent(selectedAgent));
  if (act === 'clear-chat' && confirm('Apagar o histórico desta conversa?')) {
    await api(`/agents/${selectedAgent}/chat`, { method: 'DELETE' });
    chatCache[selectedAgent] = [];
    renderMsgs();
  }
  const task = (e.target as any).closest('[data-task]')?.dataset.task;
  if (task) taskModal(task);
});

function renderMsgs() {
  const box = $('#sidebar .msgs');
  if (!box) return;
  const a = agent(selectedAgent);
  const msgs = chatCache[selectedAgent] ?? [];
  box.innerHTML = (msgs.length ? '' : `<div class="sub">Diga oi para ${escape(a.name)}! Peça ajuda, ideias, ou que ele(a) crie tarefas para a equipe.</div>`) +
    msgs.map((m) => `<div class="msg ${m.role}${m.error ? ' erro' : ''}">${m.falado ? '🎤 ' : ''}${m.role === 'assistant' ? md(m.content) : escape(m.content)}</div>`).join('') +
    (pendingChat.has(selectedAgent) ? `<div class="msg assistant typing">${escape(a.name)} está pensando…</div>` : '');
  box.parentElement.scrollTop = 1e9;
}

function taskList(agentId) {
  const ts = state.tasks.filter((t) => !agentId || t.agentId === agentId).sort((x, y) => y.createdAt - x.createdAt);
  if (!ts.length) return '<div class="sub">Nenhuma tarefa ainda.</div>';
  return ts.map(taskCard).join('');
}
function taskCard(t) {
  const a = agent(t.agentId);
  const by = t.createdBy === 'dono' ? '' : ` · pedido por ${escape(agent(t.createdBy)?.name ?? '?')}`;
  return `<div class="task" data-task="${t.id}">
    <div class="t">${escape(t.title)}</div>
    <div class="m"><span class="chip st-${t.status}">${STATUS[t.status]}</span> ${escape(a?.name ?? '—')}${by} · ${ago(t.updatedAt)}${t.files?.length ? ' · 📄' : ''}</div>
  </div>`;
}

// ---------- quadro de tarefas ----------
function toggleBoard() {
  const b = $('#board');
  b.classList.toggle('hidden');
  if (!b.classList.contains('hidden')) { closeSidebar(); renderBoard(); }
}
function renderBoard() {
  const cols = [
    ['Pendentes', ['pendente']],
    ['Em andamento', ['em_andamento']],
    ['Aguardando colega', ['aguardando']],
    ['Concluídas / outras', ['concluida', 'erro', 'interrompida']],
  ];
  const sorted = [...state.tasks].sort((x, y) => y.updatedAt - x.updatedAt);
  $('#board').innerHTML = `
    <div class="panel-head"><div class="row">
      <h2>📋 Quadro de tarefas</h2>
      <button data-act="new-task" class="primary">＋ Nova tarefa</button>
      <button data-act="clear-done">Limpar concluídas</button>
      <button class="ghost" data-act="close">✕</button>
    </div></div>
    <div class="columns">${cols.map(([name, sts]) => {
      const ts = sorted.filter((t) => sts.includes(t.status));
      return `<div class="col"><h3>${name}<span class="sub">${ts.length}</span></h3>${ts.map(taskCard).join('')}</div>`;
    }).join('')}</div>`;
}
$('#board').addEventListener('click', async (e) => {
  const act = (e.target as any).closest('[data-act]')?.dataset.act;
  if (act === 'close') $('#board').classList.add('hidden');
  if (act === 'clear-done') {
    const n = state.tasks.filter((t) => t.status === 'concluida').length;
    if (!n) return toast('Não há tarefas concluídas para limpar');
    if (!confirm(`Apagar ${n} tarefa(s) concluída(s)? As entregas em arquivo continuam.`)) return;
    try { const r = await api('/tasks/clear-done', { method: 'POST' }); toast(`${r.removidas ?? n} tarefa(s) removida(s)`); } catch (err) { toast(err.message, 'erro'); }
  }
  if (act === 'new-task') newTaskModal();
  const task = (e.target as any).closest('[data-task]')?.dataset.task;
  if (task) taskModal(task);
});

// ---------- modais ----------
interface OpcoesModal {
  title: string;
  body: string;
  foot?: string;
  wide?: boolean;
  onSubmit?: (dados: FormData, action?: string) => unknown;
  onOpen?: (form: HTMLFormElement, close: () => void) => void;
}

function modal({ title, body, foot = '', wide = false, onSubmit, onOpen }: OpcoesModal) {
  const root = $('#modal-root');
  const antes = document.activeElement;
  root.innerHTML = `<div class="modal-back"><form class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-titulo">
    <div class="modal-head"><h2 id="modal-titulo">${title}</h2><button type="button" class="ghost" data-close aria-label="Fechar">✕</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
  </form></div>`;
  const back = $('.modal-back', root), form = $('form', root);
  const close = () => { root.innerHTML = ''; if (antes?.isConnected) (antes as HTMLElement).focus?.(); };
  // Tab fica dentro do modal
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab') return;
    const focaveis = [...form.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.disabled && el.offsetParent);
    if (!focaveis.length) return;
    const [primeiro, ultimo] = [focaveis[0], focaveis.at(-1)];
    if (e.shiftKey && document.activeElement === primeiro) { e.preventDefault(); ultimo.focus(); } else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primeiro.focus(); }
  });
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  $('[data-close]', root).addEventListener('click', close);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    // trava os botões enquanto envia (evita tarefa ou contratação em dobro)
    const botoes = [...form.querySelectorAll('button[type=submit], .modal-foot button:not([type=button])')];
    const quem = e.submitter, texto = quem?.textContent;
    botoes.forEach((b) => (b.disabled = true));
    if (quem) quem.textContent = 'Enviando…';
    try { await onSubmit?.(new FormData(form), quem?.value); close(); } catch (err) {
      if (err.message !== 'Exclusão cancelada') toast(err.message, 'erro');
      botoes.forEach((b) => (b.disabled = false));
      if (quem) quem.textContent = texto;
    }
  });
  onOpen?.(form, close);
  $('input, textarea', form)?.focus();
  return close;
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#modal-root').innerHTML = ''; });

const colorPicker = (current) => `<div class="colors">${COLORS.map((c) =>
  `<label><input type="radio" name="color" value="${c}" aria-label="Cor ${c}" ${c === current ? 'checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div>`;

// Grupo = edifício do campus. O Central tem andares fixos: só a Diretoria fica nele.
function grupoOptions(d) {
  const atual = d?.grupo ?? '';
  const grupos = (state.grupos ?? []).filter((g) => g.id !== 'central' || d?.id === 'dep_diretoria');
  return `<option value="">Sem grupo (edifício de expansão)</option>` + grupos
    .map((g) => `<option value="${escape(g.id)}" ${g.id === atual ? 'selected' : ''}>${escape(g.nome)}</option>`).join('');
}

function deptModal(d?) {
  const color = d?.color ?? COLORS[state.departments.length % COLORS.length];
  modal({
    title: d ? `Departamento: ${escape(d.name)}` : 'Novo departamento',
    body: `
      <label class="f">Nome</label><input name="name" value="${escape(d?.name)}" required maxlength="60" placeholder="Ex.: Finanças pessoais">
      <label class="f">Do que esse departamento cuida?</label>
      <textarea name="description" placeholder="Os agentes usam isso para entender a missão do departamento">${escape(d?.description)}</textarea>
      <label class="f">Cor</label>${colorPicker(color)}
      <label class="f">Edifício (grupo)</label><select name="grupo">${grupoOptions(d)}</select>
      <div class="sub">Cada edifício tem até 3 andares; se o do grupo estiver cheio, abre um edifício novo.</div>
      ${d ? `<label class="f">Salas</label>
        ${state.rooms.filter((r) => r.departmentId === d.id).map((r) => `<div class="deptrow"><b>${escape(r.name)}</b>
          <span class="sub">${state.agents.filter((a) => a.roomId === r.id).map((a) => escape(a.name)).join(', ') || 'vazia'}</span>
          <button type="button" data-room="${r.id}">Editar</button></div>`).join('') || '<div class="sub">Nenhuma sala ainda.</div>'}
        <label class="f">Equipe</label><div class="sub">${state.agents.filter((a) => a.departmentId === d.id).map((a) => `${RANKS[a.rank]?.split(' ')[0] ?? ''} ${escape(a.name)}`).join(', ') || 'Ninguém ainda'}</div>` : ''}`,
    foot: `${d ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Excluir</button><button type="submit" value="room" formnovalidate>＋ Sala</button><button type="submit" value="hire">＋ Contratar aqui</button>' : ''}<button class="primary" value="save">Salvar</button>`,
    onOpen: (form) => form.addEventListener('click', (e) => {
      const r = (e.target as any).closest('[data-room]')?.dataset.room;
      if (r) roomModal(room(r));
    }),
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        if (!confirm(`Excluir "${d.name}" e todos os funcionários dele?`)) throw new Error('Cancelado');
        return api(`/departments/${d.id}`, { method: 'DELETE' });
      }
      if (action === 'room') return setTimeout(() => roomModal(null, d.id), 50);
      const body = { name: f.get('name'), description: f.get('description'), color: f.get('color') || color, grupo: f.get('grupo') || null };
      const saved = d ? await api(`/departments/${d.id}`, { method: 'PATCH', body }) : await api('/departments', { method: 'POST', body });
      if (action === 'hire' || !d) setTimeout(() => agentModal(null, saved.id), 50);
    },
  });
}

function roomModal(r, presetDept?) {
  const dep = r?.departmentId ?? presetDept ?? state.departments[0]?.id;
  modal({
    title: r ? `Sala: ${escape(r.name)}` : `Nova sala em ${escape(dept(dep)?.name)}`,
    body: `
      <label class="f">Nome</label><input name="name" value="${escape(r?.name)}" required placeholder="Ex.: Cálculo II, Projeto X">
      <label class="f">Foco da sala</label>
      <textarea name="description" placeholder="O que essa sala faz? Os agentes usam isso para entender o trabalho.">${escape(r?.description)}</textarea>
      ${r ? `<label class="f">Quem trabalha aqui</label><div class="sub">${state.agents.filter((a) => a.roomId === r.id).map((a) => escape(a.name)).join(', ') || 'Ninguém ainda'}</div>` : ''}`,
    foot: `${r ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Excluir sala</button>' : ''}<button type="submit" value="hire">＋ Contratar para a sala</button><button class="primary" value="save">Salvar</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        if (!confirm(`Excluir a sala "${r.name}"? Quem trabalha nela volta para a Chefia.`)) throw new Error('Cancelado');
        return api(`/rooms/${r.id}`, { method: 'DELETE' });
      }
      const body = { name: f.get('name'), description: f.get('description'), departmentId: dep };
      const saved = r ? await api(`/rooms/${r.id}`, { method: 'PATCH', body }) : await api('/rooms', { method: 'POST', body });
      if (action === 'hire') setTimeout(() => agentModal(null, dep, saved.id), 50);
    },
  });
}

function roomOptions(depId, current) {
  return `<option value="">Chefia (sem sala)</option>` + state.rooms.filter((r) => r.departmentId === depId)
    .map((r) => `<option value="${r.id}" ${r.id === current ? 'selected' : ''}>${escape(r.name)}</option>`).join('');
}

function agentModal(a?, presetDept?, presetRoom?) {
  if (!state.departments.length) return deptModal();
  const dep = a?.departmentId ?? presetDept ?? state.departments[0].id;
  modal({
    title: a ? `Editar ${escape(a.name)}` : 'Contratar funcionário (agente de IA)',
    body: `
      <label class="f">Nome</label><input name="name" value="${escape(a?.name)}" required placeholder="Ex.: Nina">
      <label class="f">Cargo</label><input name="role" value="${escape(a?.role)}" required placeholder="Ex.: Planejadora financeira">
      <label class="f">Departamento</label>
      <select name="departmentId">${state.departments.map((d) => `<option value="${d.id}" ${d.id === dep ? 'selected' : ''}>${escape(d.name)}</option>`).join('')}</select>
      <div class="two">
        <div><label class="f">Nível</label>
          <select name="rank">${Object.entries(RANKS).map(([k, v]) => `<option value="${k}" ${k === (a?.rank ?? (presetRoom ? 'agente' : 'agente')) ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
        <div><label class="f">Sala</label><select name="roomId">${roomOptions(dep, a?.roomId ?? presetRoom)}</select></div>
      </div>
      <label class="f">Personalidade e jeito de trabalhar</label>
      <textarea name="personality" placeholder="Ex.: Calma, detalhista, sempre propõe 3 opções e recomenda uma.">${escape(a?.personality)}</textarea>
      <label class="f">Cérebro (qual IA esse funcionário usa)</label>${modelSelect(a?.model ?? '')}
      <label class="f">Tempo mínimo para pensar nas tarefas (segundos)</label>
      <input type="number" name="pensarMin" min="0" max="600" step="10" value="${Number(a?.pensarMin) || 0}">
      <div class="sub" style="margin-top:4px;font-size:12px">0 = responde assim que terminar. Com tempo, o funcionário revisa o próprio rascunho (até 2 vezes) e só entrega depois do mínimo. Gasta mais da cota do cérebro dele.</div>
      <div class="sub" style="margin-top:4px;font-size:12px">Automático: Diretora e chefes usam o Claude Pro, braços direitos usam o Gemini e agentes usam a IA local (com plano B se algum estiver fora).</div>`,
    onOpen: (form) => form.departmentId.addEventListener('change', () => { form.roomId.innerHTML = roomOptions(form.departmentId.value, null); }),
    foot: `${a ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Demitir</button>' : ''}<button class="primary" value="save">${a ? 'Salvar' : 'Contratar'}</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        if (!confirm(`Demitir ${a.name}?`)) throw new Error('Cancelado');
        await api(`/agents/${a.id}`, { method: 'DELETE' });
        return closeSidebar();
      }
      const body = Object.fromEntries(f);
      if (a) { await api(`/agents/${a.id}`, { method: 'PATCH', body }); await loadModels(); render(); }
      else {
        const novo = await api('/agents', { method: 'POST', body });
        toast(`🎉 ${novo.name} foi contratado(a)!`);
        setTimeout(() => openAgent(novo.id), 600);
      }
    },
  });
}

function newTaskModal() {
  modal({
    title: 'Nova tarefa',
    body: `
      <label class="f">Para quem?</label>
      <select name="agentId">${state.departments.map((d) => `<optgroup label="${escape(d.name)}">${state.agents.filter((a) => a.departmentId === d.id)
        .map((a) => `<option value="${a.id}">${escape(a.name)} — ${escape(a.role)}</option>`).join('')}</optgroup>`).join('')}</select>
      <label class="f">Título</label><input name="title" required>
      <label class="f">Detalhes</label><textarea name="description"></textarea>
      <label class="f">Urgência</label>
      <select name="modo"><option value="urgente">⚡ Urgente: Claude, rápido (gasta cota)</option><option value="normal" selected>Normal: cérebro do cargo</option><option value="prazo">🐢 Tem prazo: IA local, sem custo (uma por vez)</option></select>
      <label class="f">Prazo (opcional)</label><input type="date" name="prazo">
      <label class="f">Qual IA faz</label>${modelSelect('', 'model', 'Automática (pela urgência e pelo cargo)')}
      <div class="sub" style="margin-top:8px">Dica: tarefas amplas vão para a Isadora (Diretoria). Ela aciona os chefes, que passam para os braços direitos e para as salas.</div>`,
    foot: '<button class="primary">Atribuir</button>',
    onSubmit: async (f) => {
      const t = await api('/tasks', { method: 'POST', body: Object.fromEntries(f) });
      toast(`Tarefa enviada para ${agent(t.agentId)?.name ?? '?'}${rotuloModo(t)}`);
    },
  });
}

let tarefaAberta = null; // { id, updatedAt } do detalhe aberto
function atualizarTarefaAberta() {
  if (!tarefaAberta || !document.querySelector('#modal-root .modal[data-tarefa]')) return (tarefaAberta = null);
  const t = state.tasks.find((x) => x.id === tarefaAberta.id);
  const ocupado = document.activeElement?.closest?.('#modal-root') && ['SELECT', 'INPUT', 'TEXTAREA'].includes((document.activeElement as HTMLElement).tagName);
  if (t && t.updatedAt !== tarefaAberta.updatedAt && !ocupado) taskModal(t.id, true);
}
const textoDoStatus = (t) => ({
  pendente: '⏳ Na fila, ainda não começou.',
  em_andamento: `⚙️ Trabalhando nisso… (última ação ${ago(t.log.at(-1)?.at ?? t.updatedAt)})`,
  aguardando: '🤝 Esperando um colega terminar a parte dele.',
  erro: '❌ Falhou: veja o motivo na linha do tempo e use "Tentar de novo".',
  interrompida: '⏸️ Interrompida (o app foi fechado no meio). Use "Tentar de novo".',
}[t.status] ?? 'Sem resultado.');
async function taskModal(id, atualizando = false) {
  let t;
  try { t = await api(`/tasks/${id}`); } catch (err) { if (!atualizando) toast(`Não consegui abrir a tarefa: ${err.message}`, 'erro'); return; }
  tarefaAberta = { id, updatedAt: t.updatedAt };
  const a = agent(t.agentId);
  modal({
    title: escape(t.title),
    wide: true,
    body: `
      <div class="sub" style="margin:8px 0"><span class="chip st-${t.status}">${STATUS[t.status]}</span> · ${escape(a?.name ?? '—')} (${escape(a?.role ?? '')}) · criada ${ago(t.createdAt)}</div>
      ${t.description ? `<p style="white-space:pre-wrap">${escape(t.description)}</p>` : ''}
      ${t.parentId ? `<p class="sub">↳ Parte de outra tarefa. <a href="#" data-goto="${t.parentId}">Ver tarefa principal</a></p>` : ''}
      ${t.subtasks.length ? `<h3 style="font-size:14px">Colaborações</h3>${t.subtasks.map(taskCard).join('')}` : ''}
      ${t.files?.length ? `<h3 style="font-size:14px">Entregas</h3>${t.files.map((f) => `<button type="button" data-file="${escape(f)}">📄 ${escape(f)}</button> `).join('')}` : ''}
      <h3 style="font-size:14px">Resultado</h3>
      <div class="md">${t.result ? md(t.result) : `<span class="sub">${textoDoStatus(t)}</span>`}</div>
      ${['erro', 'interrompida'].includes(t.status) ? `<h3 style="font-size:14px">Tentar de novo com</h3>
        <div style="display:flex;gap:6px"><select name="agentId" style="flex:1">${state.agents.map((x) => `<option value="${x.id}" ${x.id === t.agentId ? 'selected' : ''}>${escape(x.name)} — ${escape(x.role)}</option>`).join('')}</select>
        <div style="flex:1">${modelSelect(t.model ?? '', 'model', 'IA: automática')}</div></div>` : ''}
      <div class="sub">🧠 ${t.model ? `IA escolhida: ${escape(t.model)}` : 'IA automática'}${t.modo && t.modo !== 'normal' ? ` · ${t.modo === 'urgente' ? '⚡ urgente' : '🐢 com prazo'}` : ''}${t.prazo ? ` · prazo ${new Date(t.prazo).toLocaleDateString('pt-BR')}` : ''}</div>
      <h3 style="font-size:14px">Linha do tempo</h3>
      <div class="log">${t.log.map((l) => `<div>${new Date(l.at).toLocaleTimeString('pt-BR')} — ${escape(l.text)}</div>`).join('')}</div>`,
    foot: `<button type="submit" value="delete" class="danger" style="margin-right:auto">Excluir</button>
      ${['erro', 'interrompida'].includes(t.status) ? '<button type="submit" value="retry">Tentar de novo</button>' : ''}
      <button type="submit" value="ok" class="primary">Fechar</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        if (!confirm(`Excluir a tarefa "${t.title}"${t.subtasks.length ? ` e as ${t.subtasks.length} colaborações dela` : ''}?`)) throw new Error('Exclusão cancelada');
        await api(`/tasks/${id}`, { method: 'DELETE' });
        toast('Tarefa excluída');
      }
      if (action === 'retry') await api(`/tasks/${id}/retry`, { method: 'POST', body: { agentId: f.get('agentId') || undefined, model: f.get('model') ?? undefined } });
    },
    onOpen: (form) => (form.dataset.tarefa = id) && form.addEventListener('click', (e) => {
      const sub = (e.target as any).closest('[data-task]')?.dataset.task || (e.target as any).closest('[data-goto]')?.dataset.goto;
      if (sub) { e.preventDefault(); taskModal(sub); }
      const file = (e.target as any).closest('[data-file]')?.dataset.file;
      if (file) entregasModal(file);
    }),
  });
}

async function entregasModal(open?) {
  let files;
  try { files = await api('/entregas'); } catch (err) { return toast(`Não consegui listar as entregas: ${err.message}`, 'erro'); }
  modal({
    title: '📄 Entregas da equipe',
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

function settingsModal() {
  modal({
    title: '⚙️ Configurações da empresa',
    body: `
      <label class="f">Como os agentes devem te chamar?</label><input name="ownerName" value="${escape(state.settings.ownerName)}">
      <label class="f">Contexto sobre você (todos os agentes leem isso)</label>
      <textarea name="context" style="min-height:120px">${escape(state.settings.context)}</textarea>
      <label class="f">Cofre do Obsidian (pasta)</label><input name="obsidianVault" value="${escape(state.settings.obsidianVault)}" placeholder="C:\\Users\\voce\\Documents\\obsidian">
      <label class="f">Cérebro padrão dos funcionários em "Automático"</label>
      ${modelSelect(state.settings.defaultModel ?? '').replace('name="model"', 'name="defaultModel"')}
      <label class="f">Departamentos</label>
      ${state.departments.map((d) => `<div class="deptrow"><span class="sw" style="background:${d.color}"></span><b>${escape(d.name)}</b>
        <span class="sub">${state.rooms.filter((r) => r.departmentId === d.id).length} salas · ${state.agents.filter((a) => a.departmentId === d.id).length} func.</span>
        <button type="button" data-dep="${d.id}">Editar</button></div>`).join('')}
      <p class="sub">IA local (Ollama): ${models.providers.ollama.online ? 'ligada' : 'desligada'} · Gemini: ${models.providers.gemini.configured ? 'configurado' : 'sem chave (GEMINI_API_KEY no .env)'} · Claude Pro: ${models.providers.claude?.available ? 'instalado' : 'não instalado (rode instalar-claude.bat)'} · Copilot: ${models.providers.copilot?.available ? 'instalado' : 'não instalado'} · Gemini (agy): ${models.providers.agy?.available ? 'instalado' : 'não instalado'}</p>`,
    foot: '<button class="primary">Salvar</button>',
    onSubmit: async (f) => { await api('/settings', { method: 'PATCH', body: Object.fromEntries(f) }); await loadModels(); },
    onOpen: (form) => form.addEventListener('click', (e) => {
      const d = (e.target as any).closest('[data-dep]')?.dataset.dep;
      if (d) deptModal(dept(d));
    }),
  });
}

// ---------- utilidades ----------
function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.setAttribute('role', kind === 'erro' ? 'alert' : 'status');
  el.textContent = text;
  // erro fica mais tempo e pode ser fechado
  if (kind === 'erro') {
    const x = document.createElement('button');
    x.type = 'button'; x.className = 'toast-x'; x.textContent = '✕'; x.setAttribute('aria-label', 'Fechar aviso');
    x.addEventListener('click', () => el.remove());
    el.append(x);
  }
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'erro' ? 12000 : 5000);
}
const rotuloModo = (t) => (t?.modo === 'prazo' ? ' · 🐢 fila da IA local (sem custo)' : t?.modo === 'urgente' ? ' · ⚡ urgente' : '');

/** Aviso fixo quando o servidor some (ou não abriu). */
function semConexao(on, msg = '⚠️ Sem conexão com o servidor, tentando reconectar…', comBotao = false) {
  let el = $('#sem-conexao');
  if (!on) return el?.remove();
  if (!el) { el = document.createElement('div'); el.id = 'sem-conexao'; el.setAttribute('role', 'alert'); document.body.append(el); }
  el.innerHTML = `${escape(msg)}${comBotao ? ' <button type="button" onclick="location.reload()">Tentar de novo</button>' : ''}`;
}

// prazo de 2 dias ou mais com urgência "Normal": avisa que vai para a IA local
document.addEventListener('input', (e) => {
  const f = (e.target as any).form;
  if (!f || !['prazo', 'modo'].includes((e.target as any).name) || !f.querySelector('[name=prazo]')) return;
  const prazo = f.querySelector('[name=prazo]').value, modo = f.querySelector('[name=modo]')?.value;
  const dias = prazo ? (Date.parse(`${prazo}T23:59`) - Date.now()) / 86400000 : 0;
  let dica = f.querySelector('.dica-prazo');
  if (!dica) { dica = document.createElement('div'); dica.className = 'sub dica-prazo'; f.querySelector('[name=prazo]').insertAdjacentElement('afterend', dica); }
  dica.textContent = modo === 'normal' && dias >= 2 ? '🐢 Com esse prazo, a tarefa vai para a IA local (sem custo, mais lenta). Marque "Urgente" se precisar logo.' : '';
});

// reunião rodando com o painel fechado: barra para voltar ou encerrar
function barraReuniao() {
  const mostrar = !!state?.reuniao?.ativa && !reuniaoAberta;
  let el = $('#reuniao-barra');
  if (!mostrar) return el?.remove();
  if (!el) {
    el = document.createElement('div');
    el.id = 'reuniao-barra';
    el.innerHTML = '📣 Reunião em andamento <button type="button" data-rb="voltar">Voltar</button> <button type="button" data-rb="encerrar" class="danger">Encerrar</button>';
    el.addEventListener('click', async (e) => {
      const b = (e.target as any).closest('[data-rb]')?.dataset.rb;
      if (b === 'voltar') abrirReuniao();
      if (b === 'encerrar' && confirm('Encerrar a reunião? Todo mundo volta para a sua mesa.')) {
        try { await api('/reuniao/encerrar', { method: 'POST' }); toast('Reunião encerrada.'); } catch (err) { toast(err.message, 'erro'); }
      }
    });
    document.body.append(el);
  }
}

/** Markdown simples (títulos, listas, tabelas, negrito, código). */
function md(src = '') {
  const blocks = [];
  let s = escape(src).replace(/```[\w-]*\n?([\s\S]*?)```/g, (_, code) => `\u0000${blocks.push(code) - 1}\u0000`);
  const inline = (t) => t
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  const out = [];
  let list = null;
  // divide a linha da tabela em células, sem quebrar o que está entre crases
  const cells = (l) => {
    const t = l.trim().replace(/^\|/, '').replace(/\|$/, '');
    const r = []; let cur = '', cod = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (c === '`') cod = !cod;
      if (c === '\\' && t[i + 1] === '|') { cur += '|'; i++; continue; }
      if (c === '|' && !cod) { r.push(cur.trim()); cur = ''; } else cur += c;
    }
    r.push(cur.trim());
    return r;
  };
  const lines = s.split('\n');
  for (let n = 0; n < lines.length; n++) {
    const line = lines[n];
    if (/^\s*\|/.test(line)) {
      if (list) { out.push(`</${list}>`); list = null; }
      const rows = [line];
      // junta as linhas da tabela, mesmo com linhas em branco entre elas
      for (let k = n + 1; k < lines.length; k++) {
        if (/^\s*\|/.test(lines[k])) { rows.push(lines[k]); n = k; } else if (!lines[k].trim()) continue; else break;
      }
      const sep = rows.length > 1 && /^[\s|:-]+$/.test(rows[1]) && rows[1].includes('-');
      const head = sep ? cells(rows[0]) : null;
      const body = rows.slice(sep ? 2 : 0).map(cells);
      out.push(`<div class="tabela"><table>${head ? `<thead><tr>${head.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead>` : ''}<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`);
      continue;
    }
    const h = line.match(/^(#{1,3})\s+(.*)/);
    const li = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)/);
    const ordered = /^\s*\d+\./.test(line);
    if (li) {
      const tag = ordered ? 'ol' : 'ul';
      if (list !== tag) { if (list) out.push(`</${list}>`); out.push(`<${tag}>`); list = tag; }
      out.push(`<li>${inline(li[1])}</li>`);
      continue;
    }
    if (list) { out.push(`</${list}>`); list = null; }
    if (h) out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
    else if (line.trim()) out.push(`<p>${inline(line)}</p>`);
  }
  if (list) out.push(`</${list}>`);
  return out.join('').replace(/<p>\u0000(\d+)\u0000<\/p>|\u0000(\d+)\u0000/g, (_, a, b) => `<pre><code>${blocks[a ?? b]}</code></pre>`);
}

init().catch((e) => semConexao(true, `Não consegui falar com o servidor (${e.message}).`, true));

// troca a IA do funcionário direto no cabeçalho do painel
$('#sidebar').addEventListener('change', async (e) => {
  if ((e.target as any).name !== 'cerebro-agente' || !selectedAgent) return;
  try { await trocarCerebro(selectedAgent, (e.target as any).value); renderSidebar(true); } catch (err) { toast(err.message, 'erro'); }
});

// ---------- cotas: barra de uso de cada IA ----------
$('#mode-badge').style.cursor = 'pointer';
$('#mode-badge').addEventListener('click', () => cotasModal());
async function cotasModal() {
  const quando = (t) => {
    const m = Math.max(0, Math.round((t - Date.now()) / 60000));
    return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.round((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}min` : `${m} min`;
  };
  const cor = (p) => (p >= 90 ? '#ef4444' : p >= 70 ? '#f59e0b' : '#22c55e');
  const icone = { claude: '🟠', copilot: '🐙', agy: '✨' };
  const desenhar = (dados) => dados.cotas.map((c) => `<div class="cota">
      <div class="cota-head"><b>${icone[c.id] ?? ''} ${escape(c.nome)}</b> <span class="chip">${c.estado === 'ok' ? '🟢 conectado' : c.estado === 'sem_cota' ? '🟡 sem cota' : '⚫ desligado'}</span></div>
      ${c.janelas.map((j) => `<div class="cota-linha">
        <div class="cota-rot"><span>${escape(j.nome)}</span><span>${j.pct == null ? '—' : `${j.pct}%`}</span></div>
        <div class="cota-barra"><div style="width:${j.pct ?? 0}%;background:${cor(j.pct ?? 0)}"></div></div>
        <div class="sub">${escape(j.fonte)} · ${j.pedidos} pedido(s)${j.tokens ? ` · ${j.tokens.toLocaleString('pt-BR')} tokens` : ''}${j.volta ? ` · volta em ${quando(j.volta)}` : ''}</div>
        ${j.fonte.startsWith('informado') ? '' : `<label class="sub">Orçamento (pedidos por ${escape(j.nome.toLowerCase())}): <input type="number" min="1" name="orc:${c.id}:${j.tipo}" value="${j.limite ?? ''}" placeholder="ex.: 200" style="width:90px"></label>`}
      </div>`).join('')}
    </div>`).join('');
  const dados = await api('/cotas');
  modal({
    title: '📊 Cotas das IAs',
    wide: true,
    body: `<div class="sub" style="margin-bottom:8px">O Claude informa a porcentagem real (janela de 5 horas e semanal) quando responde. Copilot e Antigravity não informam: a barra usa os pedidos que o app fez contra um orçamento que você define. Quando um provedor avisa que a cota acabou, a barra fica cheia até a hora de volta.</div>
      <div class="cotas">${desenhar(dados)}</div>`,
    foot: '<button type="submit" value="salvar" class="primary">Salvar orçamentos</button>',
    onOpen: (form) => {
      const timer = setInterval(async () => {
        if (!document.body.contains(form)) return clearInterval(timer);
        if (form.contains(document.activeElement) && (document.activeElement as HTMLElement).tagName === 'INPUT') return; // não atrapalha quem está digitando
        try { $('.cotas', form).innerHTML = desenhar(await api('/cotas')); } catch { /* tenta de novo */ }
      }, 15000);
    },
    onSubmit: async (f) => {
      const o = {};
      for (const [k, v] of f) if (k.startsWith('orc:') && v) o[k.slice(4)] = Number(v);
      await api('/cotas/orcamentos', { method: 'PUT', body: o });
      toast('Orçamentos salvos');
    },
  });
}
