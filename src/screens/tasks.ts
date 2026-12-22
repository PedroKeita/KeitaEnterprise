import { emptyState } from '../ui/empty.ts';
import { ic } from '../ui/kit.ts';
import { confirmDialog, confirmOrStop } from '../ui/confirm.ts';
import { $, STATUS, api, ago, toast, md, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { decisionsModal } from './decisions.ts';
import { openTaskPanel } from './taskPanel.ts';
import { reviewModal } from './review.ts';
import { timelineHtml } from '../ui/timeline.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { Recorder } from '../voice.ts';
import { modelSelect, modeLabel } from '../app/data.ts';
import { closeSidebar } from './agent.ts';
import { deliverablesModal } from './deliverables.ts';

export function taskList(agentId) {
  const ts = ctx.state.tasks.filter((t) => !agentId || t.agentId === agentId).sort((x, y) => y.createdAt - x.createdAt);
  if (!ts.length) return emptyState({ icon: '☰', title: 'No tasks yet.', text: 'Tasks you give this employee show up here, with their state.' });
  return ts.map(taskCard).join('');
}
export function taskCard(t) {
  const a = agent(t.agentId);
  const by = t.createdBy === 'dono' ? '' : ` · requested by ${escape(agent(t.createdBy)?.name ?? '?')}`;
  return `<div class="task" data-task="${t.id}" role="button" tabindex="0" aria-label="Open task ${escape(t.title ?? "")}">
    <div class="t">${escape(t.title)}</div>
    <div class="m"><span class="chip st-${t.status === 'concluida' && t.revisao === 'pendente' ? 'pronto' : t.status}">${t.status === 'concluida' && t.revisao === 'pendente' ? 'Ready for review' : STATUS[t.status]}</span> ${escape(a?.name ?? '—')}${by} · ${ago(t.updatedAt)}${t.files?.length ? ' · arquivos' : ''}</div>
  </div>`;
}

// ---------- task board ----------
export function toggleBoard() {
  const b = $('#board');
  b.classList.toggle('hidden');
  if (!b.classList.contains('hidden')) { closeSidebar(); renderBoard(); }
}
export const MAX_CARDS_PER_COLUMN = 40;
export function renderBoard() {
  const cols = [
    ['Needs you', ['precisa_dono']],
    ['Pendentes', ['pendente', 'pausada']],
    ['Em andamento', ['em_andamento']],
    ['Aguardando colega', ['aguardando']],
    ['Done / other', ['concluida', 'erro', 'interrompida']],
  ];
  const sorted = [...ctx.state.tasks].sort((x, y) => y.updatedAt - x.updatedAt);
  $('#board').innerHTML = `
    <div class="panel-head"><div class="row">
      <h2>Task board</h2>
      <button data-act="new-task" class="primary">＋ New task</button>
      <button data-act="clear-done">Clear finished</button>
      <button class="ghost" data-act="close">${ic('x')}</button>
    </div></div>
    <div class="columns">${cols.map(([name, sts]) => {
      const ts = sorted.filter((t) => sts.includes(t.status));
      // history grows forever: draw only the most recent of each column
      const views = ts.slice(0, MAX_CARDS_PER_COLUMN);
      const rest = ts.length - views.length;
      return `<div class="col"><h3>${name}<span class="sub">${ts.length}</span></h3>${views.map(taskCard).join('')}${rest > 0 ? `<div class="mais">+${rest} older (use "Clear finished")</div>` : ''}</div>`;
    }).join('')}</div>`;
}
$('#board').addEventListener('click', async (e) => {
  const act = (e.target as any).closest('[data-act]')?.dataset.act;
  if (act === 'close') $('#board').classList.add('hidden');
  if (act === 'clear-done') {
    const n = ctx.state.tasks.filter((t) => t.status === 'concluida').length;
    if (!n) return toast('There are no finished tasks to clear');
    if (!(await confirmDialog({ title: 'Clear completed tasks?', text: `${n} finished task${n === 1 ? '' : 's'} and their history will be deleted. Approved files stay in your folder. This cannot be undone.`, confirm: 'Clear completed', cancel: 'Keep tasks' }))) return;
    try { const r = await api('/tasks/clear-done', { method: 'POST' }); toast(`${r.removidas ?? n} task(s) removed`); } catch (err) { toast(err.message, 'erro'); }
  }
  if (act === 'new-task') newTaskModal();
  const task = (e.target as any).closest('[data-task]')?.dataset.task;
  if (task) taskModal(task);
});

// ---------- new task (Figma W04) ----------
const DRAFT_KEY = 'keita.newTask.draft';
const MAX_ATTACHMENT = 200_000; // characters per attached file
const MAX_ATTACHMENTS = 5;
/** Screen urgency → task mode: Whenever = deadline (local AI, no quota), Today = normal, Now = urgent. */
export const URGENCY = { quando_der: 'prazo', hoje: 'normal', agora: 'urgente' } as const;
const readDraft = () => { try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; } };
const writeDraft = (d) => { try { d ? localStorage.setItem(DRAFT_KEY, JSON.stringify(d)) : localStorage.removeItem(DRAFT_KEY); } catch { /* no storage */ } };
/** Short title from the request: the first sentence or line, up to 80 characters. */
export const titleFrom = (text: string) => {
  const first = text.trim().split(/\n|(?<=[.!?])\s/)[0].trim();
  return first.length > 80 ? `${first.slice(0, 77).trimEnd()}…` : first;
};
const director = () => ctx.state.agents.find((a) => a.rank === 'diretora');
/** Give a task (W15, W17): New task opens with this owner chosen. */
export function setNewTaskOwner(agentId: string) { writeDraft({ ...(readDraft() ?? {}), agentId }); }
/** Search with no results (W30): New task opens with that text. */
export function setNewTaskText(description: string) { writeDraft({ ...(readDraft() ?? {}), description }); }

