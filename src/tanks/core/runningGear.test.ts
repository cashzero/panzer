import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { bindWheels, createRunningGear, prepareTrack } from './runningGear';
import type { TankModelSpec, TankTrackProps } from './types';

const tanks = new URL('../', import.meta.url);
function model(id: string): TankModelSpec {
  return JSON.parse(readFileSync(new URL(id + '/model.json', tanks), 'utf8'));
}

test('each model has matching loops, ground contact and wheel mounts on both sides', () => {
  for (const dir of readdirSync(tanks, { withFileTypes: true })) {
    if (!dir.isDirectory() || dir.name === 'core') continue;
    const { tracksLeft, tracksRight } = model(dir.name).slots;
    const left = prepareTrack(tracksLeft)!;
    const right = prepareTrack(tracksRight)!;
    assert.ok(left && right, dir.name);
    assert.ok(Math.abs(left.centerX + right.centerX) < 1e-5);
    assert.equal(left.count, right.count);
    assert.ok(left.count > 60 && left.count < 110);
    assert.equal(left.path.length, right.path.length);
    assert.ok(left.footprint.halfContact > 1.25);
    assert.equal(left.axles.length, right.axles.length);
    assert.ok(left.axles.length >= 7);
    assert.ok([...left.boneIndex.keys()].every(id => !/arm|spring|mount|housing/.test(id)));
    assert.ok([...left.boneIndex.keys()].some(id => id.includes('idler')));
    const { path } = left;
    const sample = (distance: number) => path.sample(distance, new THREE.Vector2());
    assert.ok(sample(-0.1).distanceTo(sample(path.length - 0.1)) < 1e-8);
    // In (Z,Y) a shoe on the ground travels the opposite way to the vehicle.
    let checked = false;
    for (let d = 0; d < path.length; d += 0.1) {
      const p = sample(d);
      if (Math.abs(p.x) > 0.5 || p.y > 0.04) continue;
      assert.ok(sample(d + 0.05).x < p.x - 0.049, dir.name);
      checked = true;
    }
    assert.ok(checked, dir.name);
  }
});

test('shoes and wheels share one distance and catch up on returning to the near detail level', () => {
  const layout = prepareTrack(model('sherman').slots.tracksLeft)!;
  const near = new THREE.Group();
  const props: TankTrackProps = {
    travelRef: { current: null }, isLeft: true, destroyed: false, destroyedColor: '#222',
    trackMat: new THREE.MeshStandardMaterial(),
  };
  const gear = createRunningGear(near, { layout, props });
  const move = props.travelRef!.current!;
  const shoes = near.getObjectByName('track-shoes') as THREE.InstancedMesh;
  assert.equal(shoes.count, 84);
  const start = new THREE.Matrix4();
  const current = new THREE.Matrix4();
  shoes.getMatrixAt(0, start);
  const arc = layout.axles[0].radius * Math.PI / 2;
  move(arc);
  assert.ok(Math.abs(gear.skeleton.bones[1].rotation.x - Math.PI / 2) < 1e-7);
  shoes.getMatrixAt(0, current);
  assert.ok(!start.equals(current));
  near.visible = false;
  move(-arc);
  assert.ok(gear.skeleton.bones[1].rotation.x > 0);
  near.visible = true;
  move(-arc);
  assert.ok(gear.skeleton.bones[1].rotation.x < 0);
  move(layout.path.length);
  shoes.getMatrixAt(0, current);
  current.elements.forEach((v, i) => assert.ok(Math.abs(v - start.elements[i]) < 1e-6));
  const geometry = new THREE.BoxGeometry();
  geometry.computeBoundingSphere();
  const mesh = bindWheels(geometry, [{ geometry, matrix: new THREE.Matrix4(), bone: 1 }], props.trackMat, gear.skeleton);
  assert.equal(mesh.geometry.attributes.skinIndex.getX(0), 1);
  assert.equal(mesh.geometry.attributes.skinWeight.getX(0), 1);
  gear.dispose();
  assert.equal(props.travelRef!.current, null);
  geometry.dispose();
  props.trackMat.dispose();
});
