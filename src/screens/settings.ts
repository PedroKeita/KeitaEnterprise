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

// First run: when Connections is opened mid-wizard, the wizard resumes at the next step once Connections closes.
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
    title: 'Help',
    body: `<p><b>${escape(ctx.state.settings.companyName || 'Keita Enterprise')}</b> · Keita Enterprise version <b>${escape(versao)}</b></p>
      <ul><li>Click an employee in 3D to chat with them.</li>
      <li><b>New task</b> sends work to the team; follow it on the board.</li>
      <li>In <b>Connections</b> you connect the AIs (free Gemini, Ollama or subscriptions).</li>
      <li><b>Settings</b> holds the name, accessibility and low-end PC mode.</li></ul>
      <p class="sub">Found a problem? Copy the diagnostics and send them with a description of what happened. They include the version, the AIs' state and the end of the log, <b>never</b> your keys.</p>`,
    foot: '<button type="button" data-atalhos>Keyboard shortcuts</button><button type="button" data-diag>Copy diagnostics</button><button class="primary">Close</button>',
    onOpen: (form) => { $('[data-atalhos]', form).addEventListener('click', () => setTimeout(shortcutsModal)); $('[data-diag]', form).addEventListener('click', async () => {
      try {
        const r = await fetch('/api/diagnostico', { headers: { 'X-Keita': '1' } });
        await navigator.clipboard.writeText(await r.text());
        toast('Diagnostics copied. Paste them into your help message.');
      } catch (err) { toast(`Could not copy: ${err.message}`, 'erro'); }
    }); },
  });
}

/** Crops the image to a centered square and turns it into a 256 px PNG (SVG included, so no script reaches the server). */
async function squareLogo(file: File): Promise<Blob> {
  if (file.size > 5 * 1024 * 1024) throw new Error('The image is larger than 5 MB');
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, fail) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => fail(new Error('Could not read this image')); i.src = url; });
    const w = img.naturalWidth || 256, h = img.naturalHeight || 256, side = Math.min(w, h);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    canvas.getContext('2d').drawImage(img, (w - side) / 2, (h - side) / 2, side, side, 0, 0, 256, 256);
    return await new Promise<Blob>((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error('Could not convert the image'))), 'image/png'));
  } finally { URL.revokeObjectURL(url); }
}

