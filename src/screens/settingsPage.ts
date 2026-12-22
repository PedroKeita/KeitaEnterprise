// Settings (Figma W27, W27b): one page with sections; every change saves at once and shows "Saved" by the field.
import { api, toast, escape } from '../ui/util.ts';
import { ctx } from '../app/ctx.ts';
import { registerPage } from '../app/pages.ts';
import { go } from '../app/router.ts';
import { confirmDialog } from '../ui/confirm.ts';
import { ic } from '../ui/kit.ts';
import { savePrefs, FONT_SCALES } from '../ui/prefs.ts';
import { usePrefs } from '../app/scene.ts';
import { squareLogo } from './settings.ts';
import { modelSelect, loadModels } from '../app/data.ts';
import { copyDiagnostics } from './helpPage.ts';

const SECTIONS: [string, string][] = [['company', 'Company'], ['you', 'You'], ['files', 'Files'], ['accessibility', 'Accessibility'], ['safety', 'Safety'], ['about', 'About']];
const COLORS = ['#133531', '#0f5b4b', '#3f51c4', '#8a5a00', '#a3261e'];
let folder = { pasta: '', definida: false };
let version = '';
let pending = '';
/** Opens Settings at a section (Help: "Settings, Safety"). */
export function settingsAt(section: string) { pending = section; go('/settings'); }

const s = () => ctx.state.settings;
const toggle = (name: string, on: boolean, label: string, hint: string) => `<label class="toggle-row setting"><span class="cell-main"><b>${label}</b><span class="sub">${hint}</span></span><span class="switch"><input type="checkbox" data-set="${name}" ${on ? 'checked' : ''}><span></span></span></label>`;

