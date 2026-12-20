import { $, api, toast, escape } from '../ui/util.ts';
import { modal } from '../ui/modal.ts';
import { connectionsModal } from '../ui/connections.ts';
import { onboardingModal } from '../ui/onboarding.ts';
import { savePrefs, prefsFields, prefsFromForm } from '../ui/prefs.ts';
import { ctx, dept } from '../app/ctx.ts';
import { usePrefs } from '../app/scene.ts';
import { loadModels, modelSelect } from '../app/data.ts';
import { render } from '../app/render.ts';
import { deptModal } from './team.ts';
import { shortcutsModal } from '../app/keys.ts';

// Primeiro uso: ao abrir Conexões no meio do assistente, ele volta no passo seguinte quando Conexões fecha.
export function startOnboarding(step = 1) {
  onboardingModal(ctx.state.settings, () => {
    connectionsModal().catch((e) => toast(e.message, 'erro'));
    const root = $('#modal-root');
    const obs = new MutationObserver(() => {
      if (root.innerHTML || ctx.state.settings.onboarded) return;
      obs.disconnect();
      startOnboarding(3);
    });
    setTimeout(() => obs.observe(root, { childList: true }), 0);
  }, () => api('/state').then((s) => { ctx.state = s; render(); }), step);
}

export async function helpModal() {
  const { versao } = await api('/versao');
  modal({
    title: 'Ajuda',
    body: `<p><b>${escape(ctx.state.settings.companyName || 'Keita Enterprise')}</b> · Keita Enterprise versão <b>${escape(versao)}</b></p>
      <ul><li>Clique em um funcionário no 3D para conversar com ele.</li>
      <li><b>Nova tarefa</b> manda trabalho para a equipe; acompanhe no quadro.</li>
      <li>Em <b>Conexões</b> você liga as IAs (Gemini grátis, Ollama ou assinaturas).</li>
      <li>Em <b>Configurações</b> ficam o nome, a acessibilidade e o modo PC fraco.</li></ul>
      <p class="sub">Encontrou um problema? Copie o diagnóstico e mande junto com a descrição do que aconteceu. Ele leva a versão, o estado das IAs e o fim do log, <b>nunca</b> as suas chaves.</p>`,
    foot: '<button type="button" data-atalhos>Atalhos do teclado</button><button type="button" data-diag>Copiar diagnóstico</button><button class="primary">Fechar</button>',
    onOpen: (form) => { $('[data-atalhos]', form).addEventListener('click', () => setTimeout(shortcutsModal)); $('[data-diag]', form).addEventListener('click', async () => {
      try {
        const r = await fetch('/api/diagnostico', { headers: { 'X-Keita': '1' } });
        await navigator.clipboard.writeText(await r.text());
        toast('Diagnóstico copiado. Cole na sua mensagem de ajuda.');
      } catch (err) { toast(`Não consegui copiar: ${err.message}`, 'erro'); }
    }); },
  });
}

export function settingsModal() {
  modal({
    title: 'Configurações da empresa',
    body: `
      <label class="f">Nome da empresa</label><input name="companyName" maxlength="40" value="${escape(ctx.state.settings.companyName ?? '')}">
      <label class="f">Cor da empresa</label><input type="color" name="companyColor" value="${escape(ctx.state.settings.companyColor || '#133531')}">
      <label class="f">Como os agentes devem te chamar?</label><input name="ownerName" value="${escape(ctx.state.settings.ownerName)}">
      <label class="f">Contexto sobre você (todos os agentes leem isso)</label>
      <textarea name="context" style="min-height:120px">${escape(ctx.state.settings.context)}</textarea>
      <fieldset><legend class="f">Acessibilidade e desempenho (só neste computador)</legend>${prefsFields(ctx.prefs)}</fieldset>
      <label class="check"><input type="checkbox" name="codeEditing" ${ctx.state.settings.codeEditing ? 'checked' : ''}> Permitir que agentes editem código</label>
      <p class="sub aviso">Atenção: com isso ligado, agentes de Projetos e Arquitetura podem criar e alterar arquivos nas pastas de projeto liberadas. Cada mudança vira um commit e dá para desfazer, mas revise o que eles fizerem.</p>
      <label class="f">Cofre do Obsidian (pasta)</label><input name="obsidianVault" value="${escape(ctx.state.settings.obsidianVault)}" placeholder="C:\\Users\\voce\\Documents\\obsidian">
      <label class="f">Cérebro padrão dos funcionários em "Automático"</label>
      ${modelSelect(ctx.state.settings.defaultModel ?? '').replace('name="model"', 'name="defaultModel"')}
      <label class="f">Departamentos</label>
      ${ctx.state.departments.map((d) => `<div class="deptrow"><span class="sw" style="background:${d.color}"></span><b>${escape(d.name)}</b>
        <span class="sub">${ctx.state.rooms.filter((r) => r.departmentId === d.id).length} salas · ${ctx.state.agents.filter((a) => a.departmentId === d.id).length} func.</span>
        <button type="button" data-dep="${d.id}">Editar</button></div>`).join('')}
      <p class="sub">IA local (Ollama): ${ctx.models.providers.ollama.online ? 'ligada' : 'desligada'} · Gemini: ${ctx.models.providers.gemini.configured ? 'configurado' : 'sem chave (GEMINI_API_KEY no .env)'} · Claude Pro: ${ctx.models.providers.claude?.available ? 'instalado' : 'não conectado (veja Conexões)'} · Copilot: ${ctx.models.providers.copilot?.available ? 'instalado' : 'não instalado'} · Gemini (agy): ${ctx.models.providers.agy?.available ? 'instalado' : 'não instalado'}</p>`,
    foot: '<button class="primary">Salvar</button>',
    onSubmit: async (f) => {
      ctx.prefs = prefsFromForm(f, ctx.prefs);
      savePrefs(ctx.prefs);
      usePrefs();
      const { fontScale, contrast, reduceMotion, lowPower, ...rest } = Object.fromEntries(f);
      await api('/settings', { method: 'PATCH', body: { ...rest, codeEditing: f.get('codeEditing') === 'on' } });
      await loadModels();
    },
    onOpen: (form) => form.addEventListener('click', (e) => {
      const d = (e.target as any).closest('[data-dep]')?.dataset.dep;
      if (d) deptModal(dept(d));
    }),
  });
}
