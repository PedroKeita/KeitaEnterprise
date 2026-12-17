// Interface: liga o escritório 3D ao servidor dos agentes
import { createScene, webglFailed } from './scene/factory.ts';
import { SceneHost } from './app/sceneHost.ts';
import { Recorder, voiceState } from './voice.ts';
import { $, COLORS, RANKS, STATUS, api, ago, toast, md, escape } from './ui/util.ts';
import { modal } from './ui/modal.ts';
import { quotasModal } from './ui/quotas.ts';
import { connectionsModal } from './ui/connections.ts';
import { onboardingModal } from './ui/onboarding.ts';
import { loadPrefs, savePrefs, applyPrefs, prefsFields, prefsFromForm } from './ui/prefs.ts';
import { SHORTCUTS, matchShortcut, isTyping, shortcutsTable } from './ui/shortcuts.ts';
import { avatarModal } from './ui/avatar.ts';
import { timelineHtml } from './ui/timeline.ts';

/** Estado público que o servidor manda (GET /api/state e eventos SSE). */
interface AppState {
  departments: any[];
  rooms: any[];
  agents: any[];
  tasks: any[];
  settings: Record<string, any>;
  grupos?: any[];
  reuniao?: any;
}
/** Cérebros disponíveis (GET /api/models). */
interface Models {
  providers: Record<string, any>;
  options: any[];
  brains: Record<string, any>;
  cerebros?: any[];
}

let state: AppState = { departments: [], rooms: [], agents: [], tasks: [], settings: {} };
let models: Models = { providers: { ollama: {}, gemini: {} }, options: [], brains: {} };
let selectedAgent = null;
let sidebarTab = 'chat';
let chatCache = {};
let pendingChat = new Set();

const dept = (id) => state.departments.find((d) => d.id === id);
const agent = (id) => state.agents.find((a) => a.id === id);
const room = (id) => (state.rooms ?? []).find((r) => r.id === id);
// ---------- 3D ----------
let prefs = loadPrefs();
const scene = new SceneHost((mode) => createScene(mode, $('#scene')), {
  onSelectAgent: (id) => openAgent(id),
  onSelectDept: (id) => deptModal(dept(id)),
  onSelectRoom: (id) => roomModal(room(id)),
  onLayout: (floors) => renderFloors(floors),
  onSelectMeeting: () => openMeeting(),
  onQuality: (tier, fps) => toast(tier === 1 ? `3D estava lento (${fps} FPS): reduzi a nitidez` : `3D ainda lento (${fps} FPS): desliguei as sombras`),
  onFloorChange: (current, fp, locked, building) => floorChanged(current, fp, locked, building),
}, prefs.sceneMode);
(window as any).__scene = scene;
/** Mostra o modo atual nos botões do topo e esconde o que só serve ao 3D (andares, dica, mira). */
function showMode() {
  const mode = webglFailed && scene.mode === '3d' ? 'painel' : scene.mode;
  document.querySelectorAll<HTMLElement>('[data-modo]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.modo === mode)));
  document.body.classList.toggle('modo-painel', mode === 'painel');
  document.body.classList.toggle('modo-2d', mode === '2d');
}
function setMode(mode) {
  if (scene.fp.on) scene.exitFirstPerson();
  scene.switchTo(mode);
  prefs = { ...prefs, sceneMode: mode };
  savePrefs(prefs);
  showMode();
  renderFloors(scene.floors);
}
document.querySelector('.modos').addEventListener('click', (e) => {
  const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-modo]');
  if (b && !b.disabled) setMode(b.dataset.modo);
});
showMode();
if (webglFailed) setTimeout(() => toast('Este computador não abriu o 3D. Mostrando o Painel.', 'erro'), 500);
Object.defineProperty(window, '__office', { get: () => scene.view }); // auditRoutes() no console
const usePrefs = () => { applyPrefs(prefs); scene.setLowPower(prefs.lowPower); scene.setReduceMotion(prefs.reduceMotion); (scene.view as any).setLook?.(prefs); };
usePrefs();
let buildingPanel; // prédio aberto no painel (para redesenhar só quando muda)
function floorChanged(current, fp, locked, building = null) {
  if (building !== buildingPanel) return renderFloors(scene.floors ?? []);
  document.querySelectorAll<HTMLElement>('#floors [data-floor]').forEach((b) => b.classList.toggle('on', b.dataset.floor === String(current)));
  document.querySelectorAll<HTMLElement>('#floors [data-building]').forEach((b) => b.classList.toggle('on', !current && b.dataset.building === building));
  $('#floors [data-campus]')?.classList.toggle('on', !current && !building && !fp);
  $('#floors [data-fp]').classList.toggle('on', fp);
  $('#floors [data-fp]').textContent = fp ? 'Sair da 1ª pessoa' : '1ª pessoa';
  document.body.classList.toggle('fp', fp);
  document.body.classList.toggle('fp-locked', !!locked);
  $('.hint').textContent = fp
    ? (locked ? 'WASD anda · Shift corre · E sobe / Q desce de andar · P volta ao pátio · mire e clique num funcionário · Esc solta o mouse'
      : 'Clique na cena para andar em 1ª pessoa')
    : scene.mode === '2d' ? 'Clique num funcionário para conversar · escolha o prédio e o andar embaixo'
    : 'Arraste para girar · botão direito move · roda dá zoom · escolha um prédio e um andar para ver por dentro';
}

// painel do campus: prédios e, no prédio aberto, um botão por andar
function renderFloors(floors) {
  const el = $('#floors');
  const cur = scene.currentBuilding ?? null;
  buildingPanel = cur;
  const towers = scene.buildings ?? [];
  el.innerHTML = `<div class="ftitle">Campus</div>
    <button data-campus>Campus todo</button>
    ${towers.map((b) => `<button data-building="${escape(b.id)}" class="bld">${escape(b.name)}</button>
      ${b.id === cur ? floors.filter((f) => f.b === b.id).sort((x, y) => y.level - x.level)
        .map((f) => `<button data-floor="${escape(f.key)}" class="sub"><span class="fn">${f.level === 0 ? 'T' : f.level}</span><span class="sw" style="background:${f.color}"></span>${escape(f.name)}</button>`).join('') : ''}`).join('')}
    <button data-fp>1ª pessoa</button>
    <button data-play aria-pressed="${!!(scene.view as any).playing}">${(scene.view as any).playing ? 'Parar de jogar' : 'Jogar'}</button>
    <button data-avatar>Meu personagem</button>`;
  scene.onFloorChange?.(scene.currentFloor, scene.fp.on, scene.fp.controls.isLocked, cur);
}
$('#floors').addEventListener('click', (e) => {
  const b = (e.target as any).closest('button');
  if (!b) return;
  if (b.dataset.play !== undefined) { (scene.view as any).togglePlay?.(); return renderFloors(scene.floors ?? []); }
  if (b.dataset.avatar !== undefined) return avatarModal(prefs, (avatar) => { prefs = { ...prefs, avatar }; savePrefs(prefs); usePrefs(); });
  if (b.dataset.fp !== undefined) return scene.fp.on ? scene.exitFirstPerson() : scene.enterFirstPerson();
  if (b.dataset.campus !== undefined) return scene.fp.on ? scene.exitFirstPerson() : scene.focusFloor(null);
  if (b.dataset.building) return scene.fp.on ? scene.enterFirstPerson(`${b.dataset.building}:0`) : scene.focusBuilding(b.dataset.building);
  scene.focusFloor(b.dataset.floor);
});

