// Interface: liga o escritório 3D ao servidor dos agentes
import { Office, escape } from './office.js';

const $ = (s, el = document) => el.querySelector(s);
const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ec4899', '#8b7cf6', '#ef4444', '#14b8a6', '#f97316', '#84cc16', '#06b6d4'];
const RANKS = { diretora: '👑 Diretora', chefe: '⭐ Chefe', braco: '🤝 Braço direito', agente: '🔧 Agente' };
const STATUS = { pendente: 'Pendente', em_andamento: 'Em andamento', aguardando: 'Aguardando colega', concluida: 'Concluída', erro: 'Erro', interrompida: 'Interrompida' };

let state = { departments: [], rooms: [], agents: [], tasks: [], settings: {} };
let models = { providers: { ollama: {}, gemini: {} }, options: [], brains: {} };
let selectedAgent = null;
let sidebarTab = 'chat';
let chatCache = {};
let pendingChat = new Set();

const api = async (url, opts = {}) => {
  const res = await fetch('/api' + url, {
    method: opts.method || 'GET',
    headers: { 'Content-Type': 'application/json' },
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
office.onFloorChange = (current, fp, locked) => {
  document.querySelectorAll('#floors [data-floor]').forEach((b) => b.classList.toggle('on', b.dataset.floor === String(current ?? 'all')));
  $('#floors [data-fp]').classList.toggle('on', fp);
  $('#floors [data-fp]').textContent = fp ? '🚪 Sair da 1ª pessoa' : '🚶 1ª pessoa';
  document.body.classList.toggle('fp', fp);
  document.body.classList.toggle('fp-locked', !!locked);
  $('.hint').textContent = fp
    ? (locked ? 'WASD anda · Shift corre · E sobe / Q desce de andar · mire e clique num funcionário · Esc solta o mouse'
      : 'Clique na cena para andar em 1ª pessoa')
    : 'Arraste para girar · botão direito move · roda dá zoom · escolha um andar para ver por dentro';
};

// painel do elevador: um botão por andar
function renderFloors(floors) {
  const el = $('#floors');
  el.innerHTML = `<div class="ftitle">Andares</div>
    <button data-floor="all">🏢 Prédio todo</button>
    ${floors.map((f) => `<button data-floor="${f.index}"><span class="fn">${f.index === 0 ? 'T' : f.index}</span><span class="sw" style="background:${f.color}"></span>${escape(f.name)}</button>`).join('')}
    <button data-fp>🚶 1ª pessoa</button>`;
  office.onFloorChange?.(office.currentFloor, office.fp.on, office.fp.controls.isLocked);
}
$('#floors').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.fp !== undefined) return office.fp.on ? office.exitFirstPerson() : office.enterFirstPerson();
  const f = b.dataset.floor;
  office.focusFloor(f === 'all' ? null : Number(f));
});

// ---------- eventos ao vivo ----------
function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    const ev = JSON.parse(m.data);
    if (ev.type === 'state') { state = ev.state; render(); }
    if (ev.type === 'speech') office.speech(ev.agentId, ev.text);
    if (ev.type === 'visit') office.visit(ev.from, ev.to, ev.text);
    if (ev.type === 'toast') toast(ev.text, ev.kind);
  };
  es.onerror = () => { es.close(); setTimeout(connect, 2000); };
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
  const ok = ollama.online || gemini.configured;
  badge.textContent = `💻 Local ${ollama.online ? '✓' : '✗'} · ✨ Gemini ${gemini.configured ? '✓' : '✗'}`;
  badge.className = 'badge ' + (ok ? 'live' : 'mock');
  badge.title = (ollama.online ? `Ollama: ${ollama.models.map((m) => m.id).join(', ')}` : 'Ollama não está rodando') +
    '\n' + (gemini.configured ? 'Gemini configurado' : 'Gemini: coloque GEMINI_API_KEY no .env e rode reiniciar.bat');
}

