// Connectors screen (V2 / H9): MCP servers the agents can use, in the style of Claude's connectors.
// Ready-made ones (LousIA, Figma, GitHub, Notion, Obsidian) and "Add custom connector" (HTTP address or command).
// Each tool has a permission: Always allow, Ask first (becomes a Decision) or Block.
import { api, toast, escape } from '../ui/util.ts';
import { confirmOrStop } from '../ui/confirm.ts';
import { modal } from '../ui/modal.ts';

const PERMS = [['allow', 'Always allow'], ['ask', 'Ask first'], ['block', 'Block']] as const;
const STATUS = { ok: 'Connected', erro: 'Not connected', off: 'Off', auth: 'Sign-in needed' };

async function load() { return api('/connectors') as Promise<{ connectors: any[]; presets: any[] }>; }

/** The Connectors page (src/screens/connectorsPage.ts) redraws when a connector changes. */
export const connectorsChanged = () => document.dispatchEvent(new Event('keita:connectors'));

export async function connectorsModal() {
  let data: { connectors: any[]; presets: any[] };
  try { data = await load(); } catch (e) { return toast(`Could not load the connectors: ${e.message}`, 'erro'); }
  const added = new Set(data.connectors.map((c) => c.preset).filter(Boolean));
  const card = (c) => `<li class="conn-card">
      <div class="conn-main"><b>${escape(c.name)}</b>
        <span class="state-pill conn-${escape(c.status)}">${STATUS[c.status] ?? c.status}</span>
        <div class="sub">${escape(c.kind === 'http' ? c.url ?? '' : [c.command, ...(c.args ?? [])].join(' '))}</div>
        ${c.status === 'erro' && c.error ? `<div class="sub conn-error">${escape(c.error)}</div>` : ''}
        ${c.capability ? `<div class="sub">Used by departments with “${escape(c.capability === 'diagrams' ? 'Draw diagrams' : c.capability)}”.</div>` : ''}
      </div>
      <div class="conn-actions">${c.auth === 'oauth' && !c.signedIn ? `<button type="button" class="primary" data-signin="${escape(c.id)}">Sign in</button>` : ''}<button type="button" data-edit="${escape(c.id)}">Manage</button></div>
    </li>`;
  modal({
    title: 'Connectors',
    wide: true,
    body: `
      <p class="sub">Connectors give the agents tools from other apps. Every AI in the company can use them; each department picks the ones it needs on the Team screen.</p>
      <h3 class="text-label">Connected</h3>
      <ul class="conn-list">${data.connectors.map(card).join('') || '<li class="sub">None yet. Pick one below.</li>'}</ul>
      <h3 class="text-label">Add</h3>
      <ul class="conn-list">
        ${data.presets.filter((p) => !added.has(p.id)).map((p) => `<li class="conn-card"><div class="conn-main"><b>${escape(p.name)}</b><div class="sub">${escape(p.hint)}</div></div>
          <div class="conn-actions"><button type="button" data-add="${escape(p.id)}">Add</button></div></li>`).join('')}
        <li class="conn-card"><div class="conn-main"><b>Custom connector</b><div class="sub">Any MCP server: an HTTP address or a command that runs on this computer.</div></div>
          <div class="conn-actions"><button type="button" data-add="">Add</button></div></li>
      </ul>`,
    foot: '<button type="submit" value="close" class="primary">Done</button>',
    onOpen: (form) => form.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      const add = t.closest<HTMLElement>('[data-add]');
      if (add) return setTimeout(() => editConnector(null, data.presets.find((p) => p.id === add.dataset.add) ?? null), 30);
      const signin = t.closest<HTMLElement>('[data-signin]')?.dataset.signin;
      if (signin) return void signIn(signin);
      const edit = t.closest<HTMLElement>('[data-edit]')?.dataset.edit;
      if (edit) setTimeout(() => editConnector(data.connectors.find((c) => c.id === edit), null), 30);
    }),
    onSubmit: async () => {},
  });
}

/** Connector sign-in (W22b): the provider opens in the browser; this window waits and closes by itself when you
 *  approve, then the connector's permissions open (W23). Cancel stops waiting. */