// ---------- eventos ao vivo ----------
function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = (m) => {
    offline(false);
    const ev = JSON.parse(m.data);
    if (ev.type === 'state') { state = ev.state; scheduleRender(); }
    if (ev.type === 'speech') scene.speech(ev.agentId, ev.text);
    if (ev.type === 'visit') scene.visit(ev.from, ev.to, ev.text);
    if (ev.type === 'toast') toast(ev.text, ev.kind);
    if (ev.type === 'reuniao') meetingEvent(ev);
  };
  es.onerror = () => { offline(true); es.close(); setTimeout(connect, 2000); };
}

async function init() {
  state = await api('/state');
  await loadModels();
  render();
  connect();
  updateMeters();
  if (!state.settings.onboarded) startOnboarding();
  setInterval(() => loadModels().then(() => selectedAgent && renderSidebar(true)), 30000);
  setInterval(updateMeters, 60000);
}

async function loadModels() {
  models = await api('/models');
  const { ollama, gemini } = models.providers;
  const badge = $('#mode-badge');
  // indicador dos cérebros que rendem: Claude, Copilot e Antigravity (verde = conectado, amarelo = sem cota, cinza = desligado)
  const ic = { ok: 'ok', sem_cota: 'sem-cota', desligado: 'desligado' };
  const missing = (t) => { const h = Math.max(0, Math.round((t - Date.now()) / 3600000)); return h >= 24 ? `${Math.round(h / 24)}d` : `${h}h`; };
  const cb = models.cerebros ?? [];
  badge.innerHTML = cb.map((c) => `<span class="estado ${ic[c.estado] ?? 'desligado'}"><span class="bolinha" aria-hidden="true"></span>${escape(c.nome)}${c.estado === 'sem_cota' ? ` (volta ${missing(c.volta)})` : ''}</span>`).join('');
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

// O servidor manda o estado inteiro a cada mudança (às vezes várias por segundo durante uma tarefa):
// redesenha no máximo uma vez por quadro.
let renderScheduled = false;
function scheduleRender() {
  if (renderScheduled) return;
  renderScheduled = true;
  requestAnimationFrame(() => { renderScheduled = false; render(); updateOpenTask(); });
}

/** Medidores de cota na barra de cima: a primeira janela de cada IA (Claude 5 h, Antigravity semana, Copilot mês). */
async function updateMeters() {
  try {
    const { cotas: quotas } = await api('/cotas');
    const hexColor = (p) => (p >= 90 ? '#b91c1c' : p >= 70 ? '#b45309' : '#047857');
    $('#medidores').innerHTML = quotas.filter((c) => c.instalado).map((c) => {
      const j = c.janelas[0] ?? {};
      const pct = c.estado === 'sem_cota' ? 100 : j.pct;
      // Claude: mostra também a semana; e há quanto tempo o número veio (só atualiza quando o app usa o Claude)
      const without = c.id === 'claude' ? c.janelas[1]?.pct : null;
      const age = j.atualizado ? Math.round((Date.now() - j.atualizado) / 60000) : null;
      const hint = `${c.nome}: ${c.janelas.map((x) => `${x.nome} ${x.pct ?? '—'}%`).join(' · ')}${age != null ? ` · atualizado há ${age} min` : ''}`;
      const value = pct == null ? '—' : `${pct}%${age != null && age > 30 ? ' ?' : ''}`;
      // a semana do Claude vira uma segunda barra fina (o número completo fica na dica do mouse)
      const week = without != null ? `<span class="medidor-barra semana" aria-hidden="true"><span style="width:${without}%;background:${hexColor(without)}"></span></span>` : '';
      return `<span class="medidor" title="${escape(hint)}"><span class="medidor-rot"><b>${escape(c.nome)}</b><span>${value}</span></span>`
        + `<span class="medidor-barra"><span style="width:${pct ?? 0}%;background:${hexColor(pct ?? 0)}"></span></span>${week}</span>`;
    }).join('');
  } catch { /* sem conexão: mantém o último */ }
}

/** Barra de baixo: tarefas rodando ou na fila agora (clique abre a tarefa). */
function renderQueue() {
  const activeTasks = state.tasks.filter((t) => ['em_andamento', 'aguardando', 'pendente'].includes(t.status) && !t.parentId)
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)).slice(0, 8);
  $('#fila').innerHTML = `<span class="fila-rot">Fila agora</span>${activeTasks.length
    ? activeTasks.map((t) => `<button type="button" class="fila-item st-${t.status}" data-abrir-tarefa="${escape(t.id)}"><span class="bolinha" aria-hidden="true"></span>${escape(t.title)} · ${escape(agent(t.agentId)?.name ?? '?')}</button>`).join('')
    : '<span class="sub">nenhuma tarefa rodando</span>'}`;
}
$('#fila').addEventListener('click', (e) => {
  const id = (e.target as any).closest('[data-abrir-tarefa]')?.dataset.abrirTarefa;
  if (id) taskModal(id);
});

/** Nome da empresa (escolhido no instalador ou nas configurações) no topo e no título da janela. */
function applyCompanyName() {
  const name = state.settings?.companyName || 'Keita Enterprise';
  if ($('#brand-name').textContent !== name) $('#brand-name').textContent = name;
  if (document.title !== name) document.title = name;
  const color = state.settings?.companyColor;
  document.documentElement.style.setProperty('--accent', color || '');
  if (!color) document.documentElement.style.removeProperty('--accent');
}