function body() {
  const p = ctx.prefs;
  const logo = s().companyLogo;
  return `<nav class="settings-nav" aria-label="Sections"><h1 tabindex="-1">Settings</h1>${SECTIONS.map(([k, l]) => `<a href="#/settings#${k}" data-section="${k}">${l}</a>`).join('')}</nav>
  <div class="settings-body">
    <section id="set-company"><h2>Company</h2>
      <div class="settings-grid"><div>
        <label class="f">Company name<input data-set="companyName" maxlength="40" value="${escape(s().companyName ?? '')}"></label>
        <span class="f">Color</span><div class="swatches" role="radiogroup" aria-label="Company color">${COLORS.map((c) => `<label class="swatch" style="--c:${c}"><input type="radio" name="color" value="${c}" data-set="companyColor" ${(s().companyColor || COLORS[0]).toLowerCase() === c ? 'checked' : ''} aria-label="${c}"><span></span></label>`).join('')}<label class="swatch custom" title="Another color"><input type="color" data-set="companyColor" value="${escape(s().companyColor || COLORS[0])}" aria-label="Another color"></label></div>
        <label class="f">Default AI for "Automatic" employees${modelSelect(s().defaultModel ?? '').replace('<select name="model">', '<select data-set="defaultModel">')}</label>
      </div>
      <div class="logo-box"><span class="logo-big" aria-hidden="true">${logo ? `<img src="/api/logo?v=${logo}" alt="">` : escape((s().companyName || 'K')[0].toUpperCase())}</span>
        <div><b>Company logo</b><p class="sub">PNG, SVG, JPG or WebP. It is cropped to a square and shown at the top and in the tray.</p>
          <label class="btn">${logo ? 'Replace' : 'Choose a logo'}<input type="file" data-logo accept="image/png,image/svg+xml,image/jpeg,image/webp" hidden></label>
          ${logo ? '<button type="button" class="link-btn" data-logo-remove>Use the initial instead</button>' : ''}</div></div></div>
    </section>
    <section id="set-you"><h2>You</h2><div class="settings-grid two-wide">
      <label class="f">What agents call you<input data-set="ownerName" value="${escape(s().ownerName ?? '')}"></label>
      <label class="f">What agents should know about you<textarea data-set="context" rows="3">${escape(s().context ?? '')}</textarea></label></div></section>
    <section id="set-files"><h2>Files</h2>
      <label class="f">Folder for approved deliverables<span class="input-with-btn"><input data-set="destinoEntregas" value="${escape(s().destinoEntregas ?? '')}" placeholder="${escape(folder.pasta || 'Documents/Keita/Deliverables')}"></span></label>
      <p class="sub">Approved deliverables are saved here. Empty uses ${escape(folder.pasta || 'Documents/Keita/Deliverables')}.</p>
      <label class="f">Notes folder (your Obsidian vault, optional)<input data-set="obsidianVault" value="${escape(s().obsidianVault ?? '')}" placeholder="C:\\Users\\you\\Documents\\obsidian"></label>
      <p class="sub">If Obsidian is connected, notes can go to your vault too.</p></section>
    <section id="set-accessibility"><h2>Accessibility</h2><div class="settings-card">
      <div class="toggle-row setting"><span class="cell-main"><b>Text size</b><span class="sub">Applies to the whole app</span></span><span class="seg-tabs" role="radiogroup" aria-label="Text size">${FONT_SCALES.map((v, i) => `<label><input type="radio" name="fontScale" data-pref="fontScale" value="${v}" ${p.fontScale === v ? 'checked' : ''}><span>${['Default', 'Large', 'Larger'][i]}</span></label>`).join('')}</span></div>
      ${toggle('pref:reduceMotion', p.reduceMotion, 'Reduce motion', 'Agents and panels change without animation')}
      ${toggle('pref:lowPower', p.lowPower, 'Low-power mode', 'Simpler 3D for slower computers')}
      ${toggle('pref:contrast', p.contrast, 'High contrast', 'Stronger borders and text')}
      ${toggle('pref:singleKeys', p.singleKeys, 'Single-key shortcuts', 'N for new task, D for decisions, O for office')}</div></section>
    <section id="set-safety"><h2>Safety</h2><div class="settings-card">
      ${toggle('codeEditing', !!s().codeEditing, 'Let agents edit code', 'When on, each task works on its own branch. Nothing reaches your main branch until you approve.')}</div>
      ${s().codeEditing ? `<div class="settings-warn">${ic('shield')}<span>Agents can now change files in the allowed projects. Nothing reaches your main branch until you approve.</span><button type="button" class="btn" data-code-off>Turn off</button></div>` : ''}</section>
    <section id="set-about"><h2>About</h2><div class="settings-card"><div class="toggle-row setting"><span class="cell-main"><b>Keita ${escape(version)}</b><span class="sub">Updates download by themselves and ask before restarting.</span></span><button type="button" class="btn" data-diag>Copy diagnostics</button></div></div></section>
  </div>`;
}

const saved = (el: HTMLElement) => {
  const tag = document.createElement('span');
  tag.className = 'saved-tag';
  tag.textContent = 'Saved';
  (el.closest('label, .toggle-row, .swatches') ?? el).append(tag);
  setTimeout(() => tag.remove(), 1600);
};
async function save(field: string, value: unknown, el: HTMLElement) {
  try { await api('/settings', { method: 'PATCH', body: { [field]: value } }); saved(el); if (field === 'defaultModel') loadModels(); }
  catch (err) { toast(err.message, 'erro'); }
}