export function settingsModal() {
  let logoBlob: Blob | null = null;
  modal({
    title: 'Company settings',
    body: `
      <label class="f">Company name</label><input name="companyName" maxlength="40" value="${escape(ctx.state.settings.companyName ?? '')}">
      <label class="f">Company logo</label>
      <div class="logo-field">
        <span class="logo-preview" aria-hidden="true">${ctx.state.settings.companyLogo ? `<img src="/api/logo?v=${ctx.state.settings.companyLogo}" alt="">` : escape((ctx.state.settings.companyName || 'K')[0].toUpperCase())}</span>
        <div><input type="file" name="logoFile" accept="image/png,image/svg+xml,image/jpeg,image/webp" aria-label="Choose a logo image">
        <div class="sub">PNG, SVG, JPG or WebP. It is cropped to a square and shown at the top.</div>
        ${ctx.state.settings.companyLogo ? '<button type="button" data-logo="remove">Remove logo</button>' : ''}</div>
      </div>
      <label class="f">Company color</label><input type="color" name="companyColor" value="${escape(ctx.state.settings.companyColor || '#133531')}">
      <label class="f">What should the agents call you?</label><input name="ownerName" value="${escape(ctx.state.settings.ownerName)}">
      <label class="f">Context about you (every agent reads this)</label>
      <textarea name="context" style="min-height:120px">${escape(ctx.state.settings.context)}</textarea>
      <fieldset><legend class="f">Accessibility and performance (this computer only)</legend>${prefsFields(ctx.prefs)}</fieldset>
      <label class="check"><input type="checkbox" name="codeEditing" ${ctx.state.settings.codeEditing ? 'checked' : ''}> Allow agents to edit code</label>
      <p class="sub aviso">Warning: with this on, agents of departments with “Write code” can create and change files in the allowed project folders. Each change becomes a commit and can be undone, but review what they do.</p>
      <label class="f">Notes folder (optional: your Obsidian vault)</label><input name="obsidianVault" value="${escape(ctx.state.settings.obsidianVault)}" placeholder="C:\\Users\\you\\Documents\\obsidian"><div class="sub">Empty: notes go to the app's own notes folder. With a vault, agents write in “Escritório IA”.</div>
      <label class="f">Copy approved deliverables to (optional)</label><input name="destinoEntregas" value="${escape(ctx.state.settings.destinoEntregas ?? '')}" placeholder="C:\\Users\\you\\Documents\\Keita deliverables"><div class="sub">When you approve, the files also go to this folder (one subfolder per department). They always stay in Deliverables too.</div>
      <label class="f">Default brain for employees set to "Automatic"</label>
      ${modelSelect(ctx.state.settings.defaultModel ?? '').replace('name="model"', 'name="defaultModel"')}
      <label class="f">Departments</label>
      ${ctx.state.departments.map((d) => `<div class="deptrow"><span class="sw" style="background:${d.color}"></span><b>${escape(d.name)}</b>
        <span class="sub">${ctx.state.rooms.filter((r) => r.departmentId === d.id).length} rooms · ${ctx.state.agents.filter((a) => a.departmentId === d.id).length} staff</span>
        <button type="button" data-dep="${d.id}">Edit</button></div>`).join('')}
      <p class="sub">Local AI (Ollama): ${ctx.models.providers.ollama.online ? 'on' : 'off'} · Gemini: ${ctx.models.providers.gemini.configured ? 'configured' : 'no key (GEMINI_API_KEY in .env)'} · Claude Pro: ${ctx.models.providers.claude?.available ? 'installed' : 'not connected (see Connections)'} · Copilot: ${ctx.models.providers.copilot?.available ? 'installed' : 'not installed'} · Gemini (agy): ${ctx.models.providers.agy?.available ? 'installed' : 'not installed'}</p>`,
    foot: '<button class="primary">Save</button>',
    onSubmit: async (f) => {
      ctx.prefs = prefsFromForm(f, ctx.prefs);
      savePrefs(ctx.prefs);
      usePrefs();
      if (logoBlob) {
        const r = await fetch('/api/settings/logo', { method: 'PUT', headers: { 'Content-Type': 'image/png', 'X-Keita': '1' }, body: logoBlob });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Could not save the logo');
      }
      const { fontScale, contrast, reduceMotion, lowPower, logoFile, ...rest } = Object.fromEntries(f);
      await api('/settings', { method: 'PATCH', body: { ...rest, codeEditing: f.get('codeEditing') === 'on' } });
      await loadModels();
    },
    onOpen: (form) => {
      form.addEventListener('click', async (e) => {
        const d = (e.target as any).closest('[data-dep]')?.dataset.dep;
        if (d) deptModal(dept(d));
        if ((e.target as HTMLElement).closest('[data-logo="remove"]')) {
          await api('/settings/logo', { method: 'DELETE' });
          logoBlob = null;
          form.querySelector('.logo-preview').textContent = (ctx.state.settings.companyName || 'K')[0].toUpperCase();
          (e.target as HTMLElement).remove();
        }
      });
      form.querySelector<HTMLInputElement>('[name="logoFile"]').addEventListener('change', async (e) => {
        const file = (e.target as HTMLInputElement).files?.[0];
        if (!file) return;
        try {
          logoBlob = await squareLogo(file);
          form.querySelector('.logo-preview').innerHTML = `<img src="${URL.createObjectURL(logoBlob)}" alt="">`;
        } catch (err) { logoBlob = null; toast(err.message, 'erro'); }
      });
    },
  });
}