const modelSelect = (current = '') => {
  const groups = {};
  for (const o of models.options) (groups[o.group ?? ''] ??= []).push(o);
  const opt = (o) => `<option value="${escape(o.id)}" ${o.id === current ? 'selected' : ''}>${escape(o.label)}</option>`;
  const known = models.options.some((o) => o.id === current);
  return `<select name="model">${!known && current ? `<option value="${escape(current)}" selected>${escape(current)} (indisponível)</option>` : ''}${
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
}

// ---------- barra superior ----------
document.querySelector('.topbar nav').addEventListener('click', (e) => {
  const a = e.target.closest('button')?.dataset.action;
  if (a === 'new-dept') deptModal();
  if (a === 'new-agent') agentModal();
  if (a === 'tasks') toggleBoard();
  if (a === 'entregas') entregasModal();
  if (a === 'settings') settingsModal();
});

// ---------- painel do funcionário ----------
async function openAgent(id) {
  selectedAgent = id;
  office.select(id);
  office.focus(id);
  $('#board').classList.add('hidden');
  if (!chatCache[id]) chatCache[id] = await api(`/agents/${id}/chat`);
  renderSidebar();
}
function closeSidebar() {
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
          <div class="sub" style="font-size:12px">🏢 ${escape(d?.name)} · ${escape(room(a.roomId)?.name ?? 'Chefia')}</div>
          <div class="sub" style="font-size:12px">🧠 ${escape(models.brains[a.id] ?? '…')}</div>
        </div>
        <button class="ghost" data-act="edit" title="Editar">✏️</button>
        <button class="ghost" data-act="close" title="Fechar">✕</button>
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
          <textarea placeholder="Fale com ${escape(a.name)}… (Enter envia, Shift+Enter quebra linha)"></textarea>
          <button class="primary">Enviar</button>
        </form>
        <div style="text-align:right;margin-top:6px"><button class="ghost sub" data-act="clear-chat" style="font-size:12px">Limpar conversa</button></div>
      </div>`;
    renderMsgs();
    const form = $('.chat-form', sb), ta = $('textarea', form);
    ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); form.requestSubmit(); } });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = ta.value.trim();
      if (!text) return;
      ta.value = '';
      const id = a.id;
      chatCache[id].push({ role: 'user', content: text });
      pendingChat.add(id);
      renderMsgs();
      try {
        await api(`/agents/${id}/chat`, { method: 'POST', body: { message: text } });
      } catch (err) {
        toast(err.message, 'erro');
      }
      pendingChat.delete(id);
      chatCache[id] = await api(`/agents/${id}/chat`);
      if (selectedAgent === id) renderMsgs();
    });
    ta.focus();
  } else {
    sb.innerHTML = head + `
      <div class="panel-body">
        <form class="task-form">
          <label class="f">Nova tarefa para ${escape(a.name)}</label>
          <input name="title" placeholder="Título (ex.: Montar cronograma de provas)" required>
          <textarea name="description" placeholder="Detalhes, contexto, prazos…" style="margin-top:6px"></textarea>
          <div style="text-align:right;margin-top:8px"><button class="primary">Atribuir tarefa</button></div>
        </form>
        <h3 style="font-size:14px;margin:18px 0 8px">Histórico</h3>
        <div class="agent-tasks">${taskList(a.id)}</div>
      </div>`;
    $('.task-form', sb).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      try {
        await api('/tasks', { method: 'POST', body: { agentId: a.id, title: f.get('title'), description: f.get('description') } });
        e.target.reset();
        toast(`Tarefa enviada para ${a.name}`);
      } catch (err) { toast(err.message, 'erro'); }
    });
  }
}

$('#sidebar').addEventListener('click', async (e) => {
  const tab = e.target.closest('.tabs [data-tab]')?.dataset.tab;
  if (tab) { sidebarTab = tab; renderSidebar(); return; }
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'close') closeSidebar();
  if (act === 'edit') agentModal(agent(selectedAgent));
  if (act === 'clear-chat' && confirm('Apagar o histórico desta conversa?')) {
    await api(`/agents/${selectedAgent}/chat`, { method: 'DELETE' });
    chatCache[selectedAgent] = [];
    renderMsgs();
  }
  const task = e.target.closest('[data-task]')?.dataset.task;
  if (task) taskModal(task);
});

