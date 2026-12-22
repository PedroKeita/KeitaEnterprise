import { voiceState } from '../voice.ts';
import { ic } from '../ui/kit.ts';
import { confirmDialog } from '../ui/confirm.ts';
import { $, api, toast, escape } from '../ui/util.ts';
import { ctx, dept, agent } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { closeSidebar } from './agent.ts';
import { startMic, stopMic, mic } from './mic.ts';

// ---------- all-hands meeting ----------
export let meetingInProgress = false, thinkingId = null, voiceQueue = Promise.resolve();
export const RANK_ORDER = { diretora: 0, chefe: 1, braco: 2, agente: 3 };
export const meetingMode = () => { try { return localStorage.getItem('reuniaoModo') || 'lideres'; } catch { return 'lideres'; } };

/** The 3D follows the server state: active meeting = everyone in the room. */
export function syncMeeting() {
  const isActive = !!ctx.state.reuniao?.ativa;
  if (isActive && !meetingInProgress) {
    meetingInProgress = true;
    const ids = [...ctx.state.agents].sort((a, b) => (RANK_ORDER[a.rank] ?? 3) - (RANK_ORDER[b.rank] ?? 3)).map((a) => a.id);
    scene.startMeeting(ids);
  } else if (!isActive && meetingInProgress) {
    meetingInProgress = false;
    scene.endMeeting();
    voiceState.parar();
    voiceQueue = Promise.resolve();
  }
  $('.btn-reuniao')?.classList.toggle('ativa', isActive);
  if (ctx.meetingOpen) renderMeeting(true);
}

export async function openMeeting() {
  if (!ctx.state.reuniao?.ativa) {
    try { await api('/reuniao/iniciar', { method: 'POST' }); } catch (err) { return toast(`Could not start the meeting: ${err.message}`, 'erro'); }
    toast('Everyone was called to the meeting room');
  }
  closeSidebar();
  ctx.meetingOpen = true;
  if (!scene.fp.on) scene.goToMeeting(false);
  renderMeeting();
}

export function closeMeetingPanel() {
  if (!ctx.meetingOpen) return;
  ctx.meetingOpen = false;
  setTimeout(meetingBar);
  stopMic(true);
  $('#meeting').classList.add('hidden');
}

export function meetingEvent(ev) {
  if (ev.acao === 'pensando') { thinkingId = ev.agentId; scene.setThinking(ev.agentId, true); }
  if (ev.acao === 'pronto') { thinkingId = null; scene.setThinking(null, false); }
  if (ev.acao === 'fala' && ev.msg.from !== 'ceo') {
    thinkingId = null;
    scene.setThinking(null, false);
    const id = ev.msg.from;
    scene.speech(id, ev.msg.text.length > 90 ? ev.msg.text.slice(0, 90) + '…' : ev.msg.text, 8);
    if (voiceState.ligada) {
      voiceQueue = voiceQueue.then(() => (ctx.state.reuniao?.ativa ? voiceState.falar(agent(id) ?? { id, name: '' }, ev.msg.text, {
        onStart: () => scene.setSpeaking(id, true),
        onEnd: () => scene.setSpeaking(id, false),
        onWord: () => scene.pulseMouth(id),
      }) : null));
    }
  }
  if (ev.acao === 'fim') closeMeetingPanel();
  if (ctx.meetingOpen) renderMeeting(true);
}

export async function speakInMeeting(textArg, spokenText = false) {
  try {
    await api('/reuniao/falar', { method: 'POST', body: { texto: textArg, falado: spokenText, modo: meetingMode() } });
  } catch (err) {
    toast(err.message, 'erro');
  }
}