export async function signIn(id: string) {
  let r;
  try { r = await api(`/connectors/${encodeURIComponent(id)}/entrar`, { method: 'POST' }); } catch (e) { return toast(e.message, 'erro'); }
  if (r.status === 'ok') { toast(`${r.name} connected: ${r.tools.length} tools`, 'ok'); return setTimeout(connectorsChanged, 30); }
  window.open(r.signInUrl, '_blank', 'noopener');
  let watch = 0;
  const closeModal = modal({
    title: `Connect ${escape(r.name)}`,
    body: `<p class="sub">${escape(r.name)} opens in your browser. Choose what Keita can see and come back.</p>
      <div class="task-notice"><b>Waiting for ${escape(r.name)}</b><span>This closes by itself when you approve. Then you choose the departments that can use it.</span></div>
      <p class="page-note">Writing and deleting ask you first, until you change it.</p>`,
    foot: '<button type="submit" value="cancel" formnovalidate>Cancel</button><button type="submit" value="again" formnovalidate>Open the browser again</button>',
    onSubmit: (_f, action) => {
      if (action === 'again') { window.open(r.signInUrl, '_blank', 'noopener'); throw new Error('Canceled'); }
      clearInterval(watch);
    },
  });
  const started = Date.now();
  watch = window.setInterval(async () => {
    if (!document.querySelector('#modal-root .modal') || Date.now() - started > 10 * 60_000) return clearInterval(watch);
    try {
      const { connectors } = await load();
      const now = connectors.find((c) => c.id === id);
      if (now?.signedIn) {
        clearInterval(watch);
        closeModal();
        toast(now.status === 'ok' ? `${now.name} connected: ${now.tools.length} tools` : `${now.name}: ${now.error ?? 'signed in'}`, now.status === 'ok' ? 'ok' : 'erro');
        connectorsChanged();
        const { go } = await import('../app/router.ts');
        go(`/connectors/${encodeURIComponent(id)}`);
      }
    } catch { /* server restarting */ }
  }, 2000);
}

