// Tela Conexões: chave do Gemini, Ollama local e login das assinaturas num terminal embutido.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { $, api, toast } from './util.ts';
import { modal } from './modal.ts';
import { escape } from '../scene/office.ts';

const statusInfo = (ok: boolean, yes: string, noLabel: string) => `<span class="estado-con ${ok ? 'ok' : 'off'}"><span class="bolinha"></span>${ok ? yes : noLabel}</span>`;

function geminiCard(g) {
  return `<section class="con" aria-labelledby="con-gemini">
    <div class="con-head"><h3 id="con-gemini">Gemini (API)</h3>${statusInfo(g.configurada, `conectado · ${escape(g.mascara)}`, 'sem chave')}</div>
    <p class="sub">Cole a chave do Google AI Studio. Ela é testada antes de salvar, fica só no arquivo .env deste PC e nunca volta inteira para a tela.</p>
    <div class="con-linha">
      <input type="password" name="chave" autocomplete="off" placeholder="${g.configurada ? 'Trocar a chave…' : 'Cole a chave aqui'}" aria-label="Chave do Gemini">
      <button type="button" data-con="gemini-salvar">Testar e salvar</button>
      ${g.configurada ? '<button type="button" class="ghost" data-con="gemini-remover">Remover</button>' : ''}
    </div>
  </section>`;
}

function apisCard(entries) {
  return `<section class="con" aria-labelledby="con-apis">
    <div class="con-head"><h3 id="con-apis">Outras IAs</h3></div>
    <p class="sub">Use a sua própria chave de cada serviço. Ela é testada antes de salvar e fica só neste PC.</p>
    ${entries.map((a) => `<div class="con-api">
      <div class="con-linha"><b>${escape(a.nome)}</b>${statusInfo(a.online, a.local ? `rodando · ${a.modelos} modelo(s)` : `conectado · ${escape(a.mascara)} · ${a.modelos} modelo(s)`, a.local ? 'não encontrado' : a.configurada ? 'chave com problema' : 'sem chave')}</div>
      ${a.erro && a.configurada ? `<div class="sub" style="color:#b91c1c">${escape(a.erro)}</div>` : ''}
      ${a.local
        ? `<p class="sub">Abra o ${escape(a.nome.split(' (')[0])}, carregue um modelo e ligue o servidor local. Baixe em <b>${escape(a.site)}</b>.</p>`
        : `<div class="con-linha"><input type="password" name="chave-${a.id}" autocomplete="off" placeholder="${a.configurada ? 'Trocar a chave…' : `Chave (pegue em ${escape(a.site)})`}" aria-label="Chave de ${escape(a.nome)}">
           <button type="button" data-con="api-salvar" data-prov="${a.id}">Testar e salvar</button>
           ${a.configurada ? `<button type="button" class="ghost" data-con="api-remover" data-prov="${a.id}">Remover</button>` : ''}</div>`}
    </div>`).join('')}
  </section>`;
}

function ollamaCard(o) {
  const downloading = o.downloads.filter((d) => !d.fim || d.erro);
  return `<section class="con" aria-labelledby="con-ollama">
    <div class="con-head"><h3 id="con-ollama">Ollama (local, grátis)</h3>${statusInfo(o.online, `rodando · ${o.modelos.length} modelo(s)`, 'não encontrado')}</div>
    ${o.online
      ? `<p class="sub">${o.modelos.length ? o.modelos.map((m) => `<span class="chip">${escape(m.id)}</span>`).join(' ') : 'Nenhum modelo baixado ainda.'}</p>
         <div class="con-linha"><input name="modelo" placeholder="ex.: qwen3:8b" aria-label="Modelo para baixar"><button type="button" data-con="ollama-baixar">Baixar modelo</button></div>
         ${downloading.map((d) => `<div class="sub">${escape(d.modelo)}: ${d.erro ? `<b style="color:#b91c1c">erro: ${escape(d.erro)}</b>` : `${escape(d.status)} · ${d.pct}%`}<div class="cota-barra"><div style="width:${d.pct}%;background:var(--accent)"></div></div></div>`).join('')}`
      : `<p class="sub">Instale em <b>ollama.com</b>, abra o Ollama e clique em Atualizar. O app procura em ${escape(o.url)}.</p>`}
  </section>`;
}

