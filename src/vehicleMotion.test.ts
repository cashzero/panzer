import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advanceRide, advanceSpeed, type Ride } from './vehicleMotion';

const flat = { adjustedY: 0, pitch: 0, roll: 0 };
const initial = {
  position: { x: 0, z: 0 }, rotation: 0, speed: 0,
  trackDestroyed: { left: false, right: false },
};

test('drive takes up load gradually, eases near top speed and passes through neutral', () => {
  const drive = (v: number, target = 10) => advanceSpeed(v, target, 10, 4, 9, 0.05);
  assert.ok(drive(0) > 0 && drive(0) < drive(3) - 3);
  assert.ok(drive(9) - 9 < drive(3) - 3);
  assert.equal(drive(9.99), 10);
  assert.equal(drive(0.1, -2), 0);
  assert.ok(drive(0, -2) < 0);
  assert.equal(drive(-0.1, 0), 0);
});

test('track travel measures signed motion, ignores lateral pushes and stops on a broken side', () => {
  const step = (x: number, z: number, yaw = 0) => advanceRide(initial, flat, { x, z }, yaw, 0, 30, 2.4, 0.05);
  assert.equal(step(0.1, 0).leftTravel, 0);
  assert.equal(step(0, -0.1).rightTravel, -0.1);
  assert.equal(step(0, 50).leftTravel, 0);
  const pivot = step(0, 0, 0.02);
  assert.ok(Math.abs(pivot.leftTravel - 0.024) < 1e-9);
  assert.equal(pivot.rightTravel, -pivot.leftTravel);
  const damaged = advanceRide({ ...initial, ride: pivot, trackDestroyed: { left: true, right: false } },
    flat, { x: 0, z: 0.1 }, 0, 2, 30, 2.4, 0.05);
  assert.equal(damaged.leftTravel, pivot.leftTravel);
  assert.equal(damaged.leftSpeed, 0);
  assert.equal(damaged.rightSpeed, 2);
});

function run(fps: number, weight = 30) {
  const tank = { ...initial, ride: undefined as Ride | undefined };
  const frames: Ride[] = [];
  const dt = 1 / fps;
  for (let i = 1; i <= 4 * fps; i++) {
    const speed = Math.max(0, Math.min(4 * i * dt, 6, 12 * (2 - i * dt)));
    const position = { x: 0, z: tank.position.z + speed * dt };
    tank.ride = advanceRide(tank, flat, position, 0, speed, weight, 2.4, dt);
    frames.push(tank.ride);
    tank.position = position;
    tank.speed = speed;
  }
  return (seconds: number) => frames[Math.round(seconds * fps) - 1];
}

test('acceleration lifts the nose, braking compresses the front and the hull settles over grounded tracks', () => {
  const sample = run(60);
  assert.ok(sample(0.3).pitch.value < -0.015);
  assert.ok(sample(1.9).pitch.value > 0.04 && sample(1.9).heave.value < 0);
  assert.ok(sample(2.4).pitch.value < -0.002);
  assert.equal(sample(2.4).leftTravel, sample(2).leftTravel);
  assert.ok(Math.abs(sample(4).pitch.value) < 0.00001);
  assert.equal(sample(1.9).ground.pitch, 0);
  assert.ok(Math.abs(run(60, 57)(0.1).pitch.value) < Math.abs(run(60, 10)(0.1).pitch.value));
});

test('suspension and belt distance stay consistent over different frame rates', () => {
  const slow = run(30), fast = run(120);
  for (const seconds of [0.3, 1.3, 1.9, 2.2, 2.6]) {
    assert.ok(Math.abs(slow(seconds).pitch.value - fast(seconds).pitch.value) < 0.001);
  }
  assert.ok(Math.abs(slow(4).rightTravel - fast(4).rightTravel) < 1e-8);
});

test('cornering transfers weight outwards, a pivot has no centrifugal lean', () => {
  const turn = (speed: number) => advanceRide({ ...initial, speed }, flat, { x: 0, z: speed * 0.05 },
    0.02, speed, 30, 2.4, 0.05);
  assert.ok(turn(8).roll.value > 0 && turn(-8).roll.value < 0);
  assert.ok(Math.abs(turn(0).roll.value) < 0.00001);
});
