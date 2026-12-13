import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import {BREATH_SCALE, crewGeometry, NECK_HEIGHT, type CrewPose} from '../core/crewGeometry';
import type {HelperNode, TankModelSpec, TankSpec} from '../core/types';

const model: TankModelSpec = JSON.parse(readFileSync(new URL('./model.json', import.meta.url), 'utf8'));
const spec: TankSpec = JSON.parse(readFileSync(new URL('./tank.json', import.meta.url), 'utf8'));
const crew = model.slots.turret.filter((node): node is HelperNode =>
  node.type === 'helper' && node.helper === 'detail.crew_member');

test('M10 uses three distinct animated poses with shared, coloured meshes', () => {
  assert.deepEqual(crew.map(n => n.params.pose).sort(), ['leaning', 'seated', 'standing']);
  assert.equal(new Set(crew.map(n => n.params.phase)).size, 3);
  for (const member of crew) {
    const pose = member.params.pose as CrewPose;
    const figure = crewGeometry(pose);
    assert.equal(crewGeometry(pose), figure);
    for (const piece of Object.values(figure)) {
      assert.equal(piece.attributes.color.count, piece.attributes.position.count);
      assert.ok(piece.boundingSphere && piece.boundingSphere.radius > 0 && piece.boundingSphere.radius < 1);
    }
  }
});

test('M10 helmets and upper bodies stay below the turret rim through the full animation', () => {
  const shell = model.slots.turret.find(n => n.id === 'm10-open-turret-shell');
  assert.ok(shell?.type === 'polyhedron');
  const rim = Math.max(...shell.vertices.map(v => v[1]));
  // Rotating the head or leaning the body preserves the distance to each
  // pivot. Bound all orientations using the most distant vertex at full inhale.
  function reach(geometry: THREE.BufferGeometry) {
    const points = geometry.getAttribute('position');
    const v = new THREE.Vector3();
    let radius = 0;
    for (let i = 0; i < points.count; i++) radius = Math.max(radius, v.fromBufferAttribute(points, i).length());
    return radius;
  }
  for (const member of crew) {
    assert.ok(member.position);
    const {head, jacket} = crewGeometry(member.params.pose as CrewPose);
    const height = Math.max(NECK_HEIGHT + reach(head), reach(jacket)) * (1 + BREATH_SCALE);
    const top = member.position[1] + height * (member.scale?.[1] ?? 1);
    assert.ok(top < rim - 0.05, `${member.id} top ${top} must clear the rim at ${rim}`);
  }
});

test('M10 crew hips sit on the cushions and standing boots reach the recessed floor', () => {
  for (const side of ['left', 'right']) {
    const person = crew.find(n => n.id === 'crew-' + side);
    const seat = model.slots.turret.find(n => n.id === side + '-crew-seat');
    assert.ok(person?.position && seat?.type === 'group' && seat.rotation);
    const pad = seat.children.find(n => n.id.endsWith('-cushion'));
    assert.ok(pad?.type === 'cylinder' && pad.position);
    const center = new THREE.Vector3(...pad.position).applyEuler(new THREE.Euler(...seat.rotation));
    const [x, y, z] = person.position;
    assert.ok(Math.hypot(x - center.x, z - center.z) < pad.radiusTop);
    assert.ok(Math.abs(y - center.y - pad.height / 2 - 0.1) < 0.01);
  }
  const standing = crew.find(n => n.params.pose === 'standing');
  const well = model.slots.hull.find(n => n.id === 'crew-well');
  assert.ok(standing?.position && well?.type === 'group' && well.position);
  const floor = well.children.find(n => n.id === 'floor-inset');
  assert.ok(floor?.type === 'cylinder' && floor.position);
  const sole = spec.mounts.turretOffset[1] + standing.position[1] + crewGeometry('standing').legs.boundingBox!.min.y;
  assert.ok(Math.abs(sole - (well.position[1] + floor.position[1] + floor.height / 2)) < 0.015);
});
