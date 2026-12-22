// Routines (Figma W26) and New / Edit routine (W39): work that runs on a schedule, even when you are away.
import { api, toast, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { ctx, agent, dept } from '../app/ctx.ts';
import { registerPage } from '../app/pages.ts';
import { go } from '../app/router.ts';
import { confirmOrStop } from '../ui/confirm.ts';
import { avatar, clock, shortDate, ic } from '../ui/kit.ts';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
let list: any[] = [];
let lastLoad = 0;

const lastText = (r) => {
  if (r.rodando) return '<span>Running now</span>';
  if (r.resultado && !r.resultado.ok) return `<span class="text-error">Failed, ${escape(r.resultado.motivo ?? 'no reason given')}</span>`;
  if (!r.ultima) return '<span class="sub">Has not run yet</span>';
  const d = new Date(r.ultima);
  return `<span>${Date.now() - r.ultima < 86400000 && d.getDate() === new Date().getDate() ? 'Today' : escape(shortDate(r.ultima))}, ${escape(clock(r.ultima))}</span>`;
};

function row(r) {
  const a = r.agentId ? agent(r.agentId) : null;
  return `<div class="ktable-row routine-row" data-routine="${escape(r.chave)}" role="button" tabindex="0" aria-label="${escape(`${r.titulo}, ${r.agendaTexto}`)}">
    <span class="who"><span class="routine-ic">${ic(r.icone)}</span><span class="cell-main"><b>${escape(r.titulo)}</b><span class="sub">${escape(r.descricao)}</span></span></span>
    <span class="cell-main"><span class="sub">Schedule</span><span>${escape(r.ligada ? r.agendaTexto : 'Off')}</span></span>
    <span class="who">${r.local ? '<span class="sub">This computer</span>' : a ? `${avatar(a.name)}${escape(a.name)}` : '<span class="sub">—</span>'}</span>
    <span class="cell-main"><span class="sub">Last run</span>${lastText(r)}</span>
    <span class="row-actions"><label class="switch" title="${r.ligada ? 'On' : 'Off'}"><input type="checkbox" data-toggle="${escape(r.chave)}" ${r.ligada ? 'checked' : ''} aria-label="${escape(r.titulo)} on"><span></span></label>
      <button type="button" class="btn" data-run="${escape(r.chave)}" ${r.rodando ? 'disabled' : ''}>Run now</button></span>
  </div>`;
}

function draw(el: HTMLElement) {
  const ready = list.filter((r) => r.pronta), mine = list.filter((r) => !r.pronta);
  const table = (rows) => `<div class="ktable" style="--cols: minmax(0,1.5fr) minmax(0,.8fr) minmax(0,.7fr) minmax(0,.8fr) 200px">${rows.map(row).join('')}</div>`;
  el.innerHTML = `
    <div class="page-head"><div><h1 tabindex="-1">Routines</h1><p class="sub">Work that runs on a schedule, even when you are away.</p></div>
      <div class="page-actions"><button type="button" class="primary" data-new>New routine</button></div></div>
    <h2 class="section-label">Ready-made</h2>${table(ready)}
    <h2 class="section-label">Yours</h2>${mine.length ? table(mine) : '<div class="page-empty"><p>No routines of yours yet.</p><button type="button" class="btn primary" data-new>New routine</button></div>'}
    <p class="page-note">${ic('laptop')}Routines use local AI first, so they do not spend your quota.</p>`;
}

async function load(el: HTMLElement) {
  lastLoad = Date.now();
  try { list = await api('/rotinas'); } catch (err) { toast(`Could not list the routines: ${err.message}`, 'erro'); }
  if (el.dataset.page === 'routines') draw(el);
}

/** W39: the same form creates and edits; a ready-made routine changes who, the schedule and on/off. */
export function routineModal(r?: any, onDone?: () => void) {
  const agenda = r?.agenda ?? { repete: 'semana', dia: 5, hora: '17:00' };
  const ready = !!r?.pronta;
  const options = (ctx.models?.options ?? []).filter((o) => o.id);
  const people = ctx.state.departments.map((d) => `<optgroup label="${escape(d.name)}">${ctx.state.agents.filter((a) => a.departmentId === d.id).map((a) => `<option value="${escape(a.id)}" ${a.id === r?.agentId ? 'selected' : ''}>${escape(a.name)} · ${escape(dept(a.departmentId)?.name ?? '')}</option>`).join('')}</optgroup>`).join('');
  const preview = (f: FormData) => {
    const rep = String(f.get('repete')), h = String(f.get('hora'));
    const day = rep === 'semana' ? `${WEEKDAYS[Number(f.get('dia'))]}s` : rep === 'mes' ? `day ${f.get('dia')} of each month` : 'every day';
    return `Next run: ${day}, ${h}. ${String(f.get('model') ?? '') ? '' : 'Free on local AI when it is available. '}If this computer is off, it runs when Keita opens.`;
  };
  modal({
    title: r ? 'Edit routine' : 'New routine',
    body: `<p class="sub">An agent does this on a schedule, even when you are away.</p>
      ${ready ? `<p><b>${escape(r.titulo)}</b><br><span class="sub">${escape(r.descricao)}</span></p>` : `<label class="f" for="rt-text">What should be done?</label><textarea id="rt-text" name="texto" rows="3" required placeholder="E.g.: Read the merged branches of the week and write the release notes.">${escape(r?.texto ?? '')}</textarea>`}
      <div class="two">${r?.local ? '' : `<div><label class="f">Who does it</label><select name="agentId" ${ready ? '' : 'required'}>${ready ? '<option value="">Default</option>' : ''}${people}</select></div>`}
        ${ready ? '' : `<div><label class="f">AI</label><select name="model"><option value="">Automatic, local first</option>${options.map((o) => `<option value="${escape(o.id)}" ${o.id === r?.model ? 'selected' : ''}>${escape(o.label.replace(/^[\p{Extended_Pictographic}\uFE0F\s]+/u, ''))}</option>`).join('')}</select></div>`}</div>
      <label class="f">Repeats</label>
      <div class="seg-tabs" role="radiogroup" aria-label="Repeats">${[['dia', 'Every day'], ['semana', 'Every week'], ['mes', 'Every month']].map(([v, l]) => `<label><input type="radio" name="repete" value="${v}" ${agenda.repete === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
      <div class="two"><div data-day><label class="f">Day</label><select name="dia"></select></div>
        <div><label class="f">Time</label><select name="hora">${TIMES.map((t) => `<option ${t === agenda.hora ? 'selected' : ''}>${t}</option>`).join('')}${TIMES.includes(agenda.hora) ? '' : `<option selected>${escape(agenda.hora)}</option>`}</select></div></div>
      ${ready ? `<label class="f">Also runs</label><select name="gatilho">${[['', 'Only on the schedule'], ['code_merged', 'Also when code is merged'], ['deliverable_approved', 'Also when a deliverable is approved']].map(([v, l]) => `<option value="${v}" ${(r.gatilho ?? '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}
      <p class="sub" data-preview></p>`,
    foot: `${r && !ready ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Delete</button>' : ''}<button type="submit" value="cancel" formnovalidate>Cancel</button><button type="submit" value="save" class="primary">${r ? 'Save routine' : 'Create routine'}</button>`,
    onOpen: (form) => {
      const days = () => {
        const rep = (form.querySelector('[name=repete]:checked') as HTMLInputElement).value;
        const sel = form.querySelector<HTMLSelectElement>('[name=dia]')!;
        const cur = Number(sel.value || agenda.dia);
        (form.querySelector('[data-day]') as HTMLElement).hidden = rep === 'dia';
        sel.innerHTML = rep === 'mes' ? Array.from({ length: 28 }, (_, i) => `<option value="${i + 1}" ${cur === i + 1 ? 'selected' : ''}>${i + 1}</option>`).join('')
          : WEEKDAYS.map((d, i) => `<option value="${i}" ${(cur ?? 1) === i ? 'selected' : ''}>${d}</option>`).join('');
        (form.querySelector('[data-preview]') as HTMLElement).textContent = preview(new FormData(form));
      };
      form.addEventListener('change', days);
      days();
    },
    onSubmit: async (f, action) => {
      if (action === 'cancel') return;
      if (action === 'delete') {
        await confirmOrStop({ title: 'Delete this routine?', text: `"${r.titulo}" stops running. Its past deliverables stay.`, confirm: 'Delete routine', cancel: 'Keep routine' });
        await api(`/rotinas/${encodeURIComponent(r.chave)}`, { method: 'DELETE' });
        toast('Routine deleted');
        return onDone?.();
      }
      const body: any = { agenda: { repete: f.get('repete'), dia: Number(f.get('dia')), hora: f.get('hora') } };
      if (f.has('agentId')) body.agentId = f.get('agentId');
      if (!ready) { body.texto = f.get('texto'); body.model = f.get('model'); }
      await api(r ? `/rotinas/${encodeURIComponent(r.chave)}` : '/rotinas', { method: r ? 'PUT' : 'POST', body });
      if (ready && f.get('gatilho') !== (r.gatilho ?? '')) await api(`/rotinas/${encodeURIComponent(r.chave)}/gatilho`, { method: 'PUT', body: { gatilho: f.get('gatilho') } });
      toast(r ? 'Routine saved' : 'Routine created', 'ok');
      onDone?.();
    },
  });
}

let wired: HTMLElement | null = null;
registerPage('routines', {
  async render(el) {
    if (list.length) draw(el);
    await load(el);
    if (wired === el) return;
    wired = el;
    const reload = () => load(el);
    el.addEventListener('click', async (e) => {
      if (el.dataset.page !== 'routines') return;
      const t = e.target as HTMLElement;
      if (t.closest('[data-new]')) return routineModal(undefined, reload);
      if (t.closest('.switch')) return;
      const run = t.closest<HTMLElement>('[data-run]')?.dataset.run;
      if (run) {
        try {
          const r = await api(`/rotinas/${encodeURIComponent(run)}`, { method: 'POST', body: {} });
          if (!r.ok) toast(r.motivo, 'erro');
          else toast('Started', 'ok', r.tarefa ? { label: 'View', run: () => go(`/tasks/${encodeURIComponent(r.tarefa)}`) } : undefined);
        } catch (err) { toast(err.message, 'erro'); }
        return reload();
      }
      const key = t.closest<HTMLElement>('[data-routine]')?.dataset.routine;
      if (key) routineModal(list.find((x) => x.chave === key), reload);
    });
    el.addEventListener('change', async (e) => {
      const tg = (e.target as HTMLElement).closest<HTMLInputElement>('[data-toggle]');
      if (!tg || el.dataset.page !== 'routines') return;
      try { await api(`/rotinas/${encodeURIComponent(tg.dataset.toggle!)}`, { method: 'PUT', body: { ligada: tg.checked } }); } catch (err) { toast(err.message, 'erro'); }
      reload();
    });
    el.addEventListener('keydown', (e) => {
      const r = (e.target as HTMLElement).closest<HTMLElement>('[data-routine]');
      if (el.dataset.page === 'routines' && r && e.target === r && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); routineModal(list.find((x) => x.chave === r.dataset.routine), () => load(el)); }
    });
  },
  // the list comes from the server; the state only says when something ran
  refresh(el) { if (Date.now() - lastLoad > 5000 && (list.some((r) => r.rodando) || ctx.state.tasks.some((t) => t.status === 'em_andamento'))) load(el); },
});