function renderMsgs() {
  const box = $('#sidebar .msgs');
  if (!box) return;
  const a = agent(selectedAgent);
  const msgs = chatCache[selectedAgent] ?? [];
  box.innerHTML = (msgs.length ? '' : `<div class="sub">Diga oi para ${escape(a.name)}! Peça ajuda, ideias, ou que ele(a) crie tarefas para a equipe.</div>`) +
    msgs.map((m) => `<div class="msg ${m.role}${m.error ? ' erro' : ''}">${m.role === 'assistant' ? md(m.content) : escape(m.content)}</div>`).join('') +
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
  const act = e.target.closest('[data-act]')?.dataset.act;
  if (act === 'close') $('#board').classList.add('hidden');
  if (act === 'clear-done') await api('/tasks/clear-done', { method: 'POST' });
  if (act === 'new-task') newTaskModal();
  const task = e.target.closest('[data-task]')?.dataset.task;
  if (task) taskModal(task);
});

// ---------- modais ----------
function modal({ title, body, foot = '', wide = false, onSubmit, onOpen }) {
  const root = $('#modal-root');
  root.innerHTML = `<div class="modal-back"><form class="modal ${wide ? 'wide' : ''}">
    <div class="modal-head"><h2>${title}</h2><button type="button" class="ghost" data-close>✕</button></div>
    <div class="modal-body">${body}</div>
    ${foot ? `<div class="modal-foot">${foot}</div>` : ''}
  </form></div>`;
  const back = $('.modal-back', root), form = $('form', root);
  const close = () => (root.innerHTML = '');
  back.addEventListener('mousedown', (e) => { if (e.target === back) close(); });
  $('[data-close]', root).addEventListener('click', close);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    try { await onSubmit?.(new FormData(form), e.submitter?.value); close(); } catch (err) { toast(err.message, 'erro'); }
  });
  onOpen?.(form, close);
  $('input, textarea', form)?.focus();
  return close;
}
addEventListener('keydown', (e) => { if (e.key === 'Escape') $('#modal-root').innerHTML = ''; });

const colorPicker = (current) => `<div class="colors">${COLORS.map((c) =>
  `<label><input type="radio" name="color" value="${c}" ${c === current ? 'checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div>`;

function deptModal(d) {
  const color = d?.color ?? COLORS[state.departments.length % COLORS.length];
  modal({
    title: d ? `Departamento: ${escape(d.name)}` : 'Novo departamento',
    body: `
      <label class="f">Nome</label><input name="name" value="${escape(d?.name)}" required placeholder="Ex.: Finanças pessoais">
      <label class="f">Do que esse departamento cuida?</label>
      <textarea name="description" placeholder="Os agentes usam isso para entender a missão do departamento">${escape(d?.description)}</textarea>
      <label class="f">Cor</label>${colorPicker(color)}
      ${d ? `<label class="f">Salas</label>
        ${state.rooms.filter((r) => r.departmentId === d.id).map((r) => `<div class="deptrow"><b>${escape(r.name)}</b>
          <span class="sub">${state.agents.filter((a) => a.roomId === r.id).map((a) => escape(a.name)).join(', ') || 'vazia'}</span>
          <button type="button" data-room="${r.id}">Editar</button></div>`).join('') || '<div class="sub">Nenhuma sala ainda.</div>'}
        <label class="f">Equipe</label><div class="sub">${state.agents.filter((a) => a.departmentId === d.id).map((a) => `${RANKS[a.rank]?.split(' ')[0] ?? ''} ${escape(a.name)}`).join(', ') || 'Ninguém ainda'}</div>` : ''}`,
    foot: `${d ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Excluir</button><button type="submit" value="room" formnovalidate>＋ Sala</button><button type="submit" value="hire">＋ Contratar aqui</button>' : ''}<button class="primary" value="save">Salvar</button>`,
    onOpen: (form) => form.addEventListener('click', (e) => {
      const r = e.target.closest('[data-room]')?.dataset.room;
      if (r) roomModal(room(r));
    }),
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        if (!confirm(`Excluir "${d.name}" e todos os funcionários dele?`)) throw new Error('Cancelado');
        return api(`/departments/${d.id}`, { method: 'DELETE' });
      }
      if (action === 'room') return setTimeout(() => roomModal(null, d.id), 50);
      const body = { name: f.get('name'), description: f.get('description'), color: f.get('color') || color };
      const saved = d ? await api(`/departments/${d.id}`, { method: 'PATCH', body }) : await api('/departments', { method: 'POST', body });
      if (action === 'hire' || !d) setTimeout(() => agentModal(null, saved.id), 50);
    },
  });
}

