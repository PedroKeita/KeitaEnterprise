// AIs (Figma W20 quotas, W21 connections): how much each AI has left, and connecting subscriptions, local models
// and pay-per-use APIs. Keys stay on this computer.
import { api, toast, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { registerPage } from '../app/pages.ts';
import { go } from '../app/router.ts';
import { confirmDialog } from '../ui/confirm.ts';
import { aiChip, clock, shortDate, ic } from '../ui/kit.ts';
import { brandSvg } from '../ui/brands.ts';
import { runTest, openTerminal } from '../ui/connections.ts';
import { loadModels } from '../app/data.ts';
import { updateMeters } from '../app/shell.ts';

let quotas: { cotas: any[]; orcamentos: Record<string, number> } | null = null;
let conns: any = null;

const resets = (ms: number) => { const d = new Date(ms); const today = new Date(); return d.toDateString() === today.toDateString() ? `at ${clock(ms)}` : shortDate(ms); };
export function paceOf(c) {
  if (c.estado === 'sem_cota') { const back = c.janelas.find((j) => j.volta)?.volta; return [`Out of quota${back ? ` until ${resets(back).replace(/^at /, '')}` : ''}`, 'error']; }
  const runOut = c.janelas.find((j) => j.acabaEm);
  if (runOut) return [`At the current pace, runs out ${resets(runOut.acabaEm)}`, 'warn'];
  const first = c.janelas[0];
  if (!first || first.pct == null) return ['No reading yet', ''];
  return [first.volta ? `On track until ${resets(first.volta).replace(/^at /, '')}` : 'On track', ''];
}
const level = (p) => (p >= 90 ? 'high' : p >= 70 ? 'warn' : 'ok');

function quotasTab() {
  if (!quotas) return '<p class="sub">Loading…</p>';
  const rows = quotas.cotas.filter((c) => c.instalado || c.janelas?.length);
  return `<div class="ktable" style="--cols: 150px minmax(0,1.3fr) minmax(0,1fr) minmax(0,.8fr) 56px">${rows.map((c) => {
    const [pace, tone] = paceOf(c);
    const back = c.janelas.find((j) => j.volta)?.volta;
    const budget = c.janelas.filter((j) => j.limite).map((j) => `${j.limite} requests per ${j.nome.toLowerCase()}`).join(' · ') || 'No limit';
    return `<div class="ktable-row" style="cursor:default;min-height:72px">
      <span>${aiChip(c.nome)}</span>
      <span class="quota-bars">${c.janelas.map((j) => `<span class="quota-bar"><span class="sub">${escape(j.nome)}</span><span class="text-mono sub">${j.pct == null ? '—' : `${j.pct}%`}</span><span class="pop-meter ${level(j.pct ?? 0)}"><span style="width:${j.pct == null ? 0 : Math.max(2, j.pct)}%"></span></span></span>`).join('') || '<span class="sub">No quota to track</span>'}</span>
      <span class="cell-main"><b class="${tone === 'warn' ? 'text-warn' : tone === 'error' ? 'text-error' : ''}">${escape(pace)}</b>${back ? `<span class="sub">Resets ${escape(resets(back))}</span>` : ''}</span>
      <span class="cell-main"><span class="sub">Your budget</span><b>${escape(budget)}</b></span>
      <span>${c.janelas.some((j) => !String(j.fonte ?? '').startsWith('informado')) ? `<button type="button" class="link-btn" data-budget="${escape(c.id)}">Edit</button>` : ''}</span></div>`;
  }).join('') || '<div class="page-empty"><p>No AI connected yet.</p></div>'}</div>
  <p class="page-note">${ic('info')}When an AI reaches your budget, "Whenever" tasks wait or move to local AI. Urgent ones ask you first.</p>`;
}

const dotState = (ok: boolean, text: string, tone = '') => `<span class="conn-state ${ok ? 'ok' : tone || 'off'}"><span class="bolinha"></span>${escape(text)}</span>`;
function connectionsTab() {
  if (!conns) return '<p class="sub">Loading…</p>';
  const local = (conns.apis ?? []).filter((a) => a.local);
  const paid = (conns.apis ?? []).filter((a) => !a.local);
  const subRows = [
    ...conns.assinaturas.map((a) => ({ name: a.nome, chip: true, what: `${a.id === 'claude' ? 'Subscription' : a.id === 'copilot' ? 'GitHub account' : 'Google subscription'}, signed in through the terminal`, state: dotState(a.disponivel, a.disponivel ? 'Connected' : 'Not connected'), actions: `${a.disponivel && a.id !== 'claude' ? `<button type="button" class="btn" data-test="${escape(a.id)}">Test</button>` : ''}<button type="button" class="btn" data-signin="${escape(a.id)}">${a.disponivel ? 'Sign in again' : 'Sign in'}</button>` })),
    { name: 'Gemini', chip: true, what: conns.gemini.configurada ? `Google AI Studio key ${conns.gemini.mascara}` : 'Google AI Studio key, free tier', state: dotState(conns.gemini.configurada, conns.gemini.configurada ? 'Connected' : 'Not connected'), actions: conns.gemini.configurada ? '<button type="button" class="btn" data-disconnect="gemini">Disconnect</button>' : '<button type="button" class="btn" data-key="gemini">Connect</button>' },
    { name: 'Ollama', chip: false, what: conns.ollama.online ? `Local, ${conns.ollama.modelos.length} model${conns.ollama.modelos.length === 1 ? '' : 's'}${conns.ollama.modelos.length ? `: ${conns.ollama.modelos.slice(0, 3).map((m) => m.id).join(', ')}` : ''}` : 'Local, not found on this computer', state: dotState(conns.ollama.online, conns.ollama.online ? 'Connected' : 'Not connected'), actions: '<button type="button" class="btn" data-ollama>Manage</button>' },
    ...local.map((a) => ({ name: a.nome.split(' (')[0], chip: false, what: a.online ? `Local, ${a.modelos} model${a.modelos === 1 ? '' : 's'}` : 'Local, not found on this computer', state: dotState(a.online, a.online ? 'Connected' : 'Not connected'), actions: `<button type="button" class="btn" data-refresh>${a.online ? 'Test' : 'Connect'}</button>` })),
  ];
  return `<h2 class="section-label">Subscriptions and local</h2>
    <div class="ktable" style="--cols: 150px minmax(0,1fr) 200px 220px">${subRows.map((r) => `<div class="ktable-row" style="cursor:default">
      <span>${r.chip ? aiChip(r.name) : `<b class="who">${brandSvg(r.name) ?? ''}${escape(r.name)}</b>`}</span><span class="sub">${escape(r.what)}</span><span>${r.state}</span><span class="row-actions">${r.actions}</span></div>`).join('')}</div>
    <h2 class="section-label">APIs, pay per use</h2>
    <div class="api-grid">${paid.map((a) => `<button type="button" class="api-tile" data-key="${escape(a.id)}" aria-label="${escape(a.nome)}${a.configurada ? ', connected' : ''}"><span class="who">${brandSvg(a.id) ?? ''}${escape(a.nome.split(' (')[0])}</span>${a.configurada ? (a.online ? ic('check', 'ok') : ic('x', 'bad')) : '<span aria-hidden="true">+</span>'}</button>`).join('')}</div>`;
}

/** Connect an AI (W21c): pick the AI, paste the key (and the address for Azure or a custom API), test it, connect.
 *  Choosing a subscription switches to its sign-in (W21b). Connect stays off until the key works. */
function keyModal(id: string, done: () => void) {
  const apis = [{ id: 'gemini', nome: 'Gemini', site: 'aistudio.google.com', configurada: conns.gemini.configurada, endereco: false }, ...conns.apis.filter((a) => !a.local)];
  const subs = conns.assinaturas ?? [];
  const pick = (x: string) => apis.find((a) => a.id === x) ?? apis[0];
  let a = pick(id);
  let tested = false;
  const nameOf = (x) => x.nome.split(' (')[0];
  modal({
    title: 'Connect an AI',
    body: `<p class="sub">Subscriptions sign in through their own program. APIs use a key.</p>
      <label class="f" for="ai-pick">AI</label><select id="ai-pick" name="ai">${subs.map((x) => `<option value="sub:${escape(x.id)}">${escape(x.nome)} (subscription)</option>`).join('')}${apis.map((x) => `<option value="${escape(x.id)}" ${x.id === a.id ? 'selected' : ''}>${escape(nameOf(x))}${x.configurada ? ' · connected' : ''}</option>`).join('')}</select>
      <div data-address hidden><label class="f" for="api-url">Address</label><input id="api-url" name="endereco" placeholder="https://your-resource.openai.azure.com/openai/v1"></div>
      <label class="f" for="api-key">API key</label><input id="api-key" type="password" name="chave" autocomplete="off" required>
      <p class="sub">Saved on this computer only. Keita never sends it anywhere else.</p>
      <p class="sub" data-site></p>
      <div class="key-result" data-result role="status"></div>`,
    foot: `<button type="submit" value="remove" class="danger" formnovalidate style="margin-right:auto" data-remove hidden>Disconnect</button><button type="submit" value="cancel" formnovalidate>Cancel</button><button type="submit" value="test" formnovalidate>Test key</button><button type="submit" value="save" class="primary" data-connect disabled>Connect</button>`,
    onOpen: (form, close) => {
      const sync = () => {
        const v = (form.querySelector('[name=ai]') as HTMLSelectElement).value;
        if (v.startsWith('sub:')) { close(); openTerminal(v.slice(4)); return; }
        a = pick(v);
        tested = false;
        (form.querySelector('[data-address]') as HTMLElement).hidden = !a.endereco;
        (form.querySelector('[data-remove]') as HTMLElement).hidden = !a.configurada;
        (form.querySelector('[data-site]') as HTMLElement).innerHTML = a.site ? `Create a key at <b>${escape(a.site)}</b>.` : '';
        (form.querySelector('[data-result]') as HTMLElement).innerHTML = '';
        (form.querySelector('[data-connect]') as HTMLButtonElement).disabled = true;
        (form.querySelector('[name=chave]') as HTMLInputElement).placeholder = a.configurada ? 'Replace the key…' : 'Paste the key';
      };
      form.addEventListener('change', (e) => { if ((e.target as HTMLElement).matches('[name=ai]')) sync(); });
      form.addEventListener('input', (e) => { if ((e.target as HTMLElement).matches('[name=chave], [name=endereco]')) { tested = false; (form.querySelector('[data-connect]') as HTMLButtonElement).disabled = true; } });
      sync();
    },
    onSubmit: async (f, action) => {
      if (action === 'cancel') return;
      const path = a.id === 'gemini' ? '/conexoes/gemini' : `/conexoes/api/${a.id}`;
      if (action === 'remove') {
        if (!(await confirmDialog({ title: `Disconnect ${nameOf(a)}?`, text: 'The key is removed from this computer. Agents that use it switch to another AI.', confirm: 'Disconnect', cancel: 'Keep connected' }))) throw new Error('Canceled');
        await api(path, { method: 'DELETE' });
        await loadModels();
        return done();
      }
      const body = { chave: String(f.get('chave') ?? '').trim(), endereco: String(f.get('endereco') ?? '').trim() };
      const result = document.querySelector<HTMLElement>('#modal-root [data-result]')!;
      if (action === 'test') {
        result.className = 'key-result';
        result.textContent = 'Testing…';
        try {
          // Gemini has no separate test: saving tests it
          const r = a.id === 'gemini' ? null : await api(`${path}/testar`, { method: 'POST', body });
          tested = true;
          result.className = 'key-result ok';
          result.innerHTML = `${ic('check')} ${r ? `Key works. ${r.modelos} models available.` : 'Ready to test on connect.'}`;
          (document.querySelector('#modal-root [data-connect]') as HTMLButtonElement).disabled = false;
        } catch (err) { result.className = 'key-result bad'; result.textContent = err.message; }
        throw new Error('Canceled'); // stays open
      }
      if (!tested) throw new Error('Test the key first');
      const r = await api(path, { method: 'PUT', body });
      toast(`${nameOf(a)} connected: ${r.modelos ?? 0} models`, 'ok');
      await loadModels();
      done();
    },
  });
}

/** Connect an AI from anywhere (the first run, W07): loads the connections, then opens W21c. */
export async function connectAiModal(id: string) {
  conns = await api('/conexoes');
  keyModal(id, () => { loadModels(); });
}

function budgetModal(id: string, done: () => void) {
  const c = quotas!.cotas.find((x) => x.id === id);
  modal({
    title: `${escape(c.nome)} budget`,
    body: `<p class="sub">How many requests your agents may make in each window. Empty means no limit.</p>
      ${c.janelas.filter((j) => !String(j.fonte ?? '').startsWith('informado')).map((j) => `<label class="f">Requests per ${escape(j.nome.toLowerCase())}</label><input type="number" min="1" name="${escape(`${c.id}:${j.tipo}`)}" value="${j.limite ?? ''}" placeholder="No limit">`).join('')}`,
    foot: '<button type="submit" value="cancel" formnovalidate>Cancel</button><button type="submit" value="save" class="primary">Save budget</button>',
    onSubmit: async (f, action) => {
      if (action === 'cancel') return;
      const o = { ...(quotas!.orcamentos ?? {}) };
      for (const [k, v] of f) { if (v) o[k] = Number(v); else delete o[k]; }
      await api('/cotas/orcamentos', { method: 'PUT', body: o });
      toast('Budget saved', 'ok');
      done();
    },
  });
}

function draw(el: HTMLElement, tab: 'quotas' | 'connections') {
  el.innerHTML = `<div class="page-head"><div><h1 tabindex="-1">AIs</h1><p class="sub">${tab === 'quotas' ? 'How much each AI has left, and how much you want to spend.' : 'Connect subscriptions, local models and APIs. Your keys stay on this computer.'}</p></div>
    <div class="page-actions"><button type="button" class="primary" data-connect>Connect an AI</button></div></div>
    <div class="tabs" role="tablist">${[['quotas', 'Quotas'], ['connections', 'Connections']].map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${tab === k}">${l}</button>`).join('')}</div>
    ${tab === 'quotas' ? quotasTab() : connectionsTab()}`;
}

const tabOf = (el: HTMLElement) => (el.dataset.page === 'connections' ? 'connections' : 'quotas');
async function load(el: HTMLElement) {
  const tab = tabOf(el);
  try {
    if (tab === 'quotas') quotas = await api('/cotas');
    else conns = await api('/conexoes');
  } catch (err) { toast(err.message, 'erro'); }
  if (tabOf(el) === tab && el.dataset.page) draw(el, tab);
}

let wired: HTMLElement | null = null;
for (const name of ['quotas', 'connections'] as const) {
  registerPage(name, {
    async render(el) {
      draw(el, name);
      await load(el);
      if (wired === el) return;
      wired = el;
      const mine = () => el.dataset.page === 'quotas' || el.dataset.page === 'connections';
      const reload = () => { load(el); updateMeters(); };
      el.addEventListener('click', async (e) => {
        if (!mine()) return;
        const t = e.target as HTMLElement;
        const tab = t.closest<HTMLElement>('[data-tab]')?.dataset.tab;
        if (tab) return go(tab === 'connections' ? '/ais/connections' : '/ais/quotas');
        if (t.closest('[data-connect]')) return keyModal('openai', reload);
        const budget = t.closest<HTMLElement>('[data-budget]')?.dataset.budget;
        if (budget) return budgetModal(budget, reload);
        const key = t.closest<HTMLElement>('[data-key]')?.dataset.key;
        if (key) return keyModal(key, reload);
        const disc = t.closest<HTMLElement>('[data-disconnect]')?.dataset.disconnect;
        if (disc) return keyModal(disc, reload);
        const sign = t.closest<HTMLElement>('[data-signin]')?.dataset.signin;
        if (sign) return void openTerminal(sign);
        if (t.closest('[data-ollama]')) return void import('../ui/connections.ts').then((m) => m.connectionsModal()).catch((err) => toast(err.message, 'erro'));
        if (t.closest('[data-refresh]')) { await loadModels(); return reload(); }
        const test = t.closest<HTMLButtonElement>('[data-test]');
        if (test) { test.disabled = true; test.textContent = 'Testing…'; try { await runTest(test.dataset.test!); } catch (err) { toast(err.message, 'erro'); } return reload(); }
      });
    },
    refresh() { /* the quotas come from the server; the page reloads them when opened and after each change */ },
  });
}
