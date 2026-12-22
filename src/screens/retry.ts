// Try again (Figma W11 "Continue with another AI", W12 "Task resumed"): choose the AI and the person, continue where
// it stopped (or start over), and undo within 10 seconds.
import { api, toast, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { go } from '../app/router.ts';

interface RetryChoice { agentId: string; model: string; fresh: boolean }

/** Runs the task again and offers Undo for 10 s: undo stops it after the current step. */
export async function retryWithUndo(t: any, choice: RetryChoice) {
  await api(`/tasks/${t.id}/retry`, { method: 'POST', body: choice });
  go(`/tasks/${encodeURIComponent(t.id)}`);
  const who = agent(choice.agentId)?.name ?? 'The agent';
  toast(`${who} is continuing${choice.fresh ? ' from zero' : ' where it stopped'}`, 'ok', {
    label: 'Undo',
    run: async () => {
      await api(`/tasks/${t.id}/pausar`, { method: 'POST' }).catch(() => {});
      toast('Stopped again. It stops after the step it is on; resume it when you want.');
    },
  });
}

/** The AIs to offer: the connected ones, each with whether it can be used now. */
function aiCards() {
  const cards: { id: string; name: string; note: string; off: boolean }[] = [];
  const opt = (p: string) => (ctx.models?.options ?? []).find((o) => o.id.startsWith(`${p}:`))?.id;
  for (const c of ctx.models?.cerebros ?? []) {
    const id = opt(c.id);
    if (!id) continue;
    cards.push({ id, name: String(c.nome).replace(/ (Pro|Max)$/, ''), note: c.estado === 'ok' ? 'Available' : c.estado === 'sem_cota' ? `No quota until ${new Date(c.volta).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}` : 'Not connected', off: c.estado !== 'ok' });
  }
  if (ctx.models?.providers?.gemini?.configured && opt('gemini')) cards.push({ id: opt('gemini')!, name: 'Gemini', note: 'Available · free', off: false });
  if (ctx.models?.providers?.ollama?.online && opt('ollama')) cards.push({ id: opt('ollama')!, name: 'Local AI', note: 'Slower · free', off: false });
  return cards;
}

export function retryModal(t: any) {
  const cards = aiCards();
  const first = cards.find((c) => !c.off && !String(t.model ?? '').startsWith(c.id.split(':')[0])) ?? cards.find((c) => !c.off);
  modal({
    title: 'Try again',
    body: `<p class="sub">${escape(t.title)}</p>
      <h3 class="text-label sub">Which AI?</h3>
      ${cards.length ? `<div class="ai-cards" role="radiogroup" aria-label="Which AI">${cards.map((c) => `<label class="ai-card${c.off ? ' off' : ''}"><input type="radio" name="model" value="${escape(c.id)}" ${c.id === first?.id ? 'checked' : ''} ${c.off ? 'disabled' : ''}><span><b>${escape(c.name)}</b><span class="sub">${escape(c.note)}</span></span></label>`).join('')}</div>`
        : '<p class="sub">No other AI is available now. Wait for the quota to come back, or connect an AI.</p>'}
      <h3 class="text-label sub">Who does it?</h3>
      <select name="agentId">${ctx.state.agents.map((a) => `<option value="${escape(a.id)}" ${a.id === t.agentId ? 'selected' : ''}>${escape(a.name)} · ${escape(dept(a.departmentId)?.name ?? '')}</option>`).join('')}</select>
      <label class="check"><input type="checkbox" name="continue" checked> Continue where it stopped</label>
      <p class="sub">Off starts from zero. What was already approved stays.</p>`,
    foot: `${cards.length ? '' : '<button type="submit" value="connect" formnovalidate style="margin-right:auto">Connect an AI</button>'}<button type="submit" value="cancel" formnovalidate>Cancel</button><button type="submit" value="run" class="primary" ${cards.some((c) => !c.off) ? '' : 'disabled'}>Run again</button>`,
    onSubmit: async (f, action) => {
      if (action === 'cancel') return;
      if (action === 'connect') return void setTimeout(() => go('/ais/connections'), 20);
      await retryWithUndo(t, { agentId: String(f.get('agentId')), model: String(f.get('model') ?? ''), fresh: f.get('continue') !== 'on' });
    },
  });
}