function render() {
  applyCompanyName();
  scene.setState(state);
  renderQueue();
  const active = state.tasks.filter((t) => ['pendente', 'em_andamento', 'aguardando'].includes(t.status)).length;
  $('#task-count').textContent = active || '';
  if (selectedAgent) {
    if (!agent(selectedAgent)) closeSidebar();
    else renderSidebar(true);
  }
  if (!$('#board').classList.contains('hidden')) renderBoard();
  syncMeeting();
  meetingBar();
}

// ---------- barra superior ----------
function menuAction(e) {
  const a = (e.target as any).closest('[data-action]')?.dataset.action;
  if (a === 'new-task') newTaskModal();
  if (a === 'reuniao') openMeeting();
  if (a === 'equipe') teamModal();
  if (a === 'cotas') quotasModal();
  if (a === 'atalhos') shortcutsModal();
  if (a === 'ajuda') helpModal().catch((e) => toast(e.message, 'erro'));
  if (a === 'conexoes') connectionsModal().catch((e) => toast(e.message, 'erro'));
  if (a === 'radar') {
    api('/rotinas/radar', { method: 'POST', body: {} })
      .then((r) => toast(r.ok ? 'Pesquisa começou: acompanhe em Tarefas' : r.motivo, r.ok ? 'ok' : 'erro'))
      .catch((err) => toast(err.message, 'erro'));
  }
  if (a === 'melhorias') {
    Promise.all(['ux', 'qa'].map((c) => api(`/rotinas/${c}`, { method: 'POST', body: {} })))
      .then((rs) => toast(rs.some((r) => r.ok) ? 'Revisão de UX e QA começou: acompanhe em Tarefas' : rs[0].motivo, rs.some((r) => r.ok) ? 'ok' : 'erro'))
      .catch((err) => toast(err.message, 'erro'));
  }
  if (a === 'arquiteto') {
    api('/rotinas/arquiteto', { method: 'POST', body: {} })
      .then((r) => toast(r.ok ? 'O arquiteto começou a planejar: leva alguns minutos (ele revisa o próprio plano)' : r.motivo, r.ok ? 'ok' : 'erro'))
      .catch((err) => toast(err.message, 'erro'));
  }
  if (a === 'new-dept') deptModal();
  if (a === 'new-agent') agentModal();
  if (a === 'tasks') toggleBoard();
  if (a === 'entregas') deliverablesModal();
  if (a === 'settings') settingsModal();
}
document.querySelectorAll('.topbar, .rail').forEach((el) => el.addEventListener('click', menuAction));

// ---------- rastreabilidade: onde está cada funcionário ----------
function whereIs(a) {
  const f = scene.floors?.find((x) => x.deptId === a.departmentId);
  if (!f) return dept(a.departmentId)?.name ?? '—';
  return `${f.bname} · ${f.level === 0 ? 'Térreo' : `${f.level}º andar`}`;
}
function currentTask(a) {
  return state.tasks.filter((t) => t.agentId === a.id && ['em_andamento', 'aguardando', 'pendente'].includes(t.status)).sort((x, y) => y.updatedAt - x.updatedAt)[0];
}
async function switchBrain(agentId, spec) {
  await api(`/agents/${agentId}`, { method: 'PATCH', body: { model: spec } });
  await loadModels();
  toast(`${agent(agentId)?.name}: agora com ${models.brains[agentId] ?? 'automático'}`);
}

/** Equipe (Ctrl+K): busca rápida por nome, cargo, departamento ou prédio; troca de IA na hora. */
function teamModal() {
  const textLines = () => state.agents.map((a) => {
    const d = dept(a.departmentId), t = currentTask(a);
    const doneItems = state.tasks.filter((x) => x.agentId === a.id && x.status === 'concluida').length;
    const search = `${a.name} ${a.role} ${d?.name ?? ''} ${whereIs(a)} ${models.brains[a.id] ?? ''}`.toLowerCase();
    return `<tr data-busca="${escape(search)}">
      <td><button type="button" class="link" data-abrir="${a.id}"><b>${escape(a.name)}</b></button><div class="sub">${RANKS[a.rank] ?? ''} · ${escape(a.role)}</div></td>
      <td><span class="sw" style="background:${d?.color}"></span> ${escape(d?.name ?? '—')}<div class="sub">${escape(whereIs(a))}</div></td>
      <td><span class="chip">${escape(a.status)}</span><div class="sub">${t ? `${escape(t.title)}` : `${doneItems} concluída(s)`}</div></td>
      <td>${modelSelect(a.model ?? '', `cerebro:${a.id}`)}<div class="sub">agora: ${escape(models.brains[a.id] ?? '…')}</div></td>
    </tr>`;
  }).join('');
  modal({
    title: 'Equipe',
    wide: true,
    body: `<input name="q" placeholder="Buscar por nome, cargo, departamento, prédio ou IA… (Ctrl+K abre esta tela)" autocomplete="off">
      <div class="equipe"><table><thead><tr><th>Funcionário</th><th>Onde</th><th>Agora</th><th>IA</th></tr></thead><tbody>${textLines()}</tbody></table></div>`,
    onOpen: (form, close) => {
      const q = $('input[name=q]', form);
      q.addEventListener('input', () => {
        const v = q.value.toLowerCase().trim();
        form.querySelectorAll<HTMLElement>('tbody tr').forEach((tr) => (tr.style.display = !v || tr.dataset.busca.includes(v) ? '' : 'none'));
      });
      q.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        const firstItem = [...form.querySelectorAll<HTMLElement>('tbody tr')].find((tr) => tr.style.display !== 'none');
        firstItem?.querySelector<HTMLElement>('[data-abrir]')?.click();
      });
      form.addEventListener('click', (e) => {
        const id = (e.target as any).closest('[data-abrir]')?.dataset.abrir;
        if (id) { close(); openAgent(id); }
      });
      form.addEventListener('change', async (e) => {
        const n = (e.target as any).name ?? '';
        if (!n.startsWith('cerebro:')) return;
        try { await switchBrain(n.slice(8), (e.target as any).value); (e.target as any).closest('td').querySelector('.sub').textContent = `agora: ${models.brains[n.slice(8)] ?? '…'}`; } catch (err) { toast(err.message, 'erro'); }
      });
    },
  });
}
addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); teamModal(); }
});