function subscriptionsCard(listArr) {
  return `<section class="con" aria-labelledby="con-ass">
    <div class="con-head"><h3 id="con-ass">Assinaturas</h3></div>
    <p class="sub">O login é feito pelo próprio programa de cada assinatura, num terminal aqui dentro. Nenhuma chave é usada.</p>
    ${listArr.map((a) => `<div class="con-linha con-ass">
      <b>${escape(a.nome)}</b>${statusInfo(a.disponivel, `instalado${a.versao ? ` · ${escape(a.versao)}` : ''}`, 'não detectado')}
      <span class="spacer"></span>
      <button type="button" data-con="login" data-prov="${a.id}">Fazer login</button>
      ${a.id === 'claude' ? '' : `<button type="button" class="ghost" data-con="testar" data-prov="${a.id}">Testar</button>`}
    </div>`).join('')}
  </section>`;
}

export async function connectionsModal() {
  const payload = await api('/conexoes');
  modal({
    title: 'Conexões das IAs',
    wide: true,
    body: `<div id="con-corpo">${geminiCard(payload.gemini)}${ollamaCard(payload.ollama)}${subscriptionsCard(payload.assinaturas)}${apisCard(payload.apis ?? [])}</div>`,
    foot: '<button type="button" class="ghost" data-con="atualizar">Atualizar</button>',
    onOpen: (form) => {
      let timer = 0;
      const redraw = async () => {
        if (!form.isConnected) return clearInterval(timer);
        const d = await api('/conexoes');
        const bodyEl = $('#con-corpo', form);
        // guarda o que estava digitado (a tela é redesenhada a cada 1,5 s durante um download)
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
            if (!field.value.trim()) throw new Error('Cole a chave primeiro');
            const r = await api('/conexoes/gemini', { method: 'PUT', body: { chave: field.value.trim() } });
            field.value = '';
            toast(`Gemini conectado (${r.modelos} modelos)`);
          }
          if (action === 'gemini-remover' && confirm('Remover a chave do Gemini deste PC?')) await api('/conexoes/gemini', { method: 'DELETE' });
          if (action === 'ollama-baixar') {
            const modelId = (form.elements.namedItem('modelo') as HTMLInputElement).value.trim();
            if (!modelId) throw new Error('Diga qual modelo baixar');
            await api('/conexoes/ollama/baixar', { method: 'POST', body: { modelo: modelId } });
            track();
          }
          if (action === 'api-salvar') {
            const inputField = form.elements.namedItem(`chave-${prov}`) as HTMLInputElement;
            if (!inputField.value.trim()) throw new Error('Cole a chave primeiro');
            const r = await api(`/conexoes/api/${prov}`, { method: 'PUT', body: { chave: inputField.value.trim() } });
            inputField.value = '';
            toast(`Conectado (${r.modelos} modelos)`);
          }
          if (action === 'api-remover' && confirm('Remover essa chave deste PC?')) await api(`/conexoes/api/${prov}`, { method: 'DELETE' });
          if (action === 'login') openTerminal(prov);
          if (action === 'testar') await runTest(prov);
          await redraw();
        } catch (err) { toast(err.message, 'erro'); } finally { if (b.isConnected) b.disabled = false; }
      });
      if (payload.ollama.downloads.some((x) => !x.fim)) track();
    },
  });
}

async function runTest(prov: string) {
  const { options } = await api('/models');
  const spec = (options ?? []).find((o) => o.id.startsWith(`${prov}:`))?.id ?? `${prov}:`;
  const r = await api('/cerebro/testar', { method: 'POST', body: { spec } });
  if (r.ok === false) throw new Error(r.erro || 'Não respondeu');
  toast(`${prov}: respondeu, login ok`);
}

/** Janela com terminal de verdade rodando o login da assinatura. */
async function openTerminal(prov: string) {
  const box = document.createElement('div');
  box.className = 'term-janela';
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-label', 'Terminal de login');
  box.innerHTML = `<div class="term-topo"><b>Login · ${escape(prov)}</b><span class="sub" data-dica></span><button type="button" class="ghost" data-fechar aria-label="Fechar terminal">Fechar</button></div><div class="term-area"></div>`;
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
    const r = await api('/terminal', { method: 'POST', body: { provedor: prov, cols: term.cols, rows: term.rows } });
    id = r.id;
    $('[data-dica]', box).textContent = r.dica;
  } catch (err) { toast(err.message, 'erro'); return closeWindow(); }
  source = new EventSource(`/api/terminal/${id}/saida`);
  source.onmessage = (ev) => term.write(JSON.parse(ev.data));
  // junta as teclas por alguns ms para não mandar um POST por tecla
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
