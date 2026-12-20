// Assistente de primeiro uso: nome → conectar uma IA → modelo de equipe → primeira tarefa sugerida.
import { $, api, toast } from './util.ts';
import { modal } from './modal.ts';
import { escape } from '../scene/office.ts';

const TEMPLATES = [
  ['estudos', 'Estudos', 'Faculdade, idiomas, programação, notas e pesquisa.'],
  ['software', 'Time de software', 'Projetos, UX, QA, arquitetura, documentação e pesquisa.'],
  ['conteudo', 'Conteúdo', 'Projetos, documentação e pesquisa: para escrever, planejar e estudar temas.'],
  ['completa', 'Completa', 'Todos os departamentos de uma vez.'],
];

export function onboardingModal(settings, openConnections: () => void, onDone: () => void, startStep = 1) {
  const steps = 3;
  modal({
    title: 'Boas-vindas! Vamos montar sua empresa',
    wide: true,
    body: `
      <p class="sub" id="ob-step" aria-live="polite">Passo 1 de ${steps}</p>
      <section data-step="1">
        <label class="f" for="ob-company">Nome da empresa</label>
        <input id="ob-company" name="companyName" maxlength="40" required value="${escape(settings.companyName ?? '')}">
        <label class="f" for="ob-color">Cor da empresa (botões e destaques)</label>
        <input id="ob-color" type="color" name="companyColor" value="${escape(settings.companyColor || '#133531')}">
        <label class="f" for="ob-owner">Como os agentes devem te chamar?</label>
        <input id="ob-owner" name="ownerName" maxlength="40" value="${escape(settings.ownerName === 'Chefe' ? '' : settings.ownerName ?? '')}" placeholder="Seu nome">
      </section>
      <section data-step="2" hidden>
        <p>Os agentes precisam de uma IA para pensar. Sem pagar nada, você pode usar:</p>
        <ul><li><b>Gemini (Google)</b>: crie uma chave grátis e cole na tela de Conexões.</li>
        <li><b>Ollama</b>: IA que roda no seu PC, sem internet (precisa de um PC mais forte).</li>
        <li>Ou use uma assinatura que você já tem (Claude, Copilot).</li></ul>
        <button type="button" data-conn>Abrir Conexões</button>
        <p class="sub">Dá para fazer isso depois pelo menu Conexões.</p>
      </section>
      <section data-step="3" hidden>
        <fieldset class="ob-templates"><legend class="f">Que tipo de equipe você quer começar?</legend>
        ${TEMPLATES.map(([id, name, desc], i) => `<label class="ob-card"><input type="radio" name="template" value="${id}" ${i === 3 ? 'checked' : ''}>
          <b>${name}</b><span class="sub">${desc}</span></label>`).join('')}</fieldset>
        <p class="sub">Depois de concluir, experimente pedir uma primeira tarefa, por exemplo: <i>"Monte um plano de estudos para esta semana"</i>.</p>
      </section>`,
    foot: `<button type="button" class="ghost" data-skip>Pular</button><span style="flex:1"></span>
      <button type="button" data-back hidden>Voltar</button><button type="button" class="primary" data-next>Continuar</button>
      <button class="primary" data-finish hidden>Concluir</button>`,
    onSubmit: async (f) => {
      await api('/onboarding', { method: 'POST', body: Object.fromEntries(f) });
      toast('Empresa pronta! Clique em um funcionário para conversar ou crie uma tarefa.');
      onDone();
    },
    onOpen: (form, close) => {
      let step = startStep;
      const show = () => {
        form.querySelectorAll<HTMLElement>('[data-step]').forEach((s) => (s.hidden = Number(s.dataset.step) !== step));
        $('#ob-step', form).textContent = `Passo ${step} de ${steps}`;
        $('[data-back]', form).hidden = step === 1;
        $('[data-next]', form).hidden = step === steps;
        $('[data-finish]', form).hidden = step !== steps;
        $(`[data-step="${step}"] input, [data-step="${step}"] button`, form)?.focus();
      };
      form.addEventListener('click', async (e) => {
        const t = (e.target as HTMLElement).closest('button');
        if (!t) return;
        if (t.matches('[data-next]')) {
          if (step === 1 && !$('#ob-company', form).reportValidity()) return;
          step++; show();
        } else if (t.matches('[data-back]')) { step--; show(); }
        else if (t.matches('[data-conn]')) openConnections();
        else if (t.matches('[data-skip]')) {
          if (!confirm('Pular a configuração inicial? Você pode ajustar tudo depois nas configurações.')) return;
          try { await api('/onboarding', { method: 'POST', body: { skip: true } }); close(); onDone(); } catch (err) { toast(err.message, 'erro'); }
        }
      });
      show();
    },
  });
}