// ---------- painel do funcionário ----------
async function openAgent(id) {
  if (selectedAgent !== id) { voiceState.parar(); stopMic(true); }
  closeMeetingPanel();
  selectedAgent = id;
  scene.select(id);
  scene.focus(id);
  $('#board').classList.add('hidden');
  if (!chatCache[id]) {
    try { chatCache[id] = await api(`/agents/${id}/chat`); } catch (err) { chatCache[id] = []; toast(`Não consegui carregar a conversa: ${err.message}`, 'erro'); }
  }
  renderSidebar();
}
function closeSidebar() {
  voiceState.parar();
  stopMic(true);
  if (selectedAgent) scene.setSpeaking(selectedAgent, false);
  selectedAgent = null;
  scene.select(null);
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
          <div class="sub" style="font-size:12px">${escape(d?.name)} · ${escape(room(a.roomId)?.name ?? 'Chefia')} · ${escape(whereIs(a))}</div>
          <div class="sub cerebro" style="font-size:12px">${modelSelect(a.model ?? '', 'cerebro-agente')} <span title="IA em uso agora">${escape(models.brains[a.id] ?? '…')}</span></div>
        </div>
        <button class="ghost" data-act="edit" title="Editar" aria-label="Editar funcionário">Editar</button>
        <button class="ghost" data-act="close" title="Fechar" aria-label="Fechar painel">✕</button>
      </div>
    </div>
    <div class="tabs">
      <button data-tab="chat" class="${sidebarTab === 'chat' ? 'on' : ''}">Conversa</button>
      <button data-tab="tasks" class="${sidebarTab === 'tasks' ? 'on' : ''}">Tarefas (${state.tasks.filter((t) => t.agentId === a.id).length})</button>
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

async function sendMessage(id, text, spoken) {
  chatCache[id].push({ role: 'user', content: text, falado: spoken });
  pendingChat.add(id);
  renderMsgs();
  let reply = null;
  try {
    reply = (await api(`/agents/${id}/chat`, { method: 'POST', body: { message: text, falado: spoken } })).reply;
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
  if (reply && selectedAgent === id && voiceState.ligada) {
    voiceState.falar(agent(id), reply, {
      onStart: () => scene.setSpeaking(id, true),
      onEnd: () => scene.setSpeaking(id, false),
      onWord: () => scene.pulseMouth(id),
    });
  }
}

// ---------- microfone ----------
const mic = { on: false, busy: false, rec: null };
function micUI(status = '') {
  document.querySelectorAll<HTMLElement>('[data-act="mic"]').forEach((b) => { b.setAttribute('aria-pressed', String(mic.on)); b.classList.toggle('rec', mic.on); b.classList.toggle('busy', mic.busy); });
  document.querySelectorAll<HTMLElement>('.mic-status').forEach((st) => { st.textContent = status; });
}
async function startMic() {
  if (mic.on || mic.busy || (!selectedAgent && !meetingOpen)) return;
  voiceState.parar();
  if (selectedAgent) scene.setSpeaking(selectedAgent, false);
  mic.rec = new Recorder();
  try {
    await mic.rec.start({ onSilence: () => stopMic() });
  } catch (err) {
    mic.rec = null;
    return toast(`Não consegui usar o microfone: ${err.message}`, 'erro');
  }
  mic.on = true;
  micUI('Ouvindo… fale e faça uma pausa para enviar');
}
async function stopMic(discard = false) {
  if (!mic.on) return;
  mic.on = false;
  const id = meetingOpen ? 'reuniao' : selectedAgent;
  const audio = await mic.rec.stop();
  mic.rec = null;
  if (discard || !audio || !id) return micUI('');
  mic.busy = true;
  micUI('Transcrevendo…');
  try {
    const r = await fetch('/api/transcrever', { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Keita': '1' }, body: audio });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.statusText);
    const textValue = (j.texto || '').trim();
    mic.busy = false;
    micUI(textValue ? '' : 'Não entendi nada, tente de novo.');
    if (textValue && id === 'reuniao' && meetingOpen) speakInMeeting(textValue, true);
    else if (textValue && selectedAgent === id) sendMessage(id, textValue, true);
  } catch (err) {
    mic.busy = false;
    micUI('');
    toast(err.message, 'erro');
  }
}
addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'm' && (selectedAgent || meetingOpen)) {
    e.preventDefault();
    mic.on ? stopMic() : startMic();
  } else if (e.key === 'Escape' && voiceState.atual) {
    voiceState.parar();
  }
});

// ---------- reunião geral ----------
let meetingOpen = false, meetingInProgress = false, thinkingId = null, voiceQueue = Promise.resolve();
const RANK_ORDER = { diretora: 0, chefe: 1, braco: 2, agente: 3 };
const meetingMode = () => { try { return localStorage.getItem('reuniaoModo') || 'lideres'; } catch { return 'lideres'; } };

/** O 3D acompanha o estado do servidor: reunião ativa = todo mundo na sala. */
function syncMeeting() {
  const isActive = !!state.reuniao?.ativa;
  if (isActive && !meetingInProgress) {
    meetingInProgress = true;
    const ids = [...state.agents].sort((a, b) => (RANK_ORDER[a.rank] ?? 3) - (RANK_ORDER[b.rank] ?? 3)).map((a) => a.id);
    scene.startMeeting(ids);
  } else if (!isActive && meetingInProgress) {
    meetingInProgress = false;
    scene.endMeeting();
    voiceState.parar();
    voiceQueue = Promise.resolve();
  }
  $('.btn-reuniao')?.classList.toggle('ativa', isActive);
  if (meetingOpen) renderMeeting(true);
}

async function openMeeting() {
  if (!state.reuniao?.ativa) {
    try { await api('/reuniao/iniciar', { method: 'POST' }); } catch (err) { return toast(`Não consegui começar a reunião: ${err.message}`, 'erro'); }
    toast('Todo mundo foi chamado para a sala de reunião');
  }
  closeSidebar();
  $('#board').classList.add('hidden');
  meetingOpen = true;
  if (!scene.fp.on) scene.goToMeeting(false);
  renderMeeting();
}

function closeMeetingPanel() {
  if (!meetingOpen) return;
  meetingOpen = false;
  setTimeout(meetingBar);
  stopMic(true);
  $('#meeting').classList.add('hidden');
}

function meetingEvent(ev) {
  if (ev.acao === 'pensando') { thinkingId = ev.agentId; scene.setThinking(ev.agentId, true); }
  if (ev.acao === 'pronto') { thinkingId = null; scene.setThinking(null, false); }
  if (ev.acao === 'fala' && ev.msg.from !== 'ceo') {
    thinkingId = null;
    scene.setThinking(null, false);
    const id = ev.msg.from;
    scene.speech(id, ev.msg.text.length > 90 ? ev.msg.text.slice(0, 90) + '…' : ev.msg.text, 8);
    if (voiceState.ligada) {
      voiceQueue = voiceQueue.then(() => (state.reuniao?.ativa ? voiceState.falar(agent(id) ?? { id, name: '' }, ev.msg.text, {
        onStart: () => scene.setSpeaking(id, true),
        onEnd: () => scene.setSpeaking(id, false),
        onWord: () => scene.pulseMouth(id),
      }) : null));
    }
  }
  if (ev.acao === 'fim') closeMeetingPanel();
  if (meetingOpen) renderMeeting(true);
}

async function speakInMeeting(textArg, spokenText = false) {
  try {
    await api('/reuniao/falar', { method: 'POST', body: { texto: textArg, falado: spokenText, modo: meetingMode() } });
  } catch (err) {
    toast(err.message, 'erro');
  }
}

function renderMeeting(soft = false) {
  const el = $('#meeting');
  el.classList.remove('hidden');
  const r = state.reuniao ?? { mensagens: [] };
  const owner = state.settings.ownerName || 'CEO';
  const msgs = r.mensagens.map((m) => {
    if (m.from === 'ceo') return `<div class="msg user">${m.falado ? '' : ''}${escape(m.text)}</div>`;
    const a = agent(m.from), d = a && dept(a.departmentId);
    return `<div class="msg assistant"><div class="quem" style="color:${d?.color ?? '#475569'}">${escape(a?.name ?? 'Alguém')} <span>${escape(a?.role ?? '')}</span></div>${escape(m.text)}</div>`;
  }).join('') + (thinkingId ? `<div class="msg assistant typing">${escape(agent(thinkingId)?.name ?? '')} está pensando…</div>` : '');
  const empty = `<div class="sub" style="padding:6px 2px">Você é o CEO, ${escape(owner)}. Fale com a empresa toda: dê avisos, peça opiniões ou chame alguém pelo nome. Quem responde depende da opção lá embaixo.</div>`;
  if (soft && el.dataset.built) {
    const box = $('.msgs', el);
    const endAt = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.innerHTML = msgs || empty;
    if (endAt) box.scrollTop = box.scrollHeight;
    $('.presentes', el).textContent = `${state.agents.length} presentes`;
    return;
  }
  el.dataset.built = '1';
  const taskMode = meetingMode();
  el.innerHTML = `
    <div class="panel-head">
      <div class="row"><h2>Reunião geral</h2><button class="ghost" data-mt="fechar" title="Esconder o painel (a reunião continua)">✕</button></div>
      <div class="sub"><span class="presentes">${state.agents.length} presentes</span> · você fala como CEO</div>
      <div class="row" style="margin-top:8px;gap:6px">
        <button data-mt="ver">Ver a sala</button>
        <button data-mt="palco">Subir no palco (1ª pessoa)</button>
      </div>
    </div>
    <div class="panel-body"><div class="msgs">${msgs || empty}</div></div>
    <div class="panel-foot">
      <form class="chat-form">
        <textarea placeholder="Fale com a empresa… (Enter envia · Ctrl+M microfone)"></textarea>
        <button type="button" class="mic${mic.on ? ' rec' : ''}" data-act="mic" title="Falar pelo microfone (Ctrl+M)" aria-label="Microfone (Ctrl+M)" aria-pressed="${mic.on}">Mic</button>
        <button class="primary">Falar</button>
      </form>
      <div class="chat-tools">
        <select data-mt="modo" title="Quem responde">
          <option value="lideres"${taskMode === 'lideres' ? ' selected' : ''}>Respondem: diretoria e chefes</option>
          <option value="todos"${taskMode === 'todos' ? ' selected' : ''}>Respondem: todos</option>
          <option value="ninguem"${taskMode === 'ninguem' ? ' selected' : ''}>Só comunicar (ninguém responde)</option>
        </select>
        <button type="button" class="ghost sub" data-act="voz" aria-label="Ler respostas em voz alta" aria-pressed="${voiceState.ligada}">${voiceState.ligada ? 'Voz on' : 'Voz off'}</button>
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
    const textArg = ta.value.trim();
    if (!textArg) return;
    ta.value = '';
    speakInMeeting(textArg, false);
  });
  if (!scene.fp.on) ta.focus();
}

$('#meeting').addEventListener('change', (e) => {
  if ((e.target as any).dataset.mt === 'modo') try { localStorage.setItem('reuniaoModo', (e.target as any).value); } catch {}
});
$('#meeting').addEventListener('click', async (e) => {
  const mt = (e.target as any).closest('[data-mt]')?.dataset.mt;
  const act = (e.target as any).closest('[data-act]')?.dataset.act;
  if (act === 'mic') return mic.on ? stopMic() : startMic();
  if (act === 'voz') { voiceState.ligada = !voiceState.ligada; (e.target as any).closest('[data-act]').textContent = voiceState.ligada ? 'Voz on' : 'Voz off'; return; }
  if (mt === 'fechar') closeMeetingPanel();
  if (mt === 'ver') scene.goToMeeting(false);
  if (mt === 'palco') scene.goToMeeting(true);
  if (mt === 'encerrar') {
    if (!confirm('Encerrar a reunião? Todo mundo volta para a sua mesa (o que foi dito fica guardado como ata).')) return;
    try { await api('/reuniao/encerrar', { method: 'POST' }); } catch (err) { return toast(`Não consegui encerrar: ${err.message}`, 'erro'); }
    closeMeetingPanel();
    toast('Reunião encerrada. Todos voltando ao trabalho.');
  }
});

$('#sidebar').addEventListener('click', async (e) => {
  const tab = (e.target as any).closest('.tabs [data-tab]')?.dataset.tab;
  if (tab) { sidebarTab = tab; renderSidebar(); return; }
  const act = (e.target as any).closest('[data-act]')?.dataset.act;
  if (act === 'mic') return mic.on ? stopMic() : startMic();
  if (act === 'voz') {
    voiceState.ligada = !voiceState.ligada;
    if (!voiceState.ligada && selectedAgent) scene.setSpeaking(selectedAgent, false);
    (e.target as any).closest('[data-act]').textContent = voiceState.ligada ? 'Voz ligada' : 'Voz desligada';
    return;
  }
  if (act === 'close') closeSidebar();
  if (act === 'equipe') teamModal();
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
    msgs.map((m) => `<div class="msg ${m.role}${m.error ? ' erro' : ''}">${m.falado ? '' : ''}${m.role === 'assistant' ? md(m.content) : escape(m.content)}</div>`).join('') +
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
  return `<div class="task" data-task="${t.id}" role="button" tabindex="0" aria-label="Abrir tarefa ${escape(t.title ?? "")}">
    <div class="t">${escape(t.title)}</div>
    <div class="m"><span class="chip st-${t.status}">${STATUS[t.status]}</span> ${escape(a?.name ?? '—')}${by} · ${ago(t.updatedAt)}${t.files?.length ? ' · arquivos' : ''}</div>
  </div>`;
}

// ---------- quadro de tarefas ----------
function toggleBoard() {
  const b = $('#board');
  b.classList.toggle('hidden');
  if (!b.classList.contains('hidden')) { closeSidebar(); renderBoard(); }
}
const MAX_CARDS_PER_COLUMN = 40;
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
      <h2>Quadro de tarefas</h2>
      <button data-act="new-task" class="primary">＋ Nova tarefa</button>
      <button data-act="clear-done">Limpar concluídas</button>
      <button class="ghost" data-act="close">✕</button>
    </div></div>
    <div class="columns">${cols.map(([name, sts]) => {
      const ts = sorted.filter((t) => sts.includes(t.status));
      // o histórico cresce sem fim: desenha só as mais recentes de cada coluna
      const views = ts.slice(0, MAX_CARDS_PER_COLUMN);
      const rest = ts.length - views.length;
      return `<div class="col"><h3>${name}<span class="sub">${ts.length}</span></h3>${views.map(taskCard).join('')}${rest > 0 ? `<div class="mais">+${rest} mais antigas (use "Limpar concluídas")</div>` : ''}</div>`;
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


const colorPicker = (current) => `<div class="colors">${COLORS.map((c) =>
  `<label><input type="radio" name="color" value="${c}" aria-label="Cor ${c}" ${c === current ? 'checked' : ''}><span style="background:${c}"></span></label>`).join('')}</div>`;

// Grupo = edifício do campus. O Central tem andares fixos: só a Diretoria fica nele.
function groupOptions(d) {
  const currentOne = d?.grupo ?? '';
  const groupList = (state.grupos ?? []).filter((g) => g.id !== 'central' || d?.id === 'dep_diretoria');
  return `<option value="">Sem grupo (edifício de expansão)</option>` + groupList
    .map((g) => `<option value="${escape(g.id)}" ${g.id === currentOne ? 'selected' : ''}>${escape(g.nome)}</option>`).join('');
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
      <label class="f">Edifício (grupo)</label><select name="grupo">${groupOptions(d)}</select>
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
        const newValue = await api('/agents', { method: 'POST', body });
        toast(`${newValue.name} foi contratado(a)!`);
        setTimeout(() => openAgent(newValue.id), 600);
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
      <select name="modo"><option value="urgente">Urgente: Claude, rápido (gasta cota)</option><option value="normal" selected>Normal: cérebro do cargo</option><option value="prazo">Tem prazo: IA local, sem custo (uma por vez)</option></select>
      <label class="f">Prazo (opcional)</label><input type="date" name="prazo">
      <label class="f">Qual IA faz</label>${modelSelect('', 'model', 'Automática (pela urgência e pelo cargo)')}
      <div class="sub" style="margin-top:8px">Dica: tarefas amplas vão para a Isadora (Diretoria). Ela aciona os chefes, que passam para os braços direitos e para as salas.</div>`,
    foot: '<button class="primary">Atribuir</button>',
    onSubmit: async (f) => {
      const t = await api('/tasks', { method: 'POST', body: Object.fromEntries(f) });
      toast(`Tarefa enviada para ${agent(t.agentId)?.name ?? '?'}${modeLabel(t)}`);
    },
  });
}