export function renderMeeting(soft = false) {
  const el = $('#meeting');
  el.classList.remove('hidden');
  const r = ctx.state.reuniao ?? { mensagens: [] };
  const owner = ctx.state.settings.ownerName || 'CEO';
  const msgs = r.mensagens.map((m) => {
    if (m.from === 'ceo') return `<div class="msg user">${m.falado ? '' : ''}${escape(m.text)}</div>`;
    const a = agent(m.from), d = a && dept(a.departmentId);
    return `<div class="msg assistant"><div class="quem" style="color:${d?.color ?? '#475569'}">${escape(a?.name ?? 'Someone')} <span>${escape(a?.role ?? '')}</span></div>${escape(m.text)}</div>`;
  }).join('') + (thinkingId ? `<div class="msg assistant typing">${escape(agent(thinkingId)?.name ?? '')} is thinking…</div>` : '');
  const empty = `<div class="sub" style="padding:6px 2px">You are the CEO, ${escape(owner)}. Talk to the whole company: make announcements, ask for opinions or call someone by name. Who answers depends on the option below.</div>`;
  if (soft && el.dataset.built) {
    const box = $('.msgs', el);
    const endAt = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
    box.innerHTML = msgs || empty;
    if (endAt) box.scrollTop = box.scrollHeight;
    $('.presentes', el).textContent = `${ctx.state.agents.length} presentes`;
    return;
  }
  el.dataset.built = '1';
  const taskMode = meetingMode();
  el.innerHTML = `
    <div class="panel-head">
      <div class="row"><h2>General meeting</h2><button class="ghost" data-mt="fechar" title="Hide the panel (the meeting goes on)">${ic('x')}</button></div>
      <div class="sub"><span class="presentes">${ctx.state.agents.length} present</span> · you speak as CEO</div>
      <div class="row" style="margin-top:8px;gap:6px">
        <button data-mt="ver">See the room</button>
        <button data-mt="palco">Go on stage (first person)</button>
      </div>
    </div>
    <div class="panel-body"><div class="msgs">${msgs || empty}</div></div>
    <div class="panel-foot">
      <form class="chat-form">
        <textarea placeholder="Talk to the company… (Enter sends · hold Ctrl+Space to dictate)"></textarea>
        <button type="button" class="mic${mic.on ? ' rec' : ''}" data-act="mic" title="Dictate (hold Ctrl+Space)" aria-label="Dictate (hold Ctrl+Space)" aria-pressed="${mic.on}">Mic</button>
        <button class="primary">Speak</button>
      </form>
      <div class="chat-tools">
        <select data-mt="modo" title="Who answers">
          <option value="lideres"${taskMode === 'lideres' ? ' selected' : ''}>Answering: board and heads</option>
          <option value="todos"${taskMode === 'todos' ? ' selected' : ''}>Answering: everyone</option>
          <option value="ninguem"${taskMode === 'ninguem' ? ' selected' : ''}>Announce only (nobody answers)</option>
        </select>
        <button type="button" class="ghost sub" data-act="voz" aria-label="Read answers aloud" aria-pressed="${voiceState.ligada}">${voiceState.ligada ? 'Voice on' : 'Voice off'}</button>
        <span class="mic-status sub"></span>
        <button type="button" class="danger" data-mt="encerrar">End</button>
      </div>
      <div class="sub" style="font-size:11px;margin-top:4px">Tip: say someone's name (e.g. "Marina, what do you think?") so only that person answers.</div>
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
  if (act === 'voz') { voiceState.ligada = !voiceState.ligada; (e.target as any).closest('[data-act]').textContent = voiceState.ligada ? 'Voice on' : 'Voice off'; return; }
  if (mt === 'fechar') closeMeetingPanel();
  if (mt === 'ver') scene.goToMeeting(false);
  if (mt === 'palco') scene.goToMeeting(true);
  if (mt === 'encerrar') {
    if (!(await confirmDialog({ title: 'End the meeting?', text: 'Everyone goes back to their desk. What was said is kept as minutes.', confirm: 'End meeting', cancel: 'Keep meeting' }))) return;
    let r;
    try { r = await api('/reuniao/encerrar', { method: 'POST' }); } catch (err) { return toast(`Could not end it: ${err.message}`, 'erro'); }
    closeMeetingPanel();
    // W36: the minutes are saved in Deliverables
    toast(r?.ata ? 'Meeting ended. The minutes are in Deliverables.' : 'Meeting ended. Everyone is going back to work.', 'ok', r?.ata ? { label: 'Open', run: () => import('../app/router.ts').then((m) => m.go('/deliverables')) } : undefined);
  }
});

// meeting running with the panel closed: a bar to go back or end it
export function meetingBar() {
  const shouldShow = !!ctx.state?.reuniao?.ativa && !ctx.meetingOpen;
  let el = $('#reuniao-barra');
  if (!shouldShow) return el?.remove();
  if (!el) {
    el = document.createElement('div');
    el.id = 'reuniao-barra';
    el.innerHTML = 'Meeting in progress <button type="button" data-rb="voltar">Back</button> <button type="button" data-rb="encerrar" class="danger">End</button>';
    el.addEventListener('click', async (e) => {
      const b = (e.target as any).closest('[data-rb]')?.dataset.rb;
      if (b === 'voltar') openMeeting();
      if (b === 'encerrar' && await confirmDialog({ title: 'End the meeting?', text: 'Everyone goes back to their desk. What was said is kept as minutes.', confirm: 'End meeting', cancel: 'Keep meeting' })) {
        try { await api('/reuniao/encerrar', { method: 'POST' }); toast('Meeting ended.'); } catch (err) { toast(err.message, 'erro'); }
      }
    });
    document.body.append(el);
  }
}
