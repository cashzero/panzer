import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Ray, Vector3 } from 'three';
import { testProjectileAgainstTank } from '../../armorModel';
import type { TankData } from '../../store';
import { validateTankDraft } from '../../tank-editor/validation';
import { prepareTrack } from '../core/runningGear';
import type { TankModelSpec, TankSpec, Vec3 } from '../core/types';

const spec: TankSpec = JSON.parse(readFileSync(new URL('./tank.json', import.meta.url), 'utf8'));
const model: TankModelSpec = JSON.parse(readFileSync(new URL('./model.json', import.meta.url), 'utf8'));
const { turretOffset, gunPivotOffset, muzzleDistance, broadPhaseRadius } = spec.mounts;
const { plates } = spec.armorModel;

function intersect(origin: Vec3, direction: Vec3, turretRotation = 0) {
  const ray = new Ray(new Vector3(...origin), new Vector3(...direction));
  const pose = { position: new Vector3(), rotation: 0, turretRotation, gunElevation: 0 } as TankData;
  return testProjectileAgainstTank(ray, 20, pose, { plates, broadPhaseRadius }, turretOffset, gunPivotOffset);
}

function hit(origin: Vec3, direction: Vec3, turretRotation = 0) {
  const result = intersect(origin, direction, turretRotation);
  assert.ok(result, `No collision from ${origin}`);
  return result;
}

test('KV-1 loads in the editor and its muzzle matches the rendered model', () => {
  assert.deepEqual(validateTankDraft(spec, model, 'kv1'), []);
  assert.equal(new Set(plates.map(p => p.name)).size, plates.length);
  const muzzle = model.slots.gun.find(n => n.id === 'muzzle');
  assert.ok(muzzle?.type === 'cylinder' && muzzle.position);
  assert.ok(Math.abs(muzzle.position[2] + muzzle.height / 2 - muzzleDistance) < 1e-6);
});

test('both KV-1 tracks have six animated road wheels and separate collision zones', () => {
  for (const side of ['left', 'right'] as const) {
    const nodes = side === 'left' ? model.slots.tracksLeft : model.slots.tracksRight;
    const track = prepareTrack(nodes)!;
    assert.equal(track.axles.filter(a => a.y - a.radius < 0.1).length, 6);
    assert.equal(track.count, 88);
    assert.ok(track.guideX !== undefined && Math.abs(track.guideX) < 1e-6);
    assert.ok(Math.abs(track.footprint.gauge - spec.mobility.trackWidth) < 1e-6);
    const sign = Math.sign(track.centerX);
    assert.equal(hit([sign * 8, 0.5, 0], [-sign, 0, 0]).plateInfo.isTrack, side);
    for (const z of [-3.1, 3.1]) {
      assert.equal(hit([sign * 8, 0.7, z], [-sign, 0, 0]).plateInfo.isTrack, side);
      assert.equal(intersect([sign * 8, 0.2, z], [-sign, 0, 0]), null);
    }
    assert.equal(hit([sign * 8, 1.4, 0], [-sign, 0, 0]).plateInfo.zone, 'hull');
  }
});

test('the turret tail projects over the deck and the gap below it stays open', () => {
  const shell = model.slots.turret.find(n => n.id === 'welded-turret');
  assert.ok(shell?.type === 'polyhedron');
  const rear = Math.min(...shell.vertices.map(v => v[2]));
  const ledge = Math.min(...shell.vertices.filter(v => v[2] === rear).map(v => v[1]));
  const z = turretOffset[2] + rear + 0.28;
  const y = turretOffset[1] + ledge;
  assert.equal(intersect([8, y - 0.07, z], [-1, 0, 0]), null);
  assert.equal(hit([8, y + 0.09, z], [-1, 0, 0]).plateInfo.zone, 'turret');
  const underside = hit([0, y - 0.07, z], [0, 1, 0]);
  assert.ok(Math.abs(underside.worldPoint.y - y) < 0.005);
});

test('collision surfaces follow the stepped hull and rotating turret', () => {
  const hull = model.slots.hull.find(n => n.id === 'stepped-hull');
  assert.ok(hull?.type === 'extrude');
  const outline = hull.shape.outline;
  for (let i = 1; i < outline.length; i++) {
    const [u, y] = outline[i - 1], [v, h] = outline[i];
    const point = new Vector3(0, (y + h) / 2, -(u + v) / 2);
    const normal = new Vector3(0, v - u, h - y).normalize();
    const result = hit(point.clone().addScaledVector(normal, 0.3).toArray(), normal.negate().toArray());
    assert.equal(result.plateInfo.zone, 'hull');
    assert.ok(result.worldPoint.distanceTo(point) < 0.005, result.plateInfo.name);
  }
  const y = turretOffset[1] + gunPivotOffset[1];
  const front = hit([0, y, 8], [0, 0, -1]);
  const turned = hit([8, y, turretOffset[2]], [-1, 0, 0], Math.PI / 2);
  assert.equal(front.plateInfo.zone, 'gun');
  assert.equal(turned.plateInfo.name, front.plateInfo.name);
  assert.ok(Math.abs(front.worldPoint.z - turretOffset[2] - turned.worldPoint.x) < 0.001);
  assert.equal(hit([0, y, 8], [0, 0, -1], Math.PI / 2).plateInfo.zone, 'turret');
});