let openTask = null; // { id, updatedAt } do detalhe aberto
function updateOpenTask() {
  if (!openTask || !document.querySelector('#modal-root .modal[data-tarefa]')) return (openTask = null);
  const t = state.tasks.find((x) => x.id === openTask.id);
  const busy = document.activeElement?.closest?.('#modal-root') && ['SELECT', 'INPUT', 'TEXTAREA'].includes((document.activeElement as HTMLElement).tagName);
  if (t && t.updatedAt !== openTask.updatedAt && !busy) taskModal(t.id, true);
}
const statusText = (t) => ({
  pendente: 'Na fila, ainda não começou.',
  em_andamento: `Trabalhando nisso… (última ação ${ago(t.log.at(-1)?.at ?? t.updatedAt)})`,
  aguardando: 'Esperando um colega terminar a parte dele.',
  erro: 'Falhou: veja o motivo na linha do tempo e use "Tentar de novo".',
  interrompida: 'Interrompida (o app foi fechado no meio). Use "Tentar de novo".',
}[t.status] ?? 'Sem resultado.');
async function taskModal(id, updating = false) {
  let t;
  try { t = await api(`/tasks/${id}`); } catch (err) { if (!updating) toast(`Não consegui abrir a tarefa: ${err.message}`, 'erro'); return; }
  openTask = { id, updatedAt: t.updatedAt };
  const a = agent(t.agentId);
  modal({
    title: escape(t.title),
    wide: true,
    body: `
      <div class="sub" style="margin:8px 0"><span class="chip st-${t.status}">${STATUS[t.status]}</span> · ${escape(a?.name ?? '—')} (${escape(a?.role ?? '')}) · criada ${ago(t.createdAt)}</div>
      ${t.description ? `<p style="white-space:pre-wrap">${escape(t.description)}</p>` : ''}
      ${t.parentId ? `<p class="sub">Parte de outra tarefa. <a href="#" data-goto="${t.parentId}">Ver tarefa principal</a></p>` : ''}
      ${t.subtasks.length ? `<h3 style="font-size:14px">Colaborações</h3>${t.subtasks.map(taskCard).join('')}` : ''}
      ${t.files?.length ? `<h3 style="font-size:14px">Entregas</h3>${t.files.map((f) => `<button type="button" data-file="${escape(f)}">${escape(f)}</button> `).join('')}` : ''}
      <h3 style="font-size:14px">Resultado</h3>
      <div class="md">${t.result ? md(t.result) : `<span class="sub">${statusText(t)}</span>`}</div>
      ${['erro', 'interrompida'].includes(t.status) ? `<h3 style="font-size:14px">Tentar de novo com</h3>
        <div style="display:flex;gap:6px"><select name="agentId" style="flex:1">${state.agents.map((x) => `<option value="${x.id}" ${x.id === t.agentId ? 'selected' : ''}>${escape(x.name)} — ${escape(x.role)}</option>`).join('')}</select>
        <div style="flex:1">${modelSelect(t.model ?? '', 'model', 'IA: automática')}</div></div>` : ''}
      <div class="sub">${t.model ? `IA escolhida: ${escape(t.model)}` : 'IA automática'}${t.modo && t.modo !== 'normal' ? ` · ${t.modo === 'urgente' ? 'urgente' : 'com prazo'}` : ''}${t.prazo ? ` · prazo ${new Date(t.prazo).toLocaleDateString('pt-BR')}` : ''}</div>
      <h3 style="font-size:14px">Linha do tempo</h3>
      <div class="log">${timelineHtml(t.log)}</div>`,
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
      if (file) deliverablesModal(file);
    }),
  });
}

