import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mesclarEstaticos } from './office.ts';

const caixa = (mat: THREE.Material, x: number) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  m.position.x = x;
  return m;
};
const malhas = (o: THREE.Object3D) => { let n = 0; o.traverse((x: any) => { if (x.isMesh) n++; }); return n; };

test('junta caixas do mesmo material dentro de cada grupo', () => {
  const mundo = new THREE.Group();
  const sala = new THREE.Group();
  const branco = new THREE.MeshBasicMaterial(), azul = new THREE.MeshBasicMaterial();
  sala.add(caixa(branco, 0), caixa(branco, 2), caixa(branco, 4), caixa(azul, 6));
  mundo.add(sala);
  const removidas = mesclarEstaticos(mundo);
  assert.equal(removidas, 2);
  assert.equal(malhas(sala), 2); // uma malha branca unida + a azul
});

test('mantém a posição das peças ao juntar', () => {
  const mundo = new THREE.Group();
  const sala = new THREE.Group();
  sala.position.set(10, 0, 0);
  const mat = new THREE.MeshBasicMaterial();
  sala.add(caixa(mat, 0), caixa(mat, 5));
  mundo.add(sala);
  mesclarEstaticos(mundo);
  const unida = sala.children.find((c: any) => c.isMesh) as THREE.Mesh;
  unida.geometry.computeBoundingBox();
  assert.equal(unida.geometry.boundingBox.min.x, -0.5);
  assert.equal(unida.geometry.boundingBox.max.x, 5.5);
});

test('não mistura grupos diferentes nem mexe em luminária pendente', () => {
  const mundo = new THREE.Group();
  const a = new THREE.Group(), b = new THREE.Group(), pendente = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  a.add(caixa(mat, 0));
  b.add(caixa(mat, 0));
  pendente.userData.pendant = true;
  pendente.add(caixa(mat, 0), caixa(mat, 1));
  b.add(pendente);
  mundo.add(a, b);
  assert.equal(mesclarEstaticos(mundo), 0);
  assert.equal(malhas(pendente), 2);
});
