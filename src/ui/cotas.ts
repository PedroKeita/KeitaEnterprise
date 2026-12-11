// Tela de Cotas: barra de uso de cada IA e orçamentos.
import { $, api, toast } from './util.ts';
import { modal } from './modal.ts';
import { escape } from '../office.ts';

// ---------- cotas: barra de uso de cada IA ----------
$('#mode-badge').style.cursor = 'pointer';
$('#mode-badge').addEventListener('click', () => cotasModal());
export async function cotasModal() {
  const quando = (t) => {
    const m = Math.max(0, Math.round((t - Date.now()) / 60000));
    return m >= 1440 ? `${Math.floor(m / 1440)}d ${Math.round((m % 1440) / 60)}h` : m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}min` : `${m} min`;
  };
  const cor = (p) => (p >= 90 ? '#ef4444' : p >= 70 ? '#f59e0b' : '#22c55e');
  const icone = { claude: '🟠', copilot: '🐙', agy: '✨' };
  const desenhar = (dados) => dados.cotas.map((c) => `<div class="cota">
      <div class="cota-head"><b>${icone[c.id] ?? ''} ${escape(c.nome)}</b> <span class="chip">${c.estado === 'ok' ? '🟢 conectado' : c.estado === 'sem_cota' ? '🟡 sem cota' : '⚫ desligado'}</span></div>
      ${c.janelas.map((j) => `<div class="cota-linha">
        <div class="cota-rot"><span>${escape(j.nome)}</span><span>${j.pct == null ? '—' : `${j.pct}%`}</span></div>
        <div class="cota-barra"><div style="width:${j.pct ?? 0}%;background:${cor(j.pct ?? 0)}"></div></div>
        <div class="sub">${escape(j.fonte)} · ${j.pedidos} pedido(s)${j.tokens ? ` · ${j.tokens.toLocaleString('pt-BR')} tokens` : ''}${j.volta ? ` · volta em ${quando(j.volta)}` : ''}</div>
        ${j.acabaEm ? `<div class="sub" style="color:#b45309"><b>No ritmo atual, acaba em ${quando(j.acabaEm)}</b> (antes de renovar)</div>` : ''}
        ${j.fonte.startsWith('informado') ? '' : `<label class="sub">Orçamento (pedidos por ${escape(j.nome.toLowerCase())}): <input type="number" min="1" name="orc:${c.id}:${j.tipo}" value="${j.limite ?? ''}" placeholder="ex.: 200" style="width:90px"></label>`}
      </div>`).join('')}
    </div>`).join('');
  const dados = await api('/cotas');
  modal({
    title: '📊 Cotas das IAs',
    wide: true,
    body: `<div class="sub" style="margin-bottom:8px">O Claude informa a porcentagem real (janela de 5 horas e semanal) quando responde. Copilot e Antigravity não informam: a barra usa os pedidos que o app fez contra um orçamento que você define. Quando um provedor avisa que a cota acabou, a barra fica cheia até a hora de volta.</div>
      <div class="cotas">${desenhar(dados)}</div>`,
    foot: '<button type="submit" value="salvar" class="primary">Salvar orçamentos</button>',
    onOpen: (form) => {
      const timer = setInterval(async () => {
        if (!document.body.contains(form)) return clearInterval(timer);
        if (form.contains(document.activeElement) && (document.activeElement as HTMLElement).tagName === 'INPUT') return; // não atrapalha quem está digitando
        try { $('.cotas', form).innerHTML = desenhar(await api('/cotas')); } catch { /* tenta de novo */ }
      }, 15000);
    },
    onSubmit: async (f) => {
      const o = {};
      for (const [k, v] of f) if (k.startsWith('orc:') && v) o[k.slice(4)] = Number(v);
      await api('/cotas/orcamentos', { method: 'PUT', body: o });
      toast('Orçamentos salvos');
    },
  });
}