async function deliverablesModal(open?) {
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

// Primeiro uso: ao abrir Conexões no meio do assistente, ele volta no passo seguinte quando Conexões fecha.
function startOnboarding(step = 1) {
  onboardingModal(state.settings, () => {
    connectionsModal().catch((e) => toast(e.message, 'erro'));
    const root = $('#modal-root');
    const obs = new MutationObserver(() => {
      if (root.innerHTML || state.settings.onboarded) return;
      obs.disconnect();
      startOnboarding(3);
    });
    setTimeout(() => obs.observe(root, { childList: true }), 0);
  }, () => api('/state').then((s) => { state = s; render(); }), step);
}

async function helpModal() {
  const { versao } = await api('/versao');
  modal({
    title: 'Ajuda',
    body: `<p><b>${escape(state.settings.companyName || 'Keita Enterprise')}</b> · Keita Enterprise versão <b>${escape(versao)}</b></p>
      <ul><li>Clique em um funcionário no 3D para conversar com ele.</li>
      <li><b>Nova tarefa</b> manda trabalho para a equipe; acompanhe no quadro.</li>
      <li>Em <b>Conexões</b> você liga as IAs (Gemini grátis, Ollama ou assinaturas).</li>
      <li>Em <b>Configurações</b> ficam o nome, a acessibilidade e o modo PC fraco.</li></ul>
      <p class="sub">Encontrou um problema? Copie o diagnóstico e mande junto com a descrição do que aconteceu. Ele leva a versão, o estado das IAs e o fim do log, <b>nunca</b> as suas chaves.</p>`,
    foot: '<button type="button" data-atalhos>Atalhos do teclado</button><button type="button" data-diag>Copiar diagnóstico</button><button class="primary">Fechar</button>',
    onOpen: (form) => { $('[data-atalhos]', form).addEventListener('click', () => setTimeout(shortcutsModal)); $('[data-diag]', form).addEventListener('click', async () => {
      try {
        const r = await fetch('/api/diagnostico', { headers: { 'X-Keita': '1' } });
        await navigator.clipboard.writeText(await r.text());
        toast('Diagnóstico copiado. Cole na sua mensagem de ajuda.');
      } catch (err) { toast(`Não consegui copiar: ${err.message}`, 'erro'); }
    }); },
  });
}

// ---------- atalhos de teclado ----------
function shortcutsModal() {
  document.querySelector<HTMLElement>('#modal-root .modal-x, #modal-root [data-close]')?.click();
  modal({
    title: 'Atalhos do teclado',
    body: `<p class="sub">Os atalhos com <kbd>Alt</kbd> ou <kbd>Ctrl</kbd> funcionam até enquanto você digita. Tab e Shift + Tab andam entre os botões; Enter ou Espaço apertam.</p>${shortcutsTable(escape, prefs.singleKeys)}`,
    foot: '<button class="primary">Fechar</button>',
  });
}

/** Áreas da tela para o F6: topo, menu, cena/painel e o painel lateral aberto. */
function cycleRegion(back: boolean) {
  const regions = ['.topbar', '.rail', '#scene', '#sidebar', '#meeting', '#board', '.base']
    .map((s) => document.querySelector<HTMLElement>(s))
    .filter((el) => el && !el.classList.contains('hidden') && el.offsetParent !== null);
  if (!regions.length) return;
  const cur = regions.findIndex((r) => r.contains(document.activeElement));
  const next = regions[(cur + (back ? -1 : 1) + regions.length) % regions.length];
  const target = next.querySelector<HTMLElement>('button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? next;
  if (target === next && !next.hasAttribute('tabindex')) next.tabIndex = -1;
  target.focus();
}

function runShortcut(id: string) {
  if (id === 'ajuda-atalhos') return shortcutsModal();
  if (id === 'regiao' || id === 'regiao-volta') return cycleRegion(id === 'regiao-volta');
  if (id.startsWith('modo-')) {
    const b = document.querySelector<HTMLButtonElement>(`[data-modo="${id.slice(5)}"]`);
    if (!b || b.disabled) return;
    return setMode(b.dataset.modo);
  }
  if (id === 'settings') return document.querySelector<HTMLElement>('.topbar [data-action="settings"]')?.click();
  if (id === 'tasks') return document.querySelector<HTMLElement>('.rail [data-action="tasks"]')?.click();
  menuAction({ target: document.querySelector(`.rail [data-action="${id}"]`) ?? document.body });
}

addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.repeat) return;
  const s = matchShortcut(e, isTyping(document.activeElement), prefs.singleKeys);
  if (!s || s.id === 'equipe') return; // Ctrl+K já tem o seu
  const modalOpen = !!document.querySelector('#modal-root')?.children.length;
  if (modalOpen && s.id !== 'ajuda-atalhos') return;
  e.preventDefault();
  runShortcut(s.id);
});

