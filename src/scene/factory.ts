// Cria a cena de cada modo. Por enquanto só existe o 3D; o Painel e o 2D entram aqui.
import { Office } from './office.ts';
import type { SceneMode, SceneView } from '../app/views.ts';

export function createScene(_mode: SceneMode, container: HTMLElement): SceneView {
  return new Office(container);
}