const pairs = (o: Record<string, string> | undefined) => Object.entries(o ?? {}).map(([k, v]) => `${k}=${v}`).join('\n');
function parsePairs(text: string) {
  const out: Record<string, string> = {};
  for (const line of String(text ?? '').split('\n')) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

/** Add or manage one connector: address or command, secrets, and the permission of each tool. */
export function editConnector(c: any | null, preset: any | null) {
  const src = c ?? preset ?? { kind: 'http' };
  const kind = src.kind ?? 'http';
  const tools = c?.tools ?? [];
  const only = new Set(c?.only ?? []);
  modal({
    title: c ? escape(c.name) : `Add ${escape(preset?.name ?? 'custom connector')}`,
    wide: true,
    body: `
      ${src.hint ? `<p class="sub">${escape(src.hint)}</p>` : ''}
      <label class="f">Name</label><input name="name" value="${escape(src.name ?? '')}" required maxlength="60" placeholder="E.g.: My MCP server">
      <label class="f">Type</label>
      <div class="seg" role="radiogroup" aria-label="Type">
        <label><input type="radio" name="kind" value="http" ${kind === 'http' ? 'checked' : ''}><span>HTTP address</span></label>
        <label><input type="radio" name="kind" value="stdio" ${kind === 'stdio' ? 'checked' : ''}><span>Command on this computer</span></label>
      </div>
      <div class="conn-http" ${kind === 'http' ? '' : 'hidden'}>
        <label class="f">Address</label><input name="url" value="${escape(src.url ?? '')}" placeholder="http://localhost:5175/mcp">
        <label class="f">Headers (one per line, Name=value)</label>
        <textarea name="headers" rows="2" placeholder="Authorization=Bearer …">${escape(pairs(c?.headers ?? preset?.headers))}</textarea>
      </div>
      <div class="conn-stdio" ${kind === 'stdio' ? '' : 'hidden'}>
        <label class="f">Command</label><input name="command" value="${escape(src.command ?? '')}" placeholder="npx">
        <label class="f">Arguments (one per line)</label><textarea name="args" rows="2">${escape((src.args ?? []).join('\n'))}</textarea>
        <label class="f">Environment (one per line, NAME=value)</label><textarea name="env" rows="2">${escape(pairs(c?.env ?? preset?.env))}</textarea>
      </div>
      <div class="sub">Secrets stay on this computer and are never shown again (they appear as ••••).${(c ?? preset)?.auth === 'oauth' ? ' This one uses “Sign in” with your account: no token needed.' : ''}</div>
      ${!c && !preset ? '<label class="check trust"><input type="checkbox" name="trust" data-trust> I trust this connector. It runs on this computer, or talks to this address, with what I allow.</label>' : ''}
      <label class="f">New tools start as</label>
      <select name="defaultPermission">${PERMS.map(([v, l]) => `<option value="${v}" ${(src.defaultPermission ?? 'ask') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
      ${c ? `<label class="cap" style="margin-top:12px"><input type="checkbox" name="enabled" ${c.enabled ? 'checked' : ''}><span><b>On</b><span class="sub">Off keeps the settings but no agent uses it.</span></span></label>` : ''}
      ${c ? `<h3 class="text-label" style="margin-top:16px">Tools ${tools.length ? `(${tools.length})` : ''}</h3>
        ${c.status === 'erro' ? `<div class="sub conn-error">${escape(c.error ?? 'Not connected')}</div>` : ''}
        <table class="conn-tools"><tbody>${tools.map((t) => `<tr ${only.size && !only.has(t.name) ? 'class="conn-hidden" title="Not exposed by this connector"' : ''}>
          <td><b>${escape(t.name)}</b><div class="sub">${escape(String(t.description ?? '').slice(0, 140))}</div></td>
          <td><select name="perm:${escape(t.name)}" aria-label="Permission for ${escape(t.name)}">${PERMS.map(([v, l]) => `<option value="${v}" ${(c.effective?.[t.name] ?? c.permissions?.[t.name] ?? c.defaultPermission) === v ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
        </tr>`).join('') || '<tr><td class="sub">No tools read yet. Use “Test connection”.</td></tr>'}</tbody></table>` : ''}`,
    foot: `${c ? '<button type="submit" value="delete" class="danger" formnovalidate style="margin-right:auto">Remove</button><button type="submit" value="refresh" formnovalidate>Test connection</button>' : ''}${c?.auth === 'oauth' ? `<button type="submit" value="${c.signedIn ? 'signout' : 'signin'}" formnovalidate>${c.signedIn ? 'Sign out' : 'Sign in'}</button>` : ''}<button type="submit" value="save" class="primary" ${!c && !preset ? 'data-trust-gate disabled' : ''}>${c ? 'Save' : preset ? 'Add and connect' : 'Add connector'}</button>`,
    onOpen: (form) => form.addEventListener('change', (e) => {
      const t = e.target as HTMLInputElement;
      if (t.matches('[data-trust]')) { (form.querySelector('[data-trust-gate]') as HTMLButtonElement).disabled = !t.checked; return; }
      if (t.name !== 'kind') return;
      (form.querySelector('.conn-http') as HTMLElement).hidden = t.value !== 'http';
      (form.querySelector('.conn-stdio') as HTMLElement).hidden = t.value !== 'stdio';
    }),
    onSubmit: async (f, action) => {
      if (action === 'delete') {
        await confirmOrStop({ title: `Disconnect ${c.name}?`, text: 'The departments stop using it and its permissions are forgotten.', confirm: 'Disconnect', cancel: 'Keep connected' });
        await api(`/connectors/${encodeURIComponent(c.id)}`, { method: 'DELETE' });
        return setTimeout(connectorsChanged, 30);
      }
      if (action === 'signin') return void setTimeout(() => signIn(c.id), 30);
      if (action === 'signout') {
        await api(`/connectors/${encodeURIComponent(c.id)}/sair`, { method: 'POST' });
        toast(`Signed out of ${c.name}.`, 'ok');
        return setTimeout(connectorsChanged, 30);
      }
      if (action === 'refresh') {
        const r = await api(`/connectors/${encodeURIComponent(c.id)}/refresh`, { method: 'POST' });
        toast(r.status === 'ok' ? `${r.name}: ${r.tools.length} tools` : `${r.name}: ${r.error ?? 'not connected'}`, r.status === 'ok' ? 'ok' : 'erro');
        return setTimeout(() => editConnector(r, null), 30);
      }
      const permissions = {};
      for (const [k, v] of f.entries()) if (String(k).startsWith('perm:')) permissions[String(k).slice(5)] = v;
      const body: any = {
        preset: preset?.id, name: f.get('name'), kind: f.get('kind'),
        url: f.get('url'), headers: parsePairs(String(f.get('headers') ?? '')),
        command: f.get('command'), args: String(f.get('args') ?? '').split('\n').map((s) => s.trim()).filter(Boolean),
        env: parsePairs(String(f.get('env') ?? '')),
        defaultPermission: f.get('defaultPermission'), permissions,
      };
      if (c) body.enabled = f.get('enabled') === 'on';
      const r = c
        ? await api(`/connectors/${encodeURIComponent(c.id)}`, { method: 'PATCH', body })
        : await api('/connectors', { method: 'POST', body });
      toast(r.status === 'ok' ? `${r.name} connected: ${r.tools.length} tools` : `${r.name} saved, but not connected: ${r.error ?? ''}`, r.status === 'ok' ? 'ok' : 'erro');
      setTimeout(connectorsChanged, 30);
    },
  });
}
