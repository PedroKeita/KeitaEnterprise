// Quotas screen: usage bar for each AI and budgets.
import { $, api, toast } from './util.ts';
import { modal } from './modal.ts';
import { escape } from '../scene/office.ts';

// ---------- quotas: usage bar for each AI ----------
$('#mode-badge').style.cursor = 'pointer';
$('#mode-badge').addEventListener('click', () => quotasModal());
export async function quotasModal() {
  const when = (t) => {
    const m = Math.max(0, Math.round((t - Date.now()) / 60000));
    return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.round((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}min` : `${m} min`;
  };
  const color = (p) => (p >= 90 ? '#ef4444' : p >= 70 ? '#f59e0b' : '#22c55e');
  const icon = { claude: '', copilot: '', agy: '' };
  const draw = (payload) => payload.cotas.map((c) => `<div class="cota">
      <div class="cota-head"><b>${icon[c.id] ?? ''} ${escape(c.nome)}</b> <span class="chip">${c.estado === 'ok' ? 'connected' : c.estado === 'sem_cota' ? 'out of quota' : 'off'}</span></div>
      ${c.janelas.map((j) => `<div class="cota-linha">
        <div class="cota-rot"><span>${escape(j.nome)}</span><span>${j.pct == null ? '—' : `${j.pct}%`}</span></div>
        <div class="cota-barra"><div style="width:${j.pct ?? 0}%;background:${color(j.pct ?? 0)}"></div></div>
        <div class="sub">${escape(j.fonte)} · ${j.pedidos} request(s)${j.tokens ? ` · ${j.tokens.toLocaleString('en-US')} tokens` : ''}${j.volta ? ` · back at ${when(j.volta)}` : ''}</div>
        ${j.acabaEm ? `<div class="sub" style="color:#b45309"><b>At the current pace, runs out at ${when(j.acabaEm)}</b> (before it renews)</div>` : ''}
        ${j.fonte.startsWith('informado') ? '' : `<label class="sub">Budget (requests per ${escape(j.nome.toLowerCase())}): <input type="number" min="1" name="orc:${c.id}:${j.tipo}" value="${j.limite ?? ''}" placeholder="e.g. 200" style="width:90px"></label>`}
      </div>`).join('')}
    </div>`).join('');
  const dataObj = await api('/cotas');
  modal({
    title: 'AIs: quotas',
    wide: true,
    body: `<div class="sub" style="margin-bottom:8px">Claude reports the real percentage (5-hour and weekly windows) when it answers. Copilot and Antigravity don't: the bar uses the requests the app made against a budget you set. When a provider says the quota ran out, the bar stays full until it comes back.</div>
      <div class="cotas">${draw(dataObj)}</div>`,
    foot: '<button type="button" data-connections style="margin-right:auto">AI connections</button><button type="submit" value="salvar" class="primary">Save budgets</button>',
    onOpen: (form, close) => {
      // the AIs screen joins quotas and connections: the button switches to connections
      $('[data-connections]', form).addEventListener('click', () => { close(); document.querySelector<HTMLElement>('.rail [data-screen="ai"]')?.classList.add('on'); import('./connections.ts').then((m) => m.connectionsModal()).catch((e) => toast(e.message, 'erro')); });
      const timer = setInterval(async () => {
        if (!document.body.contains(form)) return clearInterval(timer);
        if (form.contains(document.activeElement) && (document.activeElement as HTMLElement).tagName === 'INPUT') return; // don't disturb someone who is typing
        try { $('.cotas', form).innerHTML = draw(await api('/cotas')); } catch { /* try again */ }
      }, 15000);
    },
    onSubmit: async (f) => {
      const o = {};
      for (const [k, v] of f) if (k.startsWith('orc:') && v) o[k.slice(4)] = Number(v);
      await api('/cotas/orcamentos', { method: 'PUT', body: o });
      toast('Budgets saved');
    },
  });
}