function roomModal(r, presetDept) {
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

function agentModal(a, presetDept, presetRoom) {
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
      <div class="sub" style="margin-top:8px">Dica: tarefas amplas vão para a Isadora (Diretoria). Ela aciona os chefes, que passam para os braços direitos e para as salas.</div>`,
    foot: '<button class="primary">Atribuir</button>',
    onSubmit: (f) => api('/tasks', { method: 'POST', body: Object.fromEntries(f) }),
  });
}

async function taskModal(id) {
  const t = await api(`/tasks/${id}`);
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
      <div class="md">${t.result ? md(t.result) : '<span class="sub">Ainda trabalhando nisso…</span>'}</div>
      <h3 style="font-size:14px">Linha do tempo</h3>
      <div class="log">${t.log.map((l) => `<div>${new Date(l.at).toLocaleTimeString('pt-BR')} — ${escape(l.text)}</div>`).join('')}</div>`,
    foot: `<button type="submit" value="delete" class="danger" style="margin-right:auto">Excluir</button>
      ${['erro', 'interrompida'].includes(t.status) ? '<button type="submit" value="retry">Tentar de novo</button>' : ''}
      <button type="submit" value="ok" class="primary">Fechar</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') await api(`/tasks/${id}`, { method: 'DELETE' });
      if (action === 'retry') await api(`/tasks/${id}/retry`, { method: 'POST' });
    },
    onOpen: (form) => form.addEventListener('click', (e) => {
      const sub = e.target.closest('[data-task]')?.dataset.task || e.target.closest('[data-goto]')?.dataset.goto;
      if (sub) { e.preventDefault(); taskModal(sub); }
      const file = e.target.closest('[data-file]')?.dataset.file;
      if (file) entregasModal(file);
    }),
  });
}

async function entregasModal(open) {
  const files = await api('/entregas');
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
        form.querySelectorAll('[data-f]').forEach((b) => b.classList.toggle('on', b.dataset.f === p));
        const txt = await api(`/entregas/arquivo?path=${encodeURIComponent(p)}`);
        $('.viewer', form).innerHTML = md(txt);
      };
      form.addEventListener('click', (e) => { const p = e.target.closest('[data-f]')?.dataset.f; if (p) show(p); });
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
      <p class="sub">IA local (Ollama): ${models.providers.ollama.online ? 'ligada' : 'desligada'} · Gemini: ${models.providers.gemini.configured ? 'configurado' : 'sem chave (GEMINI_API_KEY no .env)'} · Claude Pro: ${models.providers.claude?.available ? 'instalado' : 'não instalado (rode instalar-claude.bat)'}</p>`,
    foot: '<button class="primary">Salvar</button>',
    onSubmit: async (f) => { await api('/settings', { method: 'PATCH', body: Object.fromEntries(f) }); await loadModels(); },
    onOpen: (form) => form.addEventListener('click', (e) => {
      const d = e.target.closest('[data-dep]')?.dataset.dep;
      if (d) deptModal(dept(d));
    }),
  });
}

// ---------- utilidades ----------
function toast(text, kind = '') {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  el.textContent = text;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), 5000);
}

/** Markdown simples (títulos, listas, negrito, código). */
function md(src = '') {
  const blocks = [];
  let s = escape(src).replace(/```[\w-]*\n?([\s\S]*?)```/g, (_, code) => `\u0000${blocks.push(code) - 1}\u0000`);
  const inline = (t) => t
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1<i>$2</i>');
  const out = [];
  let list = null;
  for (const line of s.split('\n')) {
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

init().catch((e) => toast('Não consegui falar com o servidor: ' + e.message, 'erro'));
