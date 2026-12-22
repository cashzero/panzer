import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import * as THREE from 'three';
import { bakeWheels, bindWheels, createRunningGear, prepareTrack } from './runningGear';
import { shoeColors, trackAppearance } from './trackFinish';
import { mergeStaticEntries } from '../../rendering/staticMerge';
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

test('track colours survive batching and follow moving links on both sides', () => {
  const nations = new Set<string>();
  for (const dir of readdirSync(tanks, { withFileTypes: true })) {
    if (!dir.isDirectory() || dir.name === 'core') continue;
    const id = dir.name;
    const { nationality } = JSON.parse(readFileSync(new URL(id + '/tank.json', tanks), 'utf8')).meta;
    const tracks = trackAppearance(nationality);
    const finish = tracks.trackFinish;
    if (!finish) continue;
    nations.add(nationality);
    assert.equal('#' + tracks.trackMat.color.getHexString(), finish.steel);
    const {tracksLeft, tracksRight} = model(id).slots;
    for (const nodes of [tracksLeft, tracksRight]) {
      const batch = nodes.find(node => node.id.endsWith('-track-shoes'));
      assert.ok(batch?.type === 'polyhedron' && !batch.smoothShading, id);
      const colors = shoeColors(batch, finish);
      assert.equal(colors.count, batch.faces.length * 3);
      assert.ok(new Set(colors.array).size > 12, 'Wear and dust vary across the links');
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(batch.faces.flatMap(face => face.flatMap(i => batch.vertices[i])), 3));
      geometry.setAttribute('color', colors);
      const merged = mergeStaticEntries([{geometry, matrix: new THREE.Matrix4(), vertexColors: true}], true)!;
      assert.deepEqual(merged.attributes.color.array, colors.array);
      merged.dispose();
      geometry.dispose();

      const group = new THREE.Group();
      const gear = createRunningGear(group, {
        layout: prepareTrack(nodes)!,
        props: {...tracks, isLeft: nodes === tracksLeft, destroyed: false, destroyedColor: '#555'},
      });
      const shoes = group.getObjectByName('track-shoes') as THREE.InstancedMesh;
      const attr = shoes.geometry.getAttribute('color');
      const palette = new Set(Array.from({length: attr.count}, (_, i) => new THREE.Color().fromBufferAttribute(attr, i).getHexString()));
      assert.ok(palette.has(finish.wear.slice(1)) && palette.has(finish.dust.slice(1)), id);
      gear.dispose();
    }
    tracks.trackMat.dispose();
  }
  assert.deepEqual([...nations].sort(), ['Germany', 'USA']);
});

test('batched shoes follow the corner order, role and winding the track finish relies on', () => {
  for (const dir of readdirSync(tanks, { withFileTypes: true })) {
    if (!dir.isDirectory() || dir.name === 'core') continue;
    const { tracksLeft, tracksRight } = model(dir.name).slots;
    for (const nodes of [tracksLeft, tracksRight]) {
      const batch = nodes.find(node => node.id.endsWith('-track-shoes'));
      assert.ok(batch?.type === 'polyhedron' && !batch.smoothShading, dir.name);
      assert.equal(batch.materialRole, 'track', dir.name);
      const corners = batch.vertices.map(v => new THREE.Vector3(...v));
      const volumes = new Array(corners.length / 8).fill(0);
      for (const face of batch.faces) {
        const solid = Math.floor(face[0] / 8);
        assert.ok(face.every(i => Math.floor(i / 8) === solid), dir.name);
        const [a, b, c] = face.map(i => corners[i].clone().sub(corners[solid * 8]));
        volumes[solid] += a.dot(b.cross(c));
      }
      assert.ok(volumes.every(v => v > 0), dir.name + ' faces must point outward');
      const ground = Math.min(...corners.map(v => v.y));
      let checked = 0;
      for (let i = 0; i < corners.length; i += 8) {
        const mean = (axis: 'y' | 'z', picks: number[]) => picks.reduce((sum, k) => sum + corners[i + k][axis], 0) / 4;
        // Only the level ground run has a fixed up direction.
        if (Math.abs(corners[i].z) > 1 || mean('y', [0, 1, 4, 5]) > ground + 0.05) continue;
        assert.ok(mean('y', [0, 1, 4, 5]) < mean('y', [2, 3, 6, 7]), dir.name + ' road corners');
        assert.ok(Math.abs(mean('z', [1, 2, 5, 6]) - mean('z', [0, 3, 4, 7])) > 0.02, dir.name + ' worn edge');
        checked++;
      }
      assert.ok(checked > 8, dir.name);
    }
  }
});

test('nations without a finish and damaged tracks retain their assigned colours', () => {
  for (const [nation, damage] of [['Soviet Union'], ['USA', '#5a1a1a'], ['Germany', '#5a1a1a'], ['Germany', '#2a2622']]) {
    const tracks = trackAppearance(nation, '#24251f', damage);
    assert.equal(tracks.trackFinish, undefined);
    assert.equal('#' + tracks.trackMat.color.getHexString(), damage ?? '#24251f');
    tracks.trackMat.dispose();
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
  bakeWheels(geometry, [{ geometry, matrix: new THREE.Matrix4(), bone: 1 }], layout.axles);
  const mesh = bindWheels(geometry, props.trackMat, gear.skeleton);
  assert.equal(mesh.geometry.attributes.skinIndex.getX(0), 1);
  assert.equal(mesh.geometry.attributes.skinWeight.getX(0), 1);
  gear.dispose();
  assert.equal(props.travelRef!.current, null);
  geometry.dispose();
  props.trackMat.dispose();
});
