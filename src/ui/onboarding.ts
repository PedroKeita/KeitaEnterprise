// First-run wizard: name → connect an AI → team template → suggested first task.
import { $, api, toast } from './util.ts';
import { confirmDialog } from './confirm.ts';
import { brandSvg } from './brands.ts';
import { escape } from '../scene/office.ts';

const TEMPLATES = [
  ['estudos', 'Studies', 'College, languages, programming, notes and research.'],
  ['software', 'Software team', 'Projects, UX, QA, architecture, documentation and research.'],
  ['conteudo', 'Content', 'Projects, documentation and research: for writing, planning and studying topics.'],
  ['completa', 'Complete', 'Every department at once.'],
];

const COLORS = ['#133531', '#0f5b4b', '#3f51c4', '#8a5a00', '#a3261e', '#3d5a35'];
const STEPS = ['Your company', 'Connect an AI', 'Team template'];

/** First run (Figma W07a, W07, W08): a full screen with three steps; then the office opens with the first-task tour
 *  (W09). `connectAi` opens Connect an AI over this step; `onDone` runs when the office is built or setup skipped. */
export function onboardingModal(settings, connectAi: (id: string) => void, onDone: () => void, startStep = 1) {
  const root = document.createElement('div');
  root.id = 'setup';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', 'First run');
  document.body.append(root);
  let step = startStep;
  let logo: Blob | null = null;
  const data = { companyName: settings.companyName ?? '', ownerName: ['Chefe', 'Boss'].includes(settings.ownerName) ? '' : settings.ownerName ?? '', companyColor: settings.companyColor || COLORS[0], template: 'completa' };
  let ais: any = null;
  const finish = () => { root.remove(); onDone(); };

  const stepCompany = () => `<h1 tabindex="-1">Name your company</h1><p class="sub">This is how your agents will introduce themselves. You can change everything later in Settings.</p>
    <div class="setup-grid"><div class="setup-fields">
      <label class="f">Company name<input name="companyName" maxlength="40" required value="${escape(data.companyName)}"></label>
      <label class="f">What should agents call you?<input name="ownerName" maxlength="40" value="${escape(data.ownerName)}" placeholder="Your name"></label><p class="sub">Shown in greetings and messages.</p>
      <span class="f">Company color</span><div class="swatches">${COLORS.map((c) => `<label class="swatch" style="--c:${c}"><input type="radio" name="companyColor" value="${c}" ${data.companyColor === c ? 'checked' : ''} aria-label="${c}"><span></span></label>`).join('')}</div>
    </div><div><div class="logo-box"><span class="logo-big" data-logo-preview>${logo ? `<img src="${URL.createObjectURL(logo)}" alt="">` : escape((data.companyName || 'K')[0].toUpperCase())}</span>
      <div><b>Company logo</b><p class="sub">PNG, SVG, JPG or WebP. It is cropped to a square.</p>
      <label class="btn">${logo ? 'Replace' : 'Choose a logo'}<input type="file" data-logo accept="image/png,image/svg+xml,image/jpeg,image/webp" hidden></label>
      ${logo ? '<button type="button" class="link-btn" data-no-logo>Use the initial instead</button>' : ''}</div></div>
      <p class="sub">Optional. Without a logo, Keita uses the first letter in your company color.</p></div></div>`;

  const stepAi = () => {
    const gem = ais?.gemini?.configurada, oll = ais?.ollama?.online;
    const subOk = (ais?.assinaturas ?? []).some((x) => x.disponivel) || (ais?.apis ?? []).some((x) => !x.local && x.configurada);
    const card = (id, icon, name, text, on, rec = false) => `<div class="setup-ai${rec ? ' rec' : ''}"><span class="setup-ai-ic">${icon}</span><span class="cell-main"><b>${name}${rec ? ' <span class="tag-recommended">Recommended</span>' : ''}</b><span class="sub">${text}</span></span>
      <button type="button" class="btn${rec && !on ? ' primary' : ''}" data-ai="${id}" ${on ? 'disabled' : ''}>${on ? 'Connected' : 'Connect'}</button></div>`;
    return `<h1 tabindex="-1">Give your agents an AI</h1><p class="sub">Without an AI, the team only simulates work. You can switch providers later in AIs.</p>
      ${oll ? card('ollama', brandSvg('ollama', 26) ?? '▭', 'Local AI with Ollama', 'Found on this computer: offline and at no cost.', true) : ''}
      ${card('gemini', brandSvg('gemini', 26) ?? '✱', 'Gemini', 'Free with your Google account. A good place to start.', gem, true)}
      ${oll ? '' : card('ollama', brandSvg('ollama', 26) ?? '▭', 'Local AI with Ollama', 'Runs on this computer, offline and at no cost. It can be slower.', false)}
      ${card('openai', brandSvg('claude', 26) ?? '&lt;/&gt;', 'Claude or ChatGPT', 'Use an API key or your subscription. Subscription sign-in opens a terminal here in the app.', subOk)}
      <details class="setup-more"><summary>More options <span class="sub">LM Studio, Copilot, OpenAI, OpenRouter, Groq and more APIs</span></summary><button type="button" class="btn" data-ai="openrouter">Choose another AI</button></details>
      ${gem || oll || subOk ? '' : '<p class="setup-note">If you skip this step, the office opens in simulation. No task will actually run.</p>'}`;
  };

  const stepTemplate = () => `<h1 tabindex="-1">Pick a team template</h1><p class="sub">The departments and people your company starts with. You can hire and change everything later.</p>
    <div class="ob-templates">${TEMPLATES.map(([id, name, desc]) => `<label class="ob-card"><input type="radio" name="template" value="${id}" ${data.template === id ? 'checked' : ''}><b>${name}</b><span class="sub">${desc}</span></label>`).join('')}</div>`;

  const draw = () => {
    const ready = ais && ((ais.gemini?.configurada) || ais.ollama?.online || (ais.assinaturas ?? []).some((x) => x.disponivel));
    root.innerHTML = `<header class="setup-top"><span class="setup-brand"><span class="logo">K</span> Keita</span>
        <ol class="setup-steps">${STEPS.map((l, i) => `<li class="${i + 1 <= step ? 'on' : ''}">${i + 1}. ${l}</li>`).join('')}</ol><span class="sub text-mono">Step ${step} of 3</span></header>
      <form class="setup-body">${step === 1 ? stepCompany() : step === 2 ? stepAi() : stepTemplate()}
        <div class="setup-foot">${step > 1 ? '<button type="button" class="btn" data-back>Back</button>' : '<button type="button" class="link-btn" data-skip>Skip setup</button>'}
          <span style="flex:1"></span>${step === 2 ? `<button type="button" class="btn${ready ? ' primary' : ''}" data-next>${ready ? 'Continue' : 'Skip for now'}</button>` : step === 3 ? '<button type="submit" class="btn primary">Build my office</button>' : '<button type="button" class="btn primary" data-next>Continue</button>'}</div></form>`;
    (root.querySelector('h1') as HTMLElement)?.focus();
  };
  const loadAis = async () => { try { ais = await api('/conexoes'); } catch { ais = null; } if (step === 2) draw(); };
  const keep = () => {
    const f = root.querySelector('form') as HTMLFormElement | null;
    if (!f) return;
    for (const [k, v] of new FormData(f)) if (k in data && typeof v === 'string') data[k] = v;
  };

  root.addEventListener('click', async (e) => {
    const t = e.target as HTMLElement;
    if (t.closest('[data-next]')) {
      keep();
      if (step === 1 && !(root.querySelector('[name=companyName]') as HTMLInputElement).reportValidity()) return;
      step++; draw(); if (step === 2) loadAis();
      return;
    }
    if (t.closest('[data-back]')) { keep(); step--; draw(); if (step === 2) loadAis(); return; }
    if (t.closest('[data-no-logo]')) { logo = null; keep(); draw(); return; }
    const ai = t.closest<HTMLElement>('[data-ai]')?.dataset.ai;
    if (ai === 'ollama') { await loadAis(); if (!ais?.ollama?.online) toast('Ollama was not found on this computer. Install it from ollama.com, open it and try again.', 'erro'); return; }
    if (ai) { connectAi(ai); const watch = setInterval(() => { if (!document.querySelector('#modal-root .modal') && !document.querySelector('.term-janela')) { clearInterval(watch); loadAis(); } }, 800); return; }
    if (t.closest('[data-skip]')) {
      if (!(await confirmDialog({ title: 'Skip the setup?', text: 'You can set everything up later in Settings.', confirm: 'Skip setup', cancel: 'Keep setting up' }))) return;
      try { await api('/onboarding', { method: 'POST', body: { skip: true } }); finish(); } catch (err) { toast(err.message, 'erro'); }
    }
  });
  root.addEventListener('change', async (e) => {
    const t = e.target as HTMLInputElement;
    if (!t.matches('[data-logo]') || !t.files?.[0]) return;
    try { const { squareLogo } = await import('../screens/settings.ts'); logo = await squareLogo(t.files[0]); keep(); draw(); } catch (err) { toast(err.message, 'erro'); }
  });
  root.addEventListener('submit', async (e) => {
    e.preventDefault();
    keep();
    try {
      await api('/onboarding', { method: 'POST', body: data });
      if (logo) await fetch('/api/settings/logo', { method: 'PUT', headers: { 'Content-Type': 'image/png', 'X-Keita': '1' }, body: logo }).catch(() => {});
      toast('Your office is ready.', 'ok');
      finish();
    } catch (err) { toast(err.message, 'erro'); }
  });
  draw();
  if (step === 2) loadAis();
}