function estimateHtml(e) {
  if (!e) return '<span class="sub">Calculating…</span>';
  const cost = e.custo === 'local' ? 'free (local AI)'
    : e.custo === 'simulado' ? 'simulation (no AI connected)'
    : e.custo === 'assinatura' ? `uses the quota ${e.cota?.pct != null ? `(now at ${e.cota.pct}%)` : 'of the subscription'}`
    : 'charged per use on the API';
  return `<div class="text-mono">${escape(e.ia)}  /  ${e.minutos ? `~ ${e.minutos} min` : 'time: no history yet'}  /  ${escape(cost)}</div>`;
}

export function newTaskModal() {
  const draft = readDraft() ?? {};
  const dir = director();
  const recent = [...ctx.state.tasks].filter((t) => t.createdBy === 'dono' && t.agentId !== dir?.id).sort((a, b) => b.createdAt - a.createdAt)[0];
  const suggested = recent && agent(recent.agentId);
  let attachments: { name: string; text: string }[] = [];
  let rec = null;
  modal({
    keepsDraft: true,
    title: 'New task',
    body: `<p class="sub">Ctrl + N opens it from any screen. Esc closes it and keeps your draft.</p>
      <label class="text-label sub" for="nt-text">What needs to be done?</label>
      <div class="nt-box">
        <textarea id="nt-text" name="description" required placeholder="E.g.: Document the payments module for newcomers to the project, with usage examples.">${escape(draft.description ?? '')}</textarea>
        <div class="nt-tools">
          <label class="link nt-attach"><input type="file" multiple hidden data-attach>${ic('clip')}Attach file</label>
          <span class="nt-files"></span>
          <button type="button" class="link" data-dictate aria-pressed="false">${ic('mic')}Dictate by voice</button>
        </div>
      </div>
      <div class="text-label sub">Assignee</div>
      <div class="seg" role="radiogroup" aria-label="Assignee">
        ${dir ? `<label><input type="radio" name="who" value="${dir.id}" ${!draft.agentId || draft.agentId === dir.id ? 'checked' : ''}><span>The Board decides</span></label>` : ''}
        ${suggested ? `<label><input type="radio" name="who" value="${suggested.id}" ${draft.agentId === suggested.id ? 'checked' : ''}><span>${escape(suggested.name)} · ${escape(dept(suggested.departmentId)?.name ?? suggested.role)}</span></label>` : ''}
        <label><input type="radio" name="who" value="pick" ${draft.agentId && draft.agentId !== dir?.id && draft.agentId !== suggested?.id ? 'checked' : ''}><span>Choose…</span></label>
      </div>
      <select name="agentId" class="nt-pick" ${draft.agentId && draft.agentId !== dir?.id && draft.agentId !== suggested?.id ? '' : 'hidden'} aria-label="Employee">${ctx.state.departments.map((d) => `<optgroup label="${escape(d.name)}">${ctx.state.agents.filter((a) => a.departmentId === d.id)
        .map((a) => `<option value="${a.id}" ${a.id === draft.agentId ? 'selected' : ''}>${escape(a.name)} — ${escape(a.role)}</option>`).join('')}</optgroup>`).join('')}</select>
      <p class="sub nt-who-hint"></p>
      <div class="text-label sub">Urgency</div>
      <div class="seg" role="radiogroup" aria-label="Urgency">
        <label><input type="radio" name="urgencia" value="quando_der" ${draft.urgencia === 'quando_der' ? 'checked' : ''}><span>Whenever</span></label>
        <label><input type="radio" name="urgencia" value="hoje" ${!draft.urgencia || draft.urgencia === 'hoje' ? 'checked' : ''}><span>Today</span></label>
        <label><input type="radio" name="urgencia" value="agora" ${draft.urgencia === 'agora' ? 'checked' : ''}><span>Now</span></label>
      </div>
      <div class="nt-deadline" ${draft.urgencia === 'quando_der' ? '' : 'hidden'}>
        <label class="f" for="nt-prazo">Deadline (optional)</label><input id="nt-prazo" type="date" name="prazo" value="${escape(draft.prazo ?? '')}">
        <p class="sub">Runs on the local AI without spending quota. It may take longer.</p>
      </div>
      <details class="nt-more" ${draft.model ? 'open' : ''}><summary>More options</summary>
        <label class="f">Which AI does it</label>${modelSelect(draft.model ?? '', 'model', 'Automatic (by urgency and role)')}
      </details>
      <div class="nt-estimate"><div class="text-label sub">Estimate before starting</div><div class="nt-estimate-body"></div>
        <p class="nt-safe">${ic('shield')}Paid or sensitive actions need your approval.</p></div>`,
    foot: '<button type="button" data-cancel style="margin-left:auto">Cancel</button><button class="primary">Assign</button>',
    onOpen: (form, close) => {
      const who = () => { const v = (form.querySelector('[name=who]:checked') as HTMLInputElement)?.value; return v === 'pick' ? (form.querySelector('[name=agentId]') as HTMLSelectElement).value : v; };
      const urgency = () => (form.querySelector('[name=urgencia]:checked') as HTMLInputElement)?.value ?? 'hoje';
      const save = () => writeDraft({ description: (form.querySelector('#nt-text') as HTMLTextAreaElement).value, agentId: who(), urgencia: urgency(), prazo: (form.querySelector('[name=prazo]') as HTMLInputElement).value, model: (form.querySelector('[name=model]') as HTMLSelectElement)?.value ?? '' });
      let timer = 0;
      const refresh = () => {
        const pick = (form.querySelector('[name=who]:checked') as HTMLInputElement)?.value === 'pick';
        (form.querySelector('.nt-pick') as HTMLElement).hidden = !pick;
        (form.querySelector('.nt-deadline') as HTMLElement).hidden = urgency() !== 'quando_der';
        $('.nt-who-hint', form).textContent = who() === dir?.id ? 'The Board splits the task among the available agents.' : '';
        clearTimeout(timer);
        timer = window.setTimeout(async () => {
          $('.nt-estimate-body', form).innerHTML = estimateHtml(null);
          try {
            const q = new URLSearchParams({ agentId: who() ?? '', modo: URGENCY[urgency()], model: (form.querySelector('[name=model]') as HTMLSelectElement)?.value ?? '' });
            $('.nt-estimate-body', form).innerHTML = estimateHtml(await api(`/tasks/estimativa?${q}`));
          } catch { $('.nt-estimate-body', form).innerHTML = '<span class="sub">Sem estimativa agora.</span>'; }
        }, 250);
      };
      form.addEventListener('change', () => { refresh(); save(); });
      form.addEventListener('input', save);
      refresh();
      $('[data-cancel]', form).addEventListener('click', () => { writeDraft(null); close(); });
      // attachments: text files go into the task description (the agent reads them with the request)
      $('[data-attach]', form).addEventListener('change', async (e) => {
        const list = [...((e.target as HTMLInputElement).files ?? [])];
        for (const f of list.slice(0, MAX_ATTACHMENTS - attachments.length)) {
          const text = await f.text().catch(() => '');
          if (!text || /\u0000/.test(text.slice(0, 1000))) { toast(`${f.name}: only text files can be attached`, 'erro'); continue; }
          attachments.push({ name: f.name, text: text.slice(0, MAX_ATTACHMENT) });
          if (text.length > MAX_ATTACHMENT) toast(`${f.name} was cut: only the first ${MAX_ATTACHMENT / 1000} thousand characters are included`);
        }
        $('.nt-files', form).innerHTML = attachments.map((a, i) => `<span class="chip">${escape(a.name)} <button type="button" class="link" data-unattach="${i}" aria-label="Remove ${escape(a.name)}">✕</button></span>`).join(' ');
      });
      form.addEventListener('click', (e) => {
        const i = (e.target as HTMLElement).closest<HTMLElement>('[data-unattach]')?.dataset.unattach;
        if (i === undefined) return;
        attachments.splice(Number(i), 1);
        (e.target as HTMLElement).closest('.chip')?.remove();
      });
      // voice dictation: records until a pause and writes the text into the request
      const dictate = $('[data-dictate]', form);
      dictate.addEventListener('click', async () => {
        if (rec) { dictate.textContent = 'Transcribing…'; const audio = await rec.stop(); rec = null; return transcribeInto(audio); }
        rec = new Recorder();
        try { await rec.start({ onSilence: () => dictate.click() }); } catch (err) { rec = null; return toast(`Could not use the microphone: ${err.message}`, 'erro'); }
        dictate.textContent = '■ Stop dictating';
        dictate.setAttribute('aria-pressed', 'true');
      });
      async function transcribeInto(audio) {
        dictate.setAttribute('aria-pressed', 'false');
        try {
          const r = await fetch('/api/transcrever', { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'X-Keita': '1' }, body: audio });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error || r.statusText);
          const area = form.querySelector('#nt-text') as HTMLTextAreaElement;
          area.value = `${area.value.trim()}${area.value.trim() ? ' ' : ''}${(j.texto || '').trim()}`;
          save();
        } catch (err) { toast(err.message, 'erro'); }
        dictate.innerHTML = `${ic('mic')}Dictate by voice`;
      }
    },
    onSubmit: async (f) => {
      if (rec) { await rec.stop(); rec = null; }
      const text = String(f.get('description') ?? '').trim();
      if (!text) throw new Error('Write what needs to be done');
      const choice = String(f.get('who') ?? '');
      const agentId = choice === 'pick' ? String(f.get('agentId')) : choice || String(f.get('agentId'));
      const urgency = String(f.get('urgencia') ?? 'hoje');
      const description = `${text}${attachments.map((a) => `\n\n## Attached file: ${a.name}\n\n\`\`\`\n${a.text}\n\`\`\``).join('')}`;
      const t = await api('/tasks', { method: 'POST', body: { agentId, title: titleFrom(text), description, modo: URGENCY[urgency], prazo: urgency === 'quando_der' ? f.get('prazo') ?? '' : '', model: f.get('model') ?? '' } });
      writeDraft(null);
      toast(`Task sent to ${agent(t.agentId)?.name ?? '?'}${modeLabel(t)}`);
    },
  });
}

