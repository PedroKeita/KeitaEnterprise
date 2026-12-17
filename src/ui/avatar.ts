// Editor do seu personagem no 2D: nome, pele, cabelo e roupa, com prévia animada girando nas 4 direções.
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
    title: 'Meu personagem',
    wide: true,
    body: `<div class="avatar-grid">
      <canvas class="avatar-prev" width="32" height="32" role="img" aria-label="Prévia do seu personagem"></canvas>
      <div>
        <label class="f" for="av-name">Nome que aparece em cima dele</label>
        <input id="av-name" name="name" maxlength="24" value="${escape(a.name)}" placeholder="Você">
        ${swatches('skin', 'Pele', SKINS, a.skin)}
        <label class="f" for="av-hair">Cabelo</label>
        <select id="av-hair" name="hair">${HAIR_STYLES.map((h) => `<option value="${h}" ${h === a.hair ? 'selected' : ''}>${HAIR_LABEL[h]}</option>`).join('')}</select>
        ${swatches('hairColor', 'Cor do cabelo', HAIR_COLORS, a.hairColor)}
        <label class="f" for="av-shirt">Camisa</label> <input id="av-shirt" type="color" name="shirt" value="${a.shirt}">
        <label class="f" for="av-pants">Calça</label> <input id="av-pants" type="color" name="pants" value="${a.pants}">
      </div></div>
      <p class="sub">No 2D, use <b>Jogar</b> na barra de baixo para andar com ele (WASD ou setas). O tamanho 16×16 ou 32×32 fica em Configurações.</p>`,
    foot: '<button type="button" data-close-av>Cancelar</button><button class="primary">Salvar</button>',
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
