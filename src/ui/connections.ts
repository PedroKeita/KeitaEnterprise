// Connections screen: Gemini key, local Ollama and subscription logins in an embedded terminal.
import { Terminal } from '@xterm/xterm';
import { confirmDialog } from './confirm.ts';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { $, api, toast } from './util.ts';
import { modal } from './modal.ts';
import { escape } from '../scene/office.ts';

const statusInfo = (ok: boolean, yes: string, noLabel: string) => `<span class="estado-con ${ok ? 'ok' : 'off'}"><span class="bolinha"></span>${ok ? yes : noLabel}</span>`;

function geminiCard(g) {
  return `<section class="con" aria-labelledby="con-gemini">
    <div class="con-head"><h3 id="con-gemini">Gemini (API)</h3>${statusInfo(g.configurada, `connected · ${escape(g.mascara)}`, 'no key')}</div>
    <p class="sub">Paste the Google AI Studio key. It is tested before saving, stays only in this PC's .env file and is never shown in full again.</p>
    <div class="con-linha">
      <input type="password" name="chave" autocomplete="off" placeholder="${g.configurada ? 'Replace the key…' : 'Paste the key here'}" aria-label="Gemini key">
      <button type="button" data-con="gemini-salvar">Test and save</button>
      ${g.configurada ? '<button type="button" class="ghost" data-con="gemini-remover">Remove</button>' : ''}
    </div>
  </section>`;
}

function apisCard(entries) {
  return `<section class="con" aria-labelledby="con-apis">
    <div class="con-head"><h3 id="con-apis">Other AIs</h3></div>
    <p class="sub">Use your own key for each service. It is tested before saving and stays only on this PC.</p>
    ${entries.map((a) => `<div class="con-api">
      <div class="con-linha"><b>${escape(a.nome)}</b>${statusInfo(a.online, a.local ? `running · ${a.modelos} model(s)` : `connected · ${escape(a.mascara)} · ${a.modelos} model(s)`, a.local ? 'not found' : a.configurada ? 'key has a problem' : 'no key')}</div>
      ${a.erro && a.configurada ? `<div class="sub" style="color:#b91c1c">${escape(a.erro)}</div>` : ''}
      ${a.local
        ? `<p class="sub">Open ${escape(a.nome.split(' (')[0])}, load a model and start the local server. Download it at <b>${escape(a.site)}</b>.</p>`
        : `<div class="con-linha"><input type="password" name="chave-${a.id}" autocomplete="off" placeholder="${a.configurada ? 'Replace the key…' : `Key (get it at ${escape(a.site)})`}" aria-label="${escape(a.nome)} key">
           <button type="button" data-con="api-salvar" data-prov="${a.id}">Test and save</button>
           ${a.configurada ? `<button type="button" class="ghost" data-con="api-remover" data-prov="${a.id}">Remove</button>` : ''}</div>`}
    </div>`).join('')}
  </section>`;
}

function ollamaCard(o) {
  const downloading = o.downloads.filter((d) => !d.fim || d.erro);
  return `<section class="con" aria-labelledby="con-ollama">
    <div class="con-head"><h3 id="con-ollama">Ollama (local, free)</h3>${statusInfo(o.online, `running · ${o.modelos.length} model(s)`, 'not found')}</div>
    ${o.online
      ? `<p class="sub">${o.modelos.length ? o.modelos.map((m) => `<span class="chip">${escape(m.id)}</span>`).join(' ') : 'No models downloaded yet.'}</p>
         <div class="con-linha"><input name="modelo" placeholder="e.g. qwen3:8b" aria-label="Model to download"><button type="button" data-con="ollama-baixar">Download model</button></div>
         ${downloading.map((d) => `<div class="sub">${escape(d.modelo)}: ${d.erro ? `<b style="color:#b91c1c">error: ${escape(d.erro)}</b>` : `${escape(d.status)} · ${d.pct}%`}<div class="cota-barra"><div style="width:${d.pct}%;background:var(--accent)"></div></div></div>`).join('')}`
      : `<p class="sub">Install it from <b>ollama.com</b>, open Ollama and click Refresh. The app looks for it at ${escape(o.url)}.</p>`}
  </section>`;
}

function subscriptionsCard(listArr) {
  return `<section class="con" aria-labelledby="con-ass">
    <div class="con-head"><h3 id="con-ass">Subscriptions</h3></div>
    <p class="sub">Login is done by each subscription's own program, in a terminal right here. No key is used.</p>
    ${listArr.map((a) => `<div class="con-linha con-ass">
      <b>${escape(a.nome)}</b>${statusInfo(a.disponivel, `installed${a.versao ? ` · ${escape(a.versao)}` : ''}`, 'not detected')}
      <span class="spacer"></span>
      <button type="button" data-con="login" data-prov="${a.id}">Log in</button>
      ${a.id === 'claude' ? '' : `<button type="button" class="ghost" data-con="testar" data-prov="${a.id}">Test</button>`}
    </div>`).join('')}
  </section>`;
}

