import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { mergeStatics } from '../../../src/scene/office.ts';

const box = (mat: THREE.Material, x: number) => {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
  m.position.x = x;
  return m;
};
const meshList = (o: THREE.Object3D) => { let n = 0; o.traverse((x: any) => { if (x.isMesh) n++; }); return n; };

test('merges boxes of the same material inside each group', () => {
  const worldGroup = new THREE.Group();
  const roomObj = new THREE.Group();
  const white = new THREE.MeshBasicMaterial(), blue = new THREE.MeshBasicMaterial();
  roomObj.add(box(white, 0), box(white, 2), box(white, 4), box(blue, 6));
  worldGroup.add(roomObj);
  const removed = mergeStatics(worldGroup);
  assert.equal(removed, 2);
  assert.equal(meshList(roomObj), 2); // one merged white mesh + the blue one
});

test('keeps the pieces in place when merging', () => {
  const worldRoot = new THREE.Group();
  const roomEntry = new THREE.Group();
  roomEntry.position.set(10, 0, 0);
  const mat = new THREE.MeshBasicMaterial();
  roomEntry.add(box(mat, 0), box(mat, 5));
  worldRoot.add(roomEntry);
  mergeStatics(worldRoot);
  const merged = roomEntry.children.find((c: any) => c.isMesh) as THREE.Mesh;
  merged.geometry.computeBoundingBox();
  assert.equal(merged.geometry.boundingBox.min.x, -0.5);
  assert.equal(merged.geometry.boundingBox.max.x, 5.5);
});

test('does not mix different groups or touch pendant lamps', () => {
  const worldRoot = new THREE.Group();
  const a = new THREE.Group(), b = new THREE.Group(), pending = new THREE.Group();
  const mat = new THREE.MeshBasicMaterial();
  a.add(box(mat, 0));
  b.add(box(mat, 0));
  pending.userData.pendant = true;
  pending.add(box(mat, 0), box(mat, 1));
  b.add(pending);
  worldRoot.add(a, b);
  assert.equal(mergeStatics(worldRoot), 0);
  assert.equal(meshList(pending), 2);
});
