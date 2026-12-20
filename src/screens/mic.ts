import { Recorder, voiceState } from '../voice.ts';
import { $, api, toast } from '../ui/util.ts';
import { ctx } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { sendMessage } from './agent.ts';
import { speakInMeeting } from './meeting.ts';

// ---------- microfone ----------
export const mic = { on: false, busy: false, rec: null };
export function micUI(status = '') {
  document.querySelectorAll<HTMLElement>('[data-act="mic"]').forEach((b) => { b.setAttribute('aria-pressed', String(mic.on)); b.classList.toggle('rec', mic.on); b.classList.toggle('busy', mic.busy); });
  document.querySelectorAll<HTMLElement>('.mic-status').forEach((st) => { st.textContent = status; });
}
export async function startMic() {
  if (mic.on || mic.busy || (!ctx.selectedAgent && !ctx.meetingOpen)) return;
  voiceState.parar();
  if (ctx.selectedAgent) scene.setSpeaking(ctx.selectedAgent, false);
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
export async function stopMic(discard = false) {
  if (!mic.on) return;
  mic.on = false;
  const id = ctx.meetingOpen ? 'reuniao' : ctx.selectedAgent;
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
    if (textValue && id === 'reuniao' && ctx.meetingOpen) speakInMeeting(textValue, true);
    else if (textValue && ctx.selectedAgent === id) sendMessage(id, textValue, true);
  } catch (err) {
    mic.busy = false;
    micUI('');
    toast(err.message, 'erro');
  }
}
addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'm' && (ctx.selectedAgent || ctx.meetingOpen)) {
    e.preventDefault();
    mic.on ? stopMic() : startMic();
  } else if (e.key === 'Escape' && voiceState.atual) {
    voiceState.parar();
  }
});
