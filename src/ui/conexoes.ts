// Tela Conexões: chave do Gemini, Ollama local e login das assinaturas num terminal embutido.
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { $, api, toast } from './util.ts';
import { modal } from './modal.ts';
import { escape } from '../office.ts';

const estado = (ok: boolean, sim: string, nao: string) => `<span class="estado-con ${ok ? 'ok' : 'off'}"><span class="bolinha"></span>${ok ? sim : nao}</span>`;

function cartaoGemini(g) {
  return `<section class="con" aria-labelledby="con-gemini">
    <div class="con-head"><h3 id="con-gemini">Gemini (API)</h3>${estado(g.configurada, `conectado · ${escape(g.mascara)}`, 'sem chave')}</div>
    <p class="sub">Cole a chave do Google AI Studio. Ela é testada antes de salvar, fica só no arquivo .env deste PC e nunca volta inteira para a tela.</p>
    <div class="con-linha">
      <input type="password" name="chave" autocomplete="off" placeholder="${g.configurada ? 'Trocar a chave…' : 'Cole a chave aqui'}" aria-label="Chave do Gemini">
      <button type="button" data-con="gemini-salvar">Testar e salvar</button>
      ${g.configurada ? '<button type="button" class="ghost" data-con="gemini-remover">Remover</button>' : ''}
    </div>
  </section>`;
}

function cartaoApis(lista) {
  return `<section class="con" aria-labelledby="con-apis">
    <div class="con-head"><h3 id="con-apis">Outras IAs</h3></div>
    <p class="sub">Use a sua própria chave de cada serviço. Ela é testada antes de salvar e fica só neste PC.</p>
    ${lista.map((a) => `<div class="con-api">
      <div class="con-linha"><b>${escape(a.nome)}</b>${estado(a.online, a.local ? `rodando · ${a.modelos} modelo(s)` : `conectado · ${escape(a.mascara)} · ${a.modelos} modelo(s)`, a.local ? 'não encontrado' : a.configurada ? 'chave com problema' : 'sem chave')}</div>
      ${a.erro && a.configurada ? `<div class="sub" style="color:#b91c1c">${escape(a.erro)}</div>` : ''}
      ${a.local
        ? `<p class="sub">Abra o ${escape(a.nome.split(' (')[0])}, carregue um modelo e ligue o servidor local. Baixe em <b>${escape(a.site)}</b>.</p>`
        : `<div class="con-linha"><input type="password" name="chave-${a.id}" autocomplete="off" placeholder="${a.configurada ? 'Trocar a chave…' : `Chave (pegue em ${escape(a.site)})`}" aria-label="Chave de ${escape(a.nome)}">
           <button type="button" data-con="api-salvar" data-prov="${a.id}">Testar e salvar</button>
           ${a.configurada ? `<button type="button" class="ghost" data-con="api-remover" data-prov="${a.id}">Remover</button>` : ''}</div>`}
    </div>`).join('')}
  </section>`;
}

function cartaoOllama(o) {
  const baixando = o.downloads.filter((d) => !d.fim || d.erro);
  return `<section class="con" aria-labelledby="con-ollama">
    <div class="con-head"><h3 id="con-ollama">Ollama (local, grátis)</h3>${estado(o.online, `rodando · ${o.modelos.length} modelo(s)`, 'não encontrado')}</div>
    ${o.online
      ? `<p class="sub">${o.modelos.length ? o.modelos.map((m) => `<span class="chip">${escape(m.id)}</span>`).join(' ') : 'Nenhum modelo baixado ainda.'}</p>
         <div class="con-linha"><input name="modelo" placeholder="ex.: qwen3:8b" aria-label="Modelo para baixar"><button type="button" data-con="ollama-baixar">Baixar modelo</button></div>
         ${baixando.map((d) => `<div class="sub">${escape(d.modelo)}: ${d.erro ? `<b style="color:#b91c1c">erro: ${escape(d.erro)}</b>` : `${escape(d.status)} · ${d.pct}%`}<div class="cota-barra"><div style="width:${d.pct}%;background:var(--accent)"></div></div></div>`).join('')}`
      : `<p class="sub">Instale em <b>ollama.com</b>, abra o Ollama e clique em Atualizar. O app procura em ${escape(o.url)}.</p>`}
  </section>`;
}

function cartaoAssinaturas(lista) {
  return `<section class="con" aria-labelledby="con-ass">
    <div class="con-head"><h3 id="con-ass">Assinaturas</h3></div>
    <p class="sub">O login é feito pelo próprio programa de cada assinatura, num terminal aqui dentro. Nenhuma chave é usada.</p>
    ${lista.map((a) => `<div class="con-linha con-ass">
      <b>${escape(a.nome)}</b>${estado(a.disponivel, `instalado${a.versao ? ` · ${escape(a.versao)}` : ''}`, 'não detectado')}
      <span class="espaco"></span>
      <button type="button" data-con="login" data-prov="${a.id}">Fazer login</button>
      ${a.id === 'claude' ? '' : `<button type="button" class="ghost" data-con="testar" data-prov="${a.id}">Testar</button>`}
    </div>`).join('')}
  </section>`;
}