export let openTask = null; // { id, updatedAt } of the open detail
export function updateOpenTask() {
  if (!openTask || !document.querySelector('#modal-root .modal[data-tarefa]')) return (openTask = null);
  const t = ctx.state.tasks.find((x) => x.id === openTask.id);
  const busy = document.activeElement?.closest?.('#modal-root') && ['SELECT', 'INPUT', 'TEXTAREA'].includes((document.activeElement as HTMLElement).tagName);
  if (t && t.updatedAt !== openTask.updatedAt && !busy) taskModal(t.id, true);
}
export const statusText = (t) => ({
  pendente: 'Queued, not started yet.',
  em_andamento: `Working on it… (last action ${ago(t.log.at(-1)?.at ?? t.updatedAt)})`,
  aguardando: 'Waiting for a colleague to finish their part.',
  erro: 'Failed: see why in the timeline and use "Try again".',
  interrompida: 'Interrupted (the app was closed midway). Use "Try again".',
  precisa_dono: 'Stopped, waiting for your decision.',
  pausada: 'Paused by you. Use "Continue" to resume where it stopped.',
}[t.status] ?? 'Sem resultado.');
export async function taskModal(id, updating = false) {
  // an active task opens in the panel beside the office; a delivery awaiting review opens the review
  const summary = ctx.state.tasks.find((x) => x.id === id);
  if (!updating && summary && ['pendente', 'em_andamento', 'aguardando', 'pausada'].includes(summary.status)) return openTaskPanel(id);
  if (!updating && summary?.status === 'concluida' && summary.revisao) return reviewModal(id);
  let t;
  try { t = await api(`/tasks/${id}`); } catch (err) { if (!updating) toast(`Could not open the task: ${err.message}`, 'erro'); return; }
  openTask = { id, updatedAt: t.updatedAt };
  const a = agent(t.agentId);
  modal({
    title: escape(t.title),
    wide: true,
    body: `
      <div class="sub" style="margin:8px 0"><span class="chip st-${t.status}">${STATUS[t.status]}</span> · ${escape(a?.name ?? '—')} (${escape(a?.role ?? '')}) · created ${ago(t.createdAt)}</div>
      ${t.description ? `<p style="white-space:pre-wrap">${escape(t.description)}</p>` : ''}
      ${t.parentId ? `<p class="sub">Part of another task. <a href="#" data-goto="${t.parentId}">See main task</a></p>` : ''}
      ${t.subtasks.length ? `<h3 style="font-size:14px">Collaborations</h3>${t.subtasks.map(taskCard).join('')}` : ''}
      ${t.files?.length ? `<h3 style="font-size:14px">Deliverables</h3>${t.files.map((f) => `<button type="button" data-file="${escape(f)}">${escape(f)}</button> `).join('')}` : ''}
      ${t.status === 'precisa_dono' && t.decisao ? `<div class="decision-callout"><div class="text-label">Needs you</div>
        <p><b>${escape(t.decisao.pergunta)}</b></p><button type="button" class="decision-confirm" data-answer="${escape(t.id)}">Answer</button></div>` : ''}
      ${t.decisoes?.length ? `<h3 style="font-size:14px">Your decisions</h3>${t.decisoes.map((d) => `<p class="sub"><b>${escape(d.pergunta)}</b><br>${escape(d.resposta)}</p>`).join('')}` : ''}
      <h3 style="font-size:14px">Result</h3>
      <div class="md">${t.result ? md(t.result) : `<span class="sub">${statusText(t)}</span>`}</div>
      ${['erro', 'interrompida'].includes(t.status) ? `<h3 style="font-size:14px">Try again with</h3>
        <div style="display:flex;gap:6px"><select name="agentId" style="flex:1">${ctx.state.agents.map((x) => `<option value="${x.id}" ${x.id === t.agentId ? 'selected' : ''}>${escape(x.name)} — ${escape(x.role)}</option>`).join('')}</select>
        <div style="flex:1">${modelSelect(t.model ?? '', 'model', 'AI: automatic')}</div></div>` : ''}
      <div class="sub">${t.model ? `Chosen AI: ${escape(t.model)}` : 'Automatic AI'}${t.modo && t.modo !== 'normal' ? ` · ${t.modo === 'urgente' ? 'urgent' : 'with deadline'}` : ''}${t.prazo ? ` · deadline ${new Date(t.prazo).toLocaleDateString('en-US')}` : ''}</div>
      <h3 style="font-size:14px">Timeline</h3>
      <div class="log">${timelineHtml(t.log)}</div>`,
    foot: `<button type="submit" value="delete" class="danger" style="margin-right:auto">Delete</button>
      ${['erro', 'interrompida'].includes(t.status) ? '<button type="submit" value="retry">Try again</button>' : ''}
      <button type="submit" value="ok" class="primary">Close</button>`,
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        await confirmOrStop({ title: 'Delete this task?', text: `"${t.title}"${t.subtasks.length ? ` and its ${t.subtasks.length} parts` : ''} and its history will be deleted. Files already approved stay in your folder. This cannot be undone.`, confirm: 'Delete task', cancel: 'Keep task' });
        await api(`/tasks/${id}`, { method: 'DELETE' });
        toast('Task deleted');
      }
      if (action === 'retry') await api(`/tasks/${id}/retry`, { method: 'POST', body: { agentId: f.get('agentId') || undefined, model: f.get('model') ?? undefined } });
    },
    onOpen: (form) => (form.dataset.tarefa = id) && form.addEventListener('click', (e) => {
      const sub = (e.target as any).closest('[data-task]')?.dataset.task || (e.target as any).closest('[data-goto]')?.dataset.goto;
      if (sub) { e.preventDefault(); taskModal(sub); }
      const answer = (e.target as any).closest('[data-answer]')?.dataset.answer;
      if (answer) { e.preventDefault(); decisionsModal(answer); return; }
      const file = (e.target as any).closest('[data-file]')?.dataset.file;
      if (file) deliverablesModal(file);
    }),
  });
}

// a deadline of 2+ days with "Normal" urgency: warn that it goes to the local AI
document.addEventListener('input', (e) => {
  const f = (e.target as any).form;
  if (!f || !['prazo', 'modo'].includes((e.target as any).name) || !f.querySelector('[name=prazo]')) return;
  const deadline = f.querySelector('[name=prazo]').value, modeName = f.querySelector('[name=modo]')?.value;
  const days = deadline ? (Date.parse(`${deadline}T23:59`) - Date.now()) / 86400000 : 0;
  let hintText = f.querySelector('.dica-prazo');
  if (!hintText) { hintText = document.createElement('div'); hintText.className = 'sub dica-prazo'; f.querySelector('[name=prazo]').insertAdjacentElement('afterend', hintText); }
  hintText.textContent = modeName === 'normal' && days >= 2 ? 'With this deadline the task goes to the local AI (free, slower). Mark "Urgent" if you need it soon.' : '';
});

// Keyboard: Enter/Space opens the focused task card
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target as HTMLElement;
  if (!el?.matches?.('.task[data-task]')) return;
  e.preventDefault();
  taskModal(el.dataset.task);
});