let wired: HTMLElement | null = null;
const timers = new Map<string, number>();
registerPage('settings', {
  async render(el) {
    el.innerHTML = body();
    try { [folder, { versao: version }] = await Promise.all([api('/entregas/pasta'), api('/versao')]); } catch { /* keep the defaults */ }
    if (el.dataset.page === 'settings') el.innerHTML = body();
    if (pending) el.querySelector(`#set-${pending}`)?.scrollIntoView({ block: 'start' });
    pending = '';
    if (wired === el) return;
    wired = el;
    const mine = () => el.dataset.page === 'settings';
    el.addEventListener('click', async (e) => {
      if (!mine()) return;
      const t = e.target as HTMLElement;
      const sec = t.closest<HTMLElement>('[data-section]')?.dataset.section;
      if (sec) { e.preventDefault(); el.querySelector(`#set-${sec}`)?.scrollIntoView({ behavior: ctx.prefs.reduceMotion ? 'auto' : 'smooth', block: 'start' }); return; }
      if (t.closest('[data-diag]')) return void copyDiagnostics();
      if (t.closest('[data-code-off]')) { await save('codeEditing', false, t); return; }
      if (t.closest('[data-logo-remove]')) { try { await api('/settings/logo', { method: 'DELETE' }); toast('Using the initial', 'ok'); } catch (err) { toast(err.message, 'erro'); } }
    });
    el.addEventListener('change', async (e) => {
      if (!mine()) return;
      const t = e.target as HTMLInputElement;
      if (t.matches('[data-logo]')) {
        const file = t.files?.[0];
        if (!file) return;
        try {
          const blob = await squareLogo(file);
          const r = await fetch('/api/settings/logo', { method: 'PUT', headers: { 'Content-Type': 'image/png', 'X-Keita': '1' }, body: blob });
          if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? 'Could not save the logo');
          toast('Logo saved', 'ok');
        } catch (err) { toast(err.message, 'erro'); }
        return;
      }
      if (t.dataset.pref || t.dataset.set?.startsWith('pref:')) {
        const key = t.dataset.pref ?? t.dataset.set!.slice(5);
        ctx.prefs = { ...ctx.prefs, [key]: key === 'fontScale' ? Number(t.value) : t.checked };
        savePrefs(ctx.prefs); usePrefs(); saved(t);
        return;
      }
      const field = t.dataset.set;
      if (!field) return;
      if (field === 'codeEditing') {
        if (t.checked && !(await confirmDialog({ title: 'Let agents edit code?', text: 'Agents of departments with "Write code" can create and change files in the allowed projects. Each task works on its own branch, and nothing reaches your main branch until you approve.', confirm: 'Turn on code editing', cancel: 'Keep it off' }))) { t.checked = false; return; }
        return save(field, t.checked, t);
      }
      if (t.type === 'checkbox') return save(field, t.checked, t);
      if (t.tagName === 'SELECT' || t.type === 'radio' || t.type === 'color') return save(field, t.value, t);
    });
    // text saves a moment after typing stops, and on leaving the field
    el.addEventListener('input', (e) => {
      const t = e.target as HTMLInputElement;
      if (!mine() || !t.dataset.set || !t.matches('input:not([type]), input[type=text], textarea')) return;
      clearTimeout(timers.get(t.dataset.set));
      timers.set(t.dataset.set, window.setTimeout(() => { timers.delete(t.dataset.set!); save(t.dataset.set!, t.value, t); }, 700));
    });
  },
  // what is typed stays: the page only redraws when nothing in it has the focus
  refresh(el) { if (!el.contains(document.activeElement)) el.innerHTML = body(); },
});

// the section being read is highlighted in the side list (W27)
function markSection() {
  const page = document.querySelector<HTMLElement>('#page')!;
  const links = [...page.querySelectorAll<HTMLElement>('.settings-nav [data-section]')];
  if (!links.length) return;
  const top = page.getBoundingClientRect().top + 80;
  const atEnd = page.scrollTop > 0 && page.scrollTop + page.clientHeight >= page.scrollHeight - 4;
  const passed = links.filter((a) => (page.querySelector(`#set-${a.dataset.section}`)?.getBoundingClientRect().top ?? Infinity) <= top);
  const current = atEnd ? links.at(-1) : passed.at(-1) ?? links[0];
  for (const a of links) if (a === current) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
}
document.querySelector('#page')!.addEventListener('scroll', markSection, { passive: true });
new MutationObserver(markSection).observe(document.querySelector('#page')!, { childList: true });
