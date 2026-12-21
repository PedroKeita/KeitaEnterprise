// Editor for your 2D character: name, skin, hair and clothes, with an animated preview turning in 4 directions.
import { modal } from './modal.ts';
import { escape } from './util.ts';
import { cleanAvatar, type Avatar, type Prefs } from './prefs.ts';
import { buildSheet, sheetRow, SKINS, HAIR_COLORS, HAIR_STYLES, HAIR_LABEL } from '../pixel/sprites.ts';
import type { Dir } from '../pixel/walkers.ts';

const swatches = (name: string, label: string, colors: string[], current: string) => `
  <fieldset class="swatches"><legend class="f">${label}</legend>
    ${colors.map((c, i) => `<label><input type="radio" name="${name}" value="${c}" ${c.toLowerCase() === current.toLowerCase() ? 'checked' : ''} aria-label="${label} ${i + 1}"><span style="background:${c}"></span></label>`).join('')}
  </fieldset>`;

export function avatarModal(prefs: Prefs, onSave: (a: Avatar) => void) {
  const a = prefs.avatar;
  let timer = 0;
  modal({
    title: 'My character',
    wide: true,
    body: `<div class="avatar-grid">
      <canvas class="avatar-prev" width="32" height="32" role="img" aria-label="Preview of your character"></canvas>
      <div>
        <label class="f" for="av-name">Name shown above it</label>
        <input id="av-name" name="name" maxlength="24" value="${escape(a.name)}" placeholder="You">
        ${swatches('skin', 'Skin', SKINS, a.skin)}
        <label class="f" for="av-hair">Hair</label>
        <select id="av-hair" name="hair">${HAIR_STYLES.map((h) => `<option value="${h}" ${h === a.hair ? 'selected' : ''}>${HAIR_LABEL[h]}</option>`).join('')}</select>
        ${swatches('hairColor', 'Hair color', HAIR_COLORS, a.hairColor)}
        <label class="f" for="av-shirt">Shirt</label> <input id="av-shirt" type="color" name="shirt" value="${a.shirt}">
        <label class="f" for="av-pants">Pants</label> <input id="av-pants" type="color" name="pants" value="${a.pants}">
      </div></div>
      <p class="sub">In 2D, use <b>Play</b> on the bottom bar to walk around with it (WASD or arrows). The 16×16 or 32×32 size is in Settings.</p>`,
    foot: '<button type="button" data-close-av>Cancel</button><button class="primary">Save</button>',
    onOpen: (form, close) => {
      const cv = form.querySelector<HTMLCanvasElement>('.avatar-prev');
      const g = cv.getContext('2d');
      const read = () => cleanAvatar(Object.fromEntries(new FormData(form)));
      const dirs: Dir[] = ['down', 'right', 'up', 'left'];
      let tick = 0, sheet = buildSheet(read(), 32);
      form.addEventListener('input', () => { sheet = buildSheet(read(), 32); });
      const draw = () => {
        if (!cv.isConnected) return clearInterval(timer);
        const dir = dirs[Math.floor(tick / 8) % 4], frame = [1, 0, 2, 0][tick % 4];
        g.imageSmoothingEnabled = false;
        g.clearRect(0, 0, 32, 32);
        g.drawImage(sheet, frame * 32, sheetRow(dir) * 32, 32, 32, 0, 0, 32, 32);
        tick++;
      };
      draw();
      timer = window.setInterval(draw, 180);
      form.querySelector('[data-close-av]').addEventListener('click', close);
    },
    onSubmit: (f) => { clearInterval(timer); onSave(cleanAvatar(Object.fromEntries(f))); },
  });
}