export async function conexoesModal() {
  const dados = await api('/conexoes');
  modal({
    title: 'Conexões das IAs',
    wide: true,
    body: `<div id="con-corpo">${cartaoGemini(dados.gemini)}${cartaoOllama(dados.ollama)}${cartaoAssinaturas(dados.assinaturas)}${cartaoApis(dados.apis ?? [])}</div>`,
    foot: '<button type="button" class="ghost" data-con="atualizar">Atualizar</button>',
    onOpen: (form) => {
      let timer = 0;
      const redesenhar = async () => {
        if (!form.isConnected) return clearInterval(timer);
        const d = await api('/conexoes');
        const corpo = $('#con-corpo', form);
        // guarda o que estava digitado (a tela é redesenhada a cada 1,5 s durante um download)
        const digitado = [...corpo.querySelectorAll('input[name]')].map((i: HTMLInputElement) => [i.name, i.value]).filter(([, v]) => v);
        corpo.innerHTML = cartaoGemini(d.gemini) + cartaoOllama(d.ollama) + cartaoAssinaturas(d.assinaturas) + cartaoApis(d.apis ?? []);
        for (const [k, v] of digitado) { const el = form.elements.namedItem(k) as HTMLInputElement | null; if (el) el.value = v; }
        if (!d.ollama.downloads.some((x) => !x.fim)) { clearInterval(timer); timer = 0; }
      };
      const acompanhar = () => { if (!timer) timer = window.setInterval(redesenhar, 1500); };
      form.addEventListener('click', async (e) => {
        const b = (e.target as HTMLElement).closest('[data-con]') as HTMLButtonElement | null;
        if (!b) return;
        const acao = b.dataset.con, prov = b.dataset.prov;
        b.disabled = true;
        try {
          if (acao === 'gemini-salvar') {
            const campo = form.elements.namedItem('chave') as HTMLInputElement;
            if (!campo.value.trim()) throw new Error('Cole a chave primeiro');
            const r = await api('/conexoes/gemini', { method: 'PUT', body: { chave: campo.value.trim() } });
            campo.value = '';
            toast(`Gemini conectado (${r.modelos} modelos)`);
          }
          if (acao === 'gemini-remover' && confirm('Remover a chave do Gemini deste PC?')) await api('/conexoes/gemini', { method: 'DELETE' });
          if (acao === 'ollama-baixar') {
            const modelo = (form.elements.namedItem('modelo') as HTMLInputElement).value.trim();
            if (!modelo) throw new Error('Diga qual modelo baixar');
            await api('/conexoes/ollama/baixar', { method: 'POST', body: { modelo } });
            acompanhar();
          }
          if (acao === 'api-salvar') {
            const campo = form.elements.namedItem(`chave-${prov}`) as HTMLInputElement;
            if (!campo.value.trim()) throw new Error('Cole a chave primeiro');
            const r = await api(`/conexoes/api/${prov}`, { method: 'PUT', body: { chave: campo.value.trim() } });
            campo.value = '';
            toast(`Conectado (${r.modelos} modelos)`);
          }
          if (acao === 'api-remover' && confirm('Remover essa chave deste PC?')) await api(`/conexoes/api/${prov}`, { method: 'DELETE' });
          if (acao === 'login') abrirTerminal(prov);
          if (acao === 'testar') await testar(prov);
          await redesenhar();
        } catch (err) { toast(err.message, 'erro'); } finally { if (b.isConnected) b.disabled = false; }
      });
      if (dados.ollama.downloads.some((x) => !x.fim)) acompanhar();
    },
  });
}

async function testar(prov: string) {
  const { options } = await api('/models');
  const spec = (options ?? []).find((o) => o.id.startsWith(`${prov}:`))?.id ?? `${prov}:`;
  const r = await api('/cerebro/testar', { method: 'POST', body: { spec } });
  if (r.ok === false) throw new Error(r.erro || 'Não respondeu');
  toast(`${prov}: respondeu, login ok`);
}

/** Janela com terminal de verdade rodando o login da assinatura. */
async function abrirTerminal(prov: string) {
  const caixa = document.createElement('div');
  caixa.className = 'term-janela';
  caixa.setAttribute('role', 'dialog');
  caixa.setAttribute('aria-label', 'Terminal de login');
  caixa.innerHTML = `<div class="term-topo"><b>Login · ${escape(prov)}</b><span class="sub" data-dica></span><button type="button" class="ghost" data-fechar aria-label="Fechar terminal">Fechar</button></div><div class="term-area"></div>`;
  document.body.append(caixa);
  const term = new Terminal({ fontSize: 13, cursorBlink: true, convertEol: false, theme: { background: '#0f172a' } });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open($('.term-area', caixa));
  fit.fit();
  let id = '', fonte: EventSource | null = null;
  const fechar = () => {
    fonte?.close();
    if (id) api(`/terminal/${id}`, { method: 'DELETE' }).catch(() => {});
    term.dispose(); caixa.remove(); removeEventListener('resize', ajustar);
  };
  const ajustar = () => { fit.fit(); if (id) api(`/terminal/${id}/tamanho`, { method: 'POST', body: { cols: term.cols, rows: term.rows } }).catch(() => {}); };
  $('[data-fechar]', caixa).addEventListener('click', fechar);
  addEventListener('resize', ajustar);
  try {
    const r = await api('/terminal', { method: 'POST', body: { provedor: prov, cols: term.cols, rows: term.rows } });
    id = r.id;
    $('[data-dica]', caixa).textContent = r.dica;
  } catch (err) { toast(err.message, 'erro'); return fechar(); }
  fonte = new EventSource(`/api/terminal/${id}/saida`);
  fonte.onmessage = (ev) => term.write(JSON.parse(ev.data));
  // junta as teclas por alguns ms para não mandar um POST por tecla
  let fila = '', agendado = 0;
  term.onData((d) => {
    fila += d;
    if (agendado) return;
    agendado = window.setTimeout(() => {
      const dados = fila; fila = ''; agendado = 0;
      api(`/terminal/${id}/entrada`, { method: 'POST', body: { dados } }).catch((e) => toast(e.message, 'erro'));
    }, 15);
  });
  term.focus();
}
