import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sampleRecoil, shotKick } from './recoil';

test('hull lean follows the turret and reverses across the hull', () => {
  const front = sampleRecoil(65, 0, 1);
  const back = sampleRecoil(65, Math.PI, 1);
  const left = sampleRecoil(65, -Math.PI / 2, 1);
  const right = sampleRecoil(65, Math.PI / 2, 1);
  assert.ok(front.pitch < 0 && front.roll === 0);
  assert.equal(back.pitch, -front.pitch);
  assert.ok(Math.abs(right.pitch) < 1e-10 && right.roll > 0);
  assert.equal(left.roll, -right.roll);
  assert.ok(front.heave < 0);
});

test('barrel returns smoothly and the smaller suspension rebound settles even after a skipped frame', () => {
  const rest = { pitch: 0, roll: 0, heave: 0, barrel: 0 };
  const pose = (ms: number) => sampleRecoil(ms, 0, 1);
  assert.deepEqual(pose(0), rest);
  assert.deepEqual(sampleRecoil(65, 0, 0), rest);
  assert.ok(pose(65).barrel < pose(30).barrel && pose(65).barrel < pose(120).barrel);
  assert.ok(pose(240).pitch > 0 && pose(240).pitch < -pose(65).pitch * 0.25);
  assert.equal(Math.abs(pose(460).barrel), 0);
  assert.deepEqual(pose(600), rest);
  assert.deepEqual(pose(2500), rest);
});

test('view kick is bounded, returns through centre and ends before the hull settles', () => {
  assert.equal(shotKick(0, 1), 0);
  assert.ok(shotKick(33, 1) > 0 && shotKick(115, 1) < 0);
  for (let ms = 0; ms < 280; ms++) assert.ok(Math.abs(shotKick(ms, 1)) < 0.01);
  assert.equal(shotKick(280, 1), 0);
});
