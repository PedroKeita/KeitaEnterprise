// Connectors (Figma W22) and one connector's permissions (W23): which departments use it and what agents may do
// with each tool. Both save at once.
import { api, toast, escape } from '../ui/util.ts';
import { ctx } from '../app/ctx.ts';
import { registerPage } from '../app/pages.ts';
import { go } from '../app/router.ts';
import { confirmDialog } from '../ui/confirm.ts';
import { ic } from '../ui/kit.ts';
import { brandSvg } from '../ui/brands.ts';
import { editConnector, signIn } from './connectors.ts';

const CARDS: [string, string][] = [['lousia', 'Boards and diagrams your agents draw'], ['obsidian', 'Notes in your vault'], ['notion', 'Pages and databases'], ['figma', 'Files, components and comments'], ['github', 'Repositories, issues and pull requests'], ['gdrive', 'Docs, sheets and files']];
const PERMS: [string, string][] = [['allow', 'Always allow'], ['ask', 'Ask first'], ['block', 'Block']];
let data: { connectors: any[]; presets: any[] } | null = null;

const usersOf = (c) => ctx.state.departments.filter((d) => (d.connectors ?? []).includes(c.id) || (c.capability && (d.capabilityList ?? d.capabilities ?? []).includes?.(c.capability)));
const stateDot = (c) => c.status === 'ok' ? '<span class="conn-state ok"><span class="bolinha"></span>' : c.status === 'erro' ? '<span class="conn-state error"><span class="bolinha"></span>' : '<span class="conn-state"><span class="bolinha"></span>';
const usedText = (c) => { const u = usersOf(c); return u.length === 1 ? u[0].name : u.length ? `${u.length} departments` : 'No department yet'; };

function listView() {
  const byPreset = new Map(data!.connectors.filter((c) => c.preset).map((c) => [c.preset.replace(/-.*$/, ''), c]));
  const cardIds = new Set(CARDS.map(([id]) => id));
  const custom = data!.connectors.filter((c) => !c.preset || !cardIds.has(c.preset.replace(/-.*$/, '')));
  return `<div class="page-head"><div><h1 tabindex="-1">Connectors</h1><p class="sub">Let your agents work with other apps. You choose which departments use each one.</p></div>
      <div class="page-actions"><button type="button" data-custom>Add custom connector</button></div></div>
    <div class="conn-cards">${CARDS.map(([id, what]) => {
      const c = byPreset.get(id), p = data!.presets.find((x) => x.id === id);
      const name = c?.name ?? p?.name ?? id;
      return `<section class="conn-tile" aria-label="${escape(name)}">
        <div class="who"><span class="conn-mark" aria-hidden="true">${brandSvg(id, 22) ?? escape(name.slice(0, id === 'gdrive' ? 2 : 1).toUpperCase().replace('GO', 'GD'))}</span><span class="cell-main"><b>${escape(name)}</b><span class="sub">${escape(what)}</span></span></div>
        <div class="conn-tile-foot">${c ? `${stateDot(c)}${escape(c.status === 'ok' ? usedText(c) : c.status === 'auth' ? 'Sign-in needed' : c.status === 'erro' ? 'Did not start' : 'Off')}</span><button type="button" class="btn" data-manage="${escape(c.id)}">Manage</button>`
          : `<span></span><button type="button" class="btn primary" data-connect="${escape(id)}">Connect</button>`}</div>
      </section>`;
    }).join('')}</div>
    ${custom.length ? `<h2 class="section-label">Custom</h2><div class="ktable" style="--cols: minmax(0,1fr) auto auto">${custom.map((c) => `<div class="ktable-row" style="cursor:default">
      <span class="who">${ic('terminal')}<span class="cell-main"><b>${escape(c.name)}</b><span class="sub text-mono">${escape(c.kind === 'http' ? c.url ?? '' : [c.command, ...(c.args ?? [])].join(' '))}</span></span></span>
      <span>${stateDot(c)}${escape(c.status === 'ok' ? `${c.tools?.length ?? 0} tools` : c.status === 'erro' ? 'Did not start' : c.status === 'auth' ? 'Sign-in needed' : 'Off')}</span></span>
      <span class="row-actions">${c.status === 'erro' ? `<button type="button" class="btn" data-retry="${escape(c.id)}">Try again</button>` : ''}<button type="button" class="btn" data-manage="${escape(c.id)}">Manage</button></span></div>`).join('')}</div>` : ''}`;
}

