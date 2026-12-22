import { Recorder, voiceState } from '../voice.ts';
import { $, api, toast } from '../ui/util.ts';
import { ctx } from '../app/ctx.ts';
import { scene } from '../app/scene.ts';
import { sendMessage } from './agent.ts';
import { speakInMeeting } from './meeting.ts';

// ---------- microphone ----------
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
    return toast(`Could not use the microphone: ${err.message}`, 'erro');
  }
  mic.on = true;
  micUI('Listening… speak and pause to send');
}
export async function stopMic(discard = false) {
  if (!mic.on) return;
  mic.on = false;
  const id = ctx.meetingOpen ? 'reuniao' : ctx.selectedAgent;
  const audio = await mic.rec.stop();
  mic.rec = null;
  if (discard || !audio || !id) return micUI('');
  mic.busy = true;
  micUI('Transcribing…');
  try {
    const r = await fetch('/api/transcrever', { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Keita': '1' }, body: audio });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.statusText);
    const textValue = (j.texto || '').trim();
    mic.busy = false;
    micUI(textValue ? '' : 'I didn\'t catch anything, try again.');
    if (textValue && id === 'reuniao' && ctx.meetingOpen) speakInMeeting(textValue, true);
    else if (textValue && ctx.selectedAgent === id) sendMessage(id, textValue, true);
  } catch (err) {
    mic.busy = false;
    micUI('');
    toast(err.message, 'erro');
  }
}
// Ctrl + Space dictates while held (V2 handoff 15.1); letting go of either key sends what was said
let holding = false;
addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.code === 'Space' && (ctx.selectedAgent || ctx.meetingOpen)) {
    e.preventDefault();
    if (!e.repeat && !holding && !mic.on) { holding = true; startMic(); }
  } else if (e.key === 'Escape' && voiceState.atual) {
    voiceState.parar();
  }
});
addEventListener('keyup', (e) => {
  if (holding && (e.code === 'Space' || e.key === 'Control')) { holding = false; if (mic.on) stopMic(); }
});
addEventListener('blur', () => { if (holding) { holding = false; if (mic.on) stopMic(); } });
