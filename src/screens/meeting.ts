import { voiceState } from '../voice.ts';
import { $, api, toast, escape } from '../ui/util.ts';
import { ctx, dept, agent } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { closeSidebar } from './agent.ts';
import { startMic, stopMic, mic } from './mic.ts';

// ---------- reunião geral ----------
export let meetingInProgress = false, thinkingId = null, voiceQueue = Promise.resolve();
export const RANK_ORDER = { diretora: 0, chefe: 1, braco: 2, agente: 3 };
export const meetingMode = () => { try { return localStorage.getItem('reuniaoModo') || 'lideres'; } catch { return 'lideres'; } };

/** O 3D acompanha o estado do servidor: reunião ativa = todo mundo na sala. */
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
    try { await api('/reuniao/iniciar', { method: 'POST' }); } catch (err) { return toast(`Não consegui começar a reunião: ${err.message}`, 'erro'); }
    toast('Todo mundo foi chamado para a sala de reunião');
  }
  closeSidebar();
  $('#board').classList.add('hidden');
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
    return `<div class="msg assistant"><div class="quem" style="color:${d?.color ?? '#475569'}">${escape(a?.name ?? 'Alguém')} <span>${escape(a?.role ?? '')}</span></div>${escape(m.text)}</div>`;
  }).join('') + (thinkingId ? `<div class="msg assistant typing">${escape(agent(thinkingId)?.name ?? '')} está pensando…</div>` : '');
  const empty = `<div class="sub" style="padding:6px 2px">Você é o CEO, ${escape(owner)}. Fale com a empresa toda: dê avisos, peça opiniões ou chame alguém pelo nome. Quem responde depende da opção lá embaixo.</div>`;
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
      <div class="row"><h2>Reunião geral</h2><button class="ghost" data-mt="fechar" title="Esconder o painel (a reunião continua)">✕</button></div>
      <div class="sub"><span class="presentes">${ctx.state.agents.length} presentes</span> · você fala como CEO</div>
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

// reunião rodando com o painel fechado: barra para voltar ou encerrar
export function meetingBar() {
  const shouldShow = !!ctx.state?.reuniao?.ativa && !ctx.meetingOpen;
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
