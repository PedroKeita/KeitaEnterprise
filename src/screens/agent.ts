import { voiceState } from '../voice.ts';
import { ic } from '../ui/kit.ts';
import { confirmDialog } from '../ui/confirm.ts';
import { $, RANKS, api, toast, md, escape } from '../ui/util.ts';
import { ctx, dept, agent, room } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { modelSelect, modeLabel } from '../app/data.ts';
import { whereIs, switchBrain, teamModal, agentModal } from './team.ts';
import { startMic, stopMic, mic } from './mic.ts';
import { closeMeetingPanel } from './meeting.ts';
import { taskList, taskModal } from './tasks.ts';
import { closeTaskPanel } from './taskPanel.ts';

let sidebarTab = 'chat';
const chatCache = {};
const pendingChat = new Set();

// ---------- employee panel ----------
export async function openAgent(id) {
  closeTaskPanel();
  if (ctx.selectedAgent !== id) { voiceState.parar(); stopMic(true); }
  closeMeetingPanel();
  ctx.selectedAgent = id;
  scene.select(id);
  scene.focus(id);
  if (!chatCache[id]) {
    try { chatCache[id] = await api(`/agents/${id}/chat`); } catch (err) { chatCache[id] = []; toast(`Could not load the chat: ${err.message}`, 'erro'); }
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
          <div class="sub">${RANKS[a.rank] ?? ''} · ${escape(a.role)} · <span class="chip">${escape(({ livre: 'free', trabalhando: 'working', pensando: 'thinking', falando: 'talking', aguardando: 'waiting for a colleague', reuniao: 'in a meeting' })[a.status] ?? a.status ?? '')}</span></div>
          <div class="sub" style="font-size:12px">${escape(d?.name)} · ${escape(room(a.roomId)?.name ?? 'Management')} · ${escape(whereIs(a))}</div>
          <div class="sub cerebro" style="font-size:12px">${modelSelect(a.model ?? '', 'cerebro-agente')} <span title="AI in use now">${escape(ctx.models.brains[a.id] ?? '…')}</span></div>
        </div>
        <button class="ghost" data-act="edit" title="Edit" aria-label="Edit employee">Edit</button>
        <button class="ghost" data-act="close" title="Close" aria-label="Close panel">${ic('x')}</button>
      </div>
    </div>
    <div class="tabs">
      <button data-tab="chat" class="${sidebarTab === 'chat' ? 'on' : ''}">Chat</button>
      <button data-tab="tasks" class="${sidebarTab === 'tasks' ? 'on' : ''}">Tasks (${ctx.state.tasks.filter((t) => t.agentId === a.id).length})</button>
      <button data-tab="memory" class="${sidebarTab === 'memory' ? 'on' : ''}">Memory</button>
    </div>`;

  if (soft && sb.dataset.agent === a.id && sb.dataset.curTab === sidebarTab) {
    // update only the header/list without erasing what is being typed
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
          <textarea placeholder="Talk to ${escape(a.name)}… (Enter sends · hold Ctrl+Space to dictate)"></textarea>
          <button type="button" class="mic${mic.on ? ' rec' : ''}" data-act="mic" title="Dictate (hold Ctrl+Space)" aria-label="Dictate (hold Ctrl+Space)" aria-pressed="${mic.on}">Mic</button>
          <button class="primary">Send</button>
        </form>
        <div class="chat-tools">
          <button type="button" class="ghost sub" data-act="voz" title="Read answers aloud">${voiceState.ligada ? 'Voice on' : 'Voice off'}</button>
          <span class="mic-status sub"></span>
          <button class="ghost sub" data-act="clear-chat">Clear chat</button>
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
  } else if (sidebarTab === 'memory') {
    // what the agent remembers (V2 / O8): one fact per line, newest first; the owner edits it
    sb.innerHTML = head + `
      <div class="panel-body">
        <form class="memory-form">
          <label class="f" for="memory-text">What ${escape(a.name)} remembers</label>
          <textarea id="memory-text" name="text" rows="14" class="text-mono" placeholder="- 2026-12-21 You prefer short reports"></textarea>
          <p class="sub">One fact per line, newest first. ${escape(a.name)} adds facts with the "lembrar" tool and reads the first 200 lines in every task and chat.</p>
          <div style="text-align:right"><button class="primary">Save memory</button></div>
        </form>
      </div>`;
    const form = $('.memory-form', sb), ta = $('textarea', form) as HTMLTextAreaElement;
    api(`/agents/${a.id}/memoria`).then((r) => { ta.value = r.text ?? ''; }).catch((err) => toast(err.message, 'erro'));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      try { await api(`/agents/${a.id}/memoria`, { method: 'PUT', body: { text: ta.value } }); toast('Memory saved', 'ok'); } catch (err) { toast(err.message, 'erro'); }
    });
  } else {
    sb.innerHTML = head + `
      <div class="panel-body">
        <form class="task-form">
          <label class="f">New task for ${escape(a.name)}</label>
          <input name="title" placeholder="Title (e.g.: Build an exam schedule)" required>
          <textarea name="description" placeholder="Details, context, deadlines…" style="margin-top:6px"></textarea>
          <div style="display:flex;gap:6px;margin-top:6px"><select name="modo" style="flex:1"><option value="urgente">Urgent (Claude)</option><option value="normal" selected>Normal</option><option value="prazo">With deadline (local, free)</option></select><input type="date" name="prazo" style="flex:1"></div>
          <div style="margin-top:6px">${modelSelect('', 'model', 'AI: automatic (by urgency)')}</div>
          <div style="text-align:right;margin-top:8px"><button class="primary">Assign task</button></div>
        </form>
        <h3 style="font-size:14px;margin:18px 0 8px">History</h3>
        <div class="agent-tasks">${taskList(a.id)}</div>
      </div>`;
    $('.task-form', sb).addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const btn = e.target.querySelector('button.primary');
      try {
        btn.disabled = true; btn.textContent = 'Sending…';
        const t = await api('/tasks', { method: 'POST', body: { agentId: a.id, title: f.get('title'), description: f.get('description'), modo: f.get('modo'), prazo: f.get('prazo'), model: f.get('model') } });
        e.target.reset();
        toast(`Task sent to ${a.name}${modeLabel(t)}`);
      } catch (err) { toast(err.message, 'erro'); } finally { btn.disabled = false; btn.textContent = 'Assign task'; }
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
    toast(`Message not sent: ${err.message}. The text is back in the box.`, 'erro');
    // give the text back so you can try again
    const ta = ctx.selectedAgent === id && $('#sidebar .chat-form textarea');
    if (ta && !ta.value.trim()) ta.value = text;
  }
  pendingChat.delete(id);
  try { chatCache[id] = await api(`/agents/${id}/chat`); } catch { chatCache[id] = chatCache[id].filter((m) => !(m.role === 'user' && m.content === text && !reply)); }
  if (ctx.selectedAgent === id) renderMsgs();
  // read the answer aloud, with the mouth moving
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
    (e.target as any).closest('[data-act]').textContent = voiceState.ligada ? 'Voice on' : 'Voice off';
    return;
  }
  if (act === 'close') closeSidebar();
  if (act === 'equipe') teamModal();
  if (act === 'edit') agentModal(agent(ctx.selectedAgent));
  if (act === 'clear-chat' && await confirmDialog({ title: 'Clear this conversation?', text: 'The messages are deleted. What the employee remembers stays. This cannot be undone.', confirm: 'Clear conversation', cancel: 'Keep conversation' })) {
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
  box.innerHTML = (msgs.length ? '' : `<div class="sub">Say hi to ${escape(a.name)}! Ask for help, ideas, or for them to create tasks for the team.</div>`) +
    msgs.map((m) => `<div class="msg ${m.role}${m.error ? ' erro' : ''}">${m.falado ? '' : ''}${m.role === 'assistant' ? md(m.content) : escape(m.content)}</div>`).join('') +
    (pendingChat.has(ctx.selectedAgent) ? `<div class="msg assistant typing">${escape(a.name)} is thinking…</div>` : '');
  box.parentElement.scrollTop = 1e9;
}

// switch the employee's AI right from the panel header
$('#sidebar').addEventListener('change', async (e) => {
  if ((e.target as any).name !== 'cerebro-agente' || !ctx.selectedAgent) return;
  try { await switchBrain(ctx.selectedAgent, (e.target as any).value); renderSidebar(true); } catch (err) { toast(err.message, 'erro'); }
});