/** Diz aos leitores de tela qual atalho cada botão tem. */
for (const s of SHORTCUTS) {
  if (s.info || !s.aria) continue;
  const sel = s.id.startsWith('modo-') ? `[data-modo="${s.id.slice(5)}"]` : `[data-action="${s.id}"]`;
  document.querySelectorAll<HTMLElement>(sel).forEach((el) => {
    const prev = el.getAttribute('aria-keyshortcuts');
    el.setAttribute('aria-keyshortcuts', prev ? `${prev} ${s.aria}` : s.aria);
    if (el.title && !el.title.includes('(')) el.title = `${el.title} (${s.keys})`;
    else if (!el.title) el.title = `${s.label} (${s.keys})`;
  });
}

function settingsModal() {
  modal({
    title: 'Configurações da empresa',
    body: `
      <label class="f">Nome da empresa</label><input name="companyName" maxlength="40" value="${escape(state.settings.companyName ?? '')}">
      <label class="f">Cor da empresa</label><input type="color" name="companyColor" value="${escape(state.settings.companyColor || '#6366f1')}">
      <label class="f">Como os agentes devem te chamar?</label><input name="ownerName" value="${escape(state.settings.ownerName)}">
      <label class="f">Contexto sobre você (todos os agentes leem isso)</label>
      <textarea name="context" style="min-height:120px">${escape(state.settings.context)}</textarea>
      <fieldset><legend class="f">Acessibilidade e desempenho (só neste computador)</legend>${prefsFields(prefs)}</fieldset>
      <label class="check"><input type="checkbox" name="codeEditing" ${state.settings.codeEditing ? 'checked' : ''}> Permitir que agentes editem código</label>
      <p class="sub aviso">Atenção: com isso ligado, agentes de Projetos e Arquitetura podem criar e alterar arquivos nas pastas de projeto liberadas. Cada mudança vira um commit e dá para desfazer, mas revise o que eles fizerem.</p>
      <label class="f">Cofre do Obsidian (pasta)</label><input name="obsidianVault" value="${escape(state.settings.obsidianVault)}" placeholder="C:\\Users\\voce\\Documents\\obsidian">
      <label class="f">Cérebro padrão dos funcionários em "Automático"</label>
      ${modelSelect(state.settings.defaultModel ?? '').replace('name="model"', 'name="defaultModel"')}
      <label class="f">Departamentos</label>
      ${state.departments.map((d) => `<div class="deptrow"><span class="sw" style="background:${d.color}"></span><b>${escape(d.name)}</b>
        <span class="sub">${state.rooms.filter((r) => r.departmentId === d.id).length} salas · ${state.agents.filter((a) => a.departmentId === d.id).length} func.</span>
        <button type="button" data-dep="${d.id}">Editar</button></div>`).join('')}
      <p class="sub">IA local (Ollama): ${models.providers.ollama.online ? 'ligada' : 'desligada'} · Gemini: ${models.providers.gemini.configured ? 'configurado' : 'sem chave (GEMINI_API_KEY no .env)'} · Claude Pro: ${models.providers.claude?.available ? 'instalado' : 'não conectado (veja Conexões)'} · Copilot: ${models.providers.copilot?.available ? 'instalado' : 'não instalado'} · Gemini (agy): ${models.providers.agy?.available ? 'instalado' : 'não instalado'}</p>`,
    foot: '<button class="primary">Salvar</button>',
    onSubmit: async (f) => {
      prefs = prefsFromForm(f, prefs);
      savePrefs(prefs);
      usePrefs();
      const { fontScale, contrast, reduceMotion, lowPower, ...rest } = Object.fromEntries(f);
      await api('/settings', { method: 'PATCH', body: { ...rest, codeEditing: f.get('codeEditing') === 'on' } });
      await loadModels();
    },
    onOpen: (form) => form.addEventListener('click', (e) => {
      const d = (e.target as any).closest('[data-dep]')?.dataset.dep;
      if (d) deptModal(dept(d));
    }),
  });
}

