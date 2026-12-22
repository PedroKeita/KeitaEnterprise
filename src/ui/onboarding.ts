// First-run wizard: name → connect an AI → team template → suggested first task.
import { $, api, toast } from './util.ts';
import { confirmDialog } from './confirm.ts';
import { modal } from './modal.ts';
import { escape } from '../scene/office.ts';

const TEMPLATES = [
  ['estudos', 'Studies', 'College, languages, programming, notes and research.'],
  ['software', 'Software team', 'Projects, UX, QA, architecture, documentation and research.'],
  ['conteudo', 'Content', 'Projects, documentation and research: for writing, planning and studying topics.'],
  ['completa', 'Complete', 'Every department at once.'],
];

export function onboardingModal(settings, openConnections: () => void, onDone: () => void, startStep = 1) {
  const steps = 3;
  modal({
    title: 'Welcome! Let\'s set up your company',
    wide: true,
    body: `
      <p class="sub" id="ob-step" aria-live="polite">Step 1 of ${steps}</p>
      <section data-step="1">
        <label class="f" for="ob-company">Company name</label>
        <input id="ob-company" name="companyName" maxlength="40" required value="${escape(settings.companyName ?? '')}">
        <label class="f" for="ob-color">Company color (buttons and highlights)</label>
        <input id="ob-color" type="color" name="companyColor" value="${escape(settings.companyColor || '#133531')}">
        <label class="f" for="ob-owner">What should the agents call you?</label>
        <input id="ob-owner" name="ownerName" maxlength="40" value="${escape(['Chefe', 'Boss'].includes(settings.ownerName) ? '' : settings.ownerName ?? '')}" placeholder="Your name">
      </section>
      <section data-step="2" hidden>
        <p>The agents need an AI to think. Without paying anything, you can use:</p>
        <ul><li><b>Gemini (Google)</b>: create a free key and paste it in the Connections screen.</li>
        <li><b>Ollama</b>: an AI that runs on your PC, offline (needs a stronger PC).</li>
        <li>Or use a subscription you already have (Claude, Copilot).</li></ul>
        <button type="button" data-conn>Open Connections</button>
        <p class="sub">You can do this later from the Connections menu.</p>
      </section>
      <section data-step="3" hidden>
        <fieldset class="ob-templates"><legend class="f">What kind of team do you want to start with?</legend>
        ${TEMPLATES.map(([id, name, desc], i) => `<label class="ob-card"><input type="radio" name="template" value="${id}" ${i === 3 ? 'checked' : ''}>
          <b>${name}</b><span class="sub">${desc}</span></label>`).join('')}</fieldset>
        <p class="sub">When you finish, try asking for a first task, for example: <i>"Make a study plan for this week"</i>.</p>
      </section>`,
    foot: `<button type="button" class="ghost" data-skip>Skip</button><span style="flex:1"></span>
      <button type="button" data-back hidden>Back</button><button type="button" class="primary" data-next>Continue</button>
      <button class="primary" data-finish hidden>Finish</button>`,
    onSubmit: async (f) => {
      await api('/onboarding', { method: 'POST', body: Object.fromEntries(f) });
      toast('Company ready! Click an employee to chat or create a task.');
      onDone();
    },
    onOpen: (form, close) => {
      let step = startStep;
      const show = () => {
        form.querySelectorAll<HTMLElement>('[data-step]').forEach((s) => (s.hidden = Number(s.dataset.step) !== step));
        $('#ob-step', form).textContent = `Step ${step} of ${steps}`;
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
          if (!(await confirmDialog({ title: 'Skip the setup?', text: 'You can set everything up later in Settings.', confirm: 'Skip setup', cancel: 'Keep setting up' }))) return;
          try { await api('/onboarding', { method: 'POST', body: { skip: true } }); close(); onDone(); } catch (err) { toast(err.message, 'erro'); }
        }
      });
      show();
    },
  });
}