function detailView(id: string) {
  const c = data!.connectors.find((x) => x.id === id);
  if (!c) return `<div class="page-empty"><p>This connector is not connected.</p><button type="button" class="btn" data-back>Back to Connectors</button></div>`;
  const only = new Set(c.only ?? []);
  const tools = (c.tools ?? []).filter((t) => !only.size || only.has(t.name));
  const users = new Set(usersOf(c).map((d) => d.id));
  return `<nav class="crumbs"><button type="button" class="link-btn" data-back>${ic('back')} Connectors</button><span class="sub">/ ${escape(c.name)}</span></nav>
    <div class="page-head"><div class="who"><span class="conn-mark lg" aria-hidden="true">${brandSvg(c.preset ?? c.name, 26) ?? escape(c.name.slice(0, 1))}</span><span><h1 tabindex="-1">${escape(c.name)}</h1><p class="sub">${escape(c.status === 'ok' ? `Connected · ${c.tools?.length ?? 0} tools` : c.error ?? 'Not connected')}</p></span></div>
      <div class="page-actions">${c.auth === 'oauth' && !c.signedIn ? `<button type="button" class="primary" data-signin="${escape(c.id)}">Sign in</button>` : ''}<button type="button" data-edit="${escape(c.id)}">Settings</button><button type="button" data-disconnect="${escape(c.id)}">Disconnect</button></div></div>
    <div class="conn-detail">
      <section><h2 class="h-small">Departments that use it</h2>
        ${ctx.state.departments.map((d) => `<label class="toggle-row"><span>${escape(d.name)}</span><span class="switch"><input type="checkbox" data-dept="${escape(d.id)}" ${users.has(d.id) ? 'checked' : ''} ${c.capability && (d.capabilityList ?? []).includes?.(c.capability) ? 'disabled title="On through the department capability"' : ''}><span></span></span></label>`).join('')}</section>
      <section><div class="row-between"><h2 class="h-small">What agents can do</h2><span class="sub text-mono">${tools.length} tool${tools.length === 1 ? '' : 's'}</span></div>
        ${tools.length ? `<div class="ktable" style="--cols: minmax(0,1fr) auto">${tools.map((t) => {
          const cur = c.effective?.[t.name] ?? c.permissions?.[t.name] ?? c.defaultPermission;
          return `<div class="ktable-row" style="cursor:default"><span class="cell-main"><b>${escape(t.title ?? t.name)} <span class="sub text-mono">${escape(t.name)}</span></b><span class="sub">${escape(String(t.description ?? '').slice(0, 110))}</span></span>
            <span class="seg-tabs" role="radiogroup" aria-label="Permission for ${escape(t.name)}">${PERMS.map(([v, l]) => `<label><input type="radio" name="perm:${escape(t.name)}" value="${v}" ${cur === v ? 'checked' : ''} data-perm="${escape(t.name)}"><span>${cur === v ? ic(v === 'allow' ? 'check' : v === 'ask' ? 'shield' : 'x') : ''}${l}</span></label>`).join('')}</span></div>`;
        }).join('')}</div>` : `<p class="sub">${c.status === 'ok' ? 'This connector has no tools.' : 'Connect it to see its tools.'}</p>`}</section>
    </div>`;
}

async function load(el: HTMLElement) {
  try { data = await api('/connectors'); } catch (err) { return toast(`Could not load the connectors: ${err.message}`, 'erro'); }
  draw(el);
}
function draw(el: HTMLElement) {
  if (!data) { el.innerHTML = '<div class="page-head"><div><h1 tabindex="-1">Connectors</h1><p class="sub">Loading…</p></div></div>'; return; }
  if (el.dataset.page === 'connector') el.innerHTML = detailView(el.dataset.connector!);
  else if (el.dataset.page === 'connectors') el.innerHTML = listView();
}