export async function connectionsModal() {
  const payload = await api('/conexoes');
  modal({
    title: 'AI connections',
    wide: true,
    body: `<div id="con-corpo">${geminiCard(payload.gemini)}${ollamaCard(payload.ollama)}${subscriptionsCard(payload.assinaturas)}${apisCard(payload.apis ?? [])}</div>`,
    foot: '<button type="button" class="ghost" data-con="atualizar">Refresh</button>',
    onOpen: (form) => {
      let timer = 0;
      const redraw = async () => {
        if (!form.isConnected) return clearInterval(timer);
        const d = await api('/conexoes');
        const bodyEl = $('#con-corpo', form);
        // keep what was typed (the screen is redrawn every 1.5 s during a download)
        const typed = [...bodyEl.querySelectorAll('input[name]')].map((i: HTMLInputElement) => [i.name, i.value]).filter(([, v]) => v);
        bodyEl.innerHTML = geminiCard(d.gemini) + ollamaCard(d.ollama) + subscriptionsCard(d.assinaturas) + apisCard(d.apis ?? []);
        for (const [k, v] of typed) { const el = form.elements.namedItem(k) as HTMLInputElement | null; if (el) el.value = v; }
        if (!d.ollama.downloads.some((x) => !x.fim)) { clearInterval(timer); timer = 0; }
      };
      const track = () => { if (!timer) timer = window.setInterval(redraw, 1500); };
      form.addEventListener('click', async (e) => {
        const b = (e.target as HTMLElement).closest('[data-con]') as HTMLButtonElement | null;
        if (!b) return;
        const action = b.dataset.con, prov = b.dataset.prov;
        b.disabled = true;
        try {
          if (action === 'gemini-salvar') {
            const field = form.elements.namedItem('chave') as HTMLInputElement;
            if (!field.value.trim()) throw new Error('Paste the key first');
            const r = await api('/conexoes/gemini', { method: 'PUT', body: { chave: field.value.trim() } });
            field.value = '';
            toast(`Gemini connected (${r.modelos} models)`);
          }
          if (action === 'gemini-remover' && await confirmDialog({ title: 'Disconnect Gemini?', text: 'The key is removed from this computer. Agents that use Gemini switch to another AI.', confirm: 'Disconnect', cancel: 'Keep connected' })) await api('/conexoes/gemini', { method: 'DELETE' });
          if (action === 'ollama-baixar') {
            const modelId = (form.elements.namedItem('modelo') as HTMLInputElement).value.trim();
            if (!modelId) throw new Error('Say which model to download');
            await api('/conexoes/ollama/baixar', { method: 'POST', body: { modelo: modelId } });
            track();
          }
          if (action === 'api-salvar') {
            const inputField = form.elements.namedItem(`chave-${prov}`) as HTMLInputElement;
            if (!inputField.value.trim()) throw new Error('Paste the key first');
            const r = await api(`/conexoes/api/${prov}`, { method: 'PUT', body: { chave: inputField.value.trim() } });
            inputField.value = '';
            toast(`Connected (${r.modelos} models)`);
          }
          if (action === 'api-remover' && await confirmDialog({ title: 'Disconnect this AI?', text: 'The key is removed from this computer. Agents that use it switch to another AI.', confirm: 'Disconnect', cancel: 'Keep connected' })) await api(`/conexoes/api/${prov}`, { method: 'DELETE' });
          if (action === 'login') openTerminal(prov);
          if (action === 'testar') await runTest(prov);
          await redraw();
        } catch (err) { toast(err.message, 'erro'); } finally { if (b.isConnected) b.disabled = false; }
      });
      if (payload.ollama.downloads.some((x) => !x.fim)) track();
    },
  });
}

export async function runTest(prov: string) {
  const { options } = await api('/models');
  const spec = (options ?? []).find((o) => o.id.startsWith(`${prov}:`))?.id ?? `${prov}:`;
  const r = await api('/cerebro/testar', { method: 'POST', body: { spec } });
  if (r.ok === false) throw new Error(r.erro || 'No answer');
  toast(`${prov}: answered, login ok`);
}

/** Window with a real terminal running the subscription login. */
export function openTerminal(prov: string) {
  return terminalWindow(`Login · ${prov}`, (cols, rows) => api('/terminal', { method: 'POST', body: { provedor: prov, cols, rows } }));
}

/** A real terminal in a window (the subscriptions sign in through their own program). */
export async function terminalWindow(title: string, start: (cols: number, rows: number) => Promise<{ id: string; dica?: string }>) {
  const box = document.createElement('div');
  box.className = 'term-janela';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', title);
  box.innerHTML = `<div class="term-topo"><b>${escape(title)}</b><span class="sub" data-dica></span><button type="button" class="ghost" data-fechar aria-label="Close terminal">Close</button></div><div class="term-area"></div>`;
  document.body.append(box);
  const term = new Terminal({ fontSize: 13, cursorBlink: true, convertEol: false, theme: { background: '#0f172a' } });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open($('.term-area', box));
  fit.fit();
  let id = '', source: EventSource | null = null;
  const closeWindow = () => {
    source?.close();
    if (id) api(`/terminal/${id}`, { method: 'DELETE' }).catch(() => {});
    term.dispose(); box.remove(); removeEventListener('resize', adjust);
  };
  const adjust = () => { fit.fit(); if (id) api(`/terminal/${id}/tamanho`, { method: 'POST', body: { cols: term.cols, rows: term.rows } }).catch(() => {}); };
  $('[data-fechar]', box).addEventListener('click', closeWindow);
  addEventListener('resize', adjust);
  try {
    const r = await start(term.cols, term.rows);
    id = r.id;
    $('[data-dica]', box).textContent = r.dica ?? '';
  } catch (err) { toast(err.message, 'erro'); return closeWindow(); }
  source = new EventSource(`/api/terminal/${id}/saida`);
  source.onmessage = (ev) => term.write(JSON.parse(ev.data));
  // batch keys for a few ms so we don't send one POST per key
  let queue = '', scheduled = 0;
  term.onData((d) => {
    queue += d;
    if (scheduled) return;
    scheduled = window.setTimeout(() => {
      const dataObj = queue; queue = ''; scheduled = 0;
      api(`/terminal/${id}/entrada`, { method: 'POST', body: { dados: dataObj } }).catch((e) => toast(e.message, 'erro'));
    }, 15);
  });
  term.focus();
}