// ---------- utilidades ----------
const modeLabel = (t) => (t?.modo === 'prazo' ? ' · fila da IA local (sem custo)' : t?.modo === 'urgente' ? ' · urgente' : '');

/** Aviso fixo quando o servidor some (ou não abriu). */
function offline(on, msg = 'Sem conexão com o servidor, tentando reconectar…', withButton = false) {
  let el = $('#sem-conexao');
  if (!on) return el?.remove();
  if (!el) { el = document.createElement('div'); el.id = 'sem-conexao'; el.setAttribute('role', 'alert'); document.body.append(el); }
  el.innerHTML = `${escape(msg)}${withButton ? ' <button type="button" onclick="location.reload()">Tentar de novo</button>' : ''}`;
}

// prazo de 2 dias ou mais com urgência "Normal": avisa que vai para a IA local
document.addEventListener('input', (e) => {
  const f = (e.target as any).form;
  if (!f || !['prazo', 'modo'].includes((e.target as any).name) || !f.querySelector('[name=prazo]')) return;
  const deadline = f.querySelector('[name=prazo]').value, modeName = f.querySelector('[name=modo]')?.value;
  const days = deadline ? (Date.parse(`${deadline}T23:59`) - Date.now()) / 86400000 : 0;
  let hintText = f.querySelector('.dica-prazo');
  if (!hintText) { hintText = document.createElement('div'); hintText.className = 'sub dica-prazo'; f.querySelector('[name=prazo]').insertAdjacentElement('afterend', hintText); }
  hintText.textContent = modeName === 'normal' && days >= 2 ? 'Com esse prazo, a tarefa vai para a IA local (sem custo, mais lenta). Marque "Urgente" se precisar logo.' : '';
});

// reunião rodando com o painel fechado: barra para voltar ou encerrar
function meetingBar() {
  const shouldShow = !!state?.reuniao?.ativa && !meetingOpen;
  let el = $('#reuniao-barra');
  if (!shouldShow) return el?.remove();
  if (!el) {
    el = document.createElement('div');
    el.id = 'reuniao-barra';
    el.innerHTML = 'Reunião em andamento <button type="button" data-rb="voltar">Voltar</button> <button type="button" data-rb="encerrar" class="danger">Encerrar</button>';
    el.addEventListener('click', async (e) => {
      const b = (e.target as any).closest('[data-rb]')?.dataset.rb;
      if (b === 'voltar') openMeeting();
      if (b === 'encerrar' && confirm('Encerrar a reunião? Todo mundo volta para a sua mesa.')) {
        try { await api('/reuniao/encerrar', { method: 'POST' }); toast('Reunião encerrada.'); } catch (err) { toast(err.message, 'erro'); }
      }
    });
    document.body.append(el);
  }
}


init().catch((e) => offline(true, `Não consegui falar com o servidor (${e.message}).`, true));

// troca a IA do funcionário direto no cabeçalho do painel
$('#sidebar').addEventListener('change', async (e) => {
  if ((e.target as any).name !== 'cerebro-agente' || !selectedAgent) return;
  try { await switchBrain(selectedAgent, (e.target as any).value); renderSidebar(true); } catch (err) { toast(err.message, 'erro'); }
});

// Teclado: Enter/Espaço abre o cartão de tarefa focado
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target as HTMLElement;
  if (!el?.matches?.('.task[data-task]')) return;
  e.preventDefault();
  taskModal(el.dataset.task);
});