async function connect(presetId: string, el: HTMLElement) {
  const p = data!.presets.find((x) => x.id === presetId);
  if (!p) return;
  if (p.auth !== 'oauth') return editConnector(null, p);
  try {
    const c = await api('/connectors', { method: 'POST', body: { preset: p.id } });
    await load(el);
    signIn(c.id);
  } catch (err) { toast(err.message, 'erro'); }
}

let wired: HTMLElement | null = null;
for (const name of ['connectors', 'connector'] as const) {
  registerPage(name, {
    async render(el, params) {
      if (name === 'connector') el.dataset.connector = params.id; else delete el.dataset.connector;
      draw(el);
      await load(el);
      if (wired === el) return;
      wired = el;
      const mine = () => el.dataset.page === 'connectors' || el.dataset.page === 'connector';
      document.addEventListener('keita:connectors', () => { if (mine()) load(el); });
      el.addEventListener('click', async (e) => {
        if (!mine()) return;
        const t = e.target as HTMLElement;
        if (t.closest('[data-back]')) return go('/connectors');
        if (t.closest('[data-custom]')) return editConnector(null, null);
        const conn = t.closest<HTMLElement>('[data-connect]')?.dataset.connect;
        if (conn) return connect(conn, el);
        const m = t.closest<HTMLElement>('[data-manage]')?.dataset.manage;
        if (m) return go(`/connectors/${encodeURIComponent(m)}`);
        const ed = t.closest<HTMLElement>('[data-edit]')?.dataset.edit;
        if (ed) return editConnector(data!.connectors.find((x) => x.id === ed), null);
        const si = t.closest<HTMLElement>('[data-signin]')?.dataset.signin;
        if (si) return signIn(si);
        const retry = t.closest<HTMLButtonElement>('[data-retry]');
        if (retry) { retry.disabled = true; retry.textContent = 'Starting…'; try { await api(`/connectors/${encodeURIComponent(retry.dataset.retry!)}/refresh`, { method: 'POST' }); } catch (err) { toast(err.message, 'erro'); } return load(el); }
        const disc = t.closest<HTMLElement>('[data-disconnect]')?.dataset.disconnect;
        if (disc) {
          const c = data!.connectors.find((x) => x.id === disc);
          if (!(await confirmDialog({ title: `Disconnect ${c.name}?`, text: 'The departments stop using it and its permissions are forgotten.', confirm: 'Disconnect', cancel: 'Keep connected' }))) return;
          try { await api(`/connectors/${encodeURIComponent(disc)}`, { method: 'DELETE' }); toast(`${c.name} disconnected`); go('/connectors'); } catch (err) { toast(err.message, 'erro'); }
        }
      });
      el.addEventListener('change', async (e) => {
        if (el.dataset.page !== 'connector') return;
        const t = e.target as HTMLInputElement;
        const c = data!.connectors.find((x) => x.id === el.dataset.connector);
        if (!c) return;
        try {
          if (t.dataset.dept) {
            const d = ctx.state.departments.find((x) => x.id === t.dataset.dept);
            const list = new Set<string>(d.connectors ?? []);
            if (t.checked) list.add(c.id); else list.delete(c.id);
            await api(`/departments/${d.id}`, { method: 'PATCH', body: { connectors: [...list] } });
            toast('Saved', 'ok');
          }
          if (t.dataset.perm) {
            const permissions = { ...(c.permissions ?? {}), [t.dataset.perm]: t.value };
            await api(`/connectors/${encodeURIComponent(c.id)}`, { method: 'PATCH', body: { permissions } });
            toast('Saved', 'ok');
            await load(el);
          }
        } catch (err) { toast(err.message, 'erro'); }
      });
    },
    refresh(el) { if (el.dataset.page === 'connector' && !el.contains(document.activeElement)) draw(el); },
  });
}
