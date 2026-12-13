import { MathUtils } from 'three';
import { GAME_CONFIG } from './config';

/** Take up drive progressively, then ease off as the engine reaches road speed. */
export function advanceSpeed(current: number, target: number, topSpeed: number, acceleration: number, deceleration: number, dt: number) {
  // Pass through neutral before engaging the opposite direction.
  if (current * target < 0) target = 0;
  const ratio = Math.min(1, Math.abs(current) / Math.max(0.01, topSpeed));
  const power = 0.56 + 0.28 * MathUtils.smoothstep(ratio, 0, 0.25) - 0.44 * ratio ** 2;
  const rate = Math.abs(target) > Math.abs(current) ? acceleration * power : deceleration;
  return current + MathUtils.clamp(target - current, -rate * dt, rate * dt);
}

interface Spring {
  value: number;
  velocity: number;
}

// Closed-form underdamped spring. A hitch or a change of frame rate doesn't
// change the settling time or introduce an extra bounce.
function spring(previous: Spring | undefined, target: number, initial: number, omega: number, dt: number): Spring {
  const decay = omega * GAME_CONFIG.tank.suspension.damping;
  const damped = Math.sqrt(omega * omega - decay * decay);
  const envelope = Math.exp(-decay * dt);
  const c = Math.cos(damped * dt);
  const s = Math.sin(damped * dt) / damped;
  const x = (previous?.value ?? initial) - target;
  const v = previous?.velocity ?? 0;
  return {
    value: target + envelope * (x * c + (v + decay * x) * s),
    velocity: envelope * (v * c - (decay * v + omega * omega * x) * s),
  };
}

export interface GroundPose {
  pitch: number;
  roll: number;
  adjustedY: number;
}

export interface Ride {
  ground: GroundPose;
  pitch: Spring;
  roll: Spring;
  heave: Spring;
  leftTravel: number;
  rightTravel: number;
  leftSpeed: number;
  rightSpeed: number;
}

interface VehiclePose {
  position: { x: number; z: number };
  rotation: number;
  speed: number;
  trackDestroyed: { left: boolean; right: boolean };
  ride?: Ride;
}

/** The hull rides on springs above a separate, terrain-aligned pair of belts. */
export function advanceRide(
  tank: VehiclePose, ground: GroundPose, position: VehiclePose['position'], rotation: number,
  speed: number, weight: number, gauge: number, dt: number,
): Ride {
  const previous = tank.ride;
  const cfg = GAME_CONFIG.tank.suspension;
  const yaw = MathUtils.euclideanModulo(rotation - tank.rotation + Math.PI, Math.PI * 2) - Math.PI;
  const heading = tank.rotation + yaw / 2;
  const dx = position.x - tank.position.x;
  const dz = position.z - tank.position.z;
  // Measure actual signed travel after collision resolution. A sideways push
  // or the suspension moving up and down must not spin the wheels.
  const travel = (dx * Math.sin(heading) + dz * Math.cos(heading)) / Math.max(0.5, Math.cos(ground.pitch));
  const valid = dt > 0 && Math.abs(travel) < 4;
  const turn = yaw * gauge * 0.5;
  // In model space the left belt is at -X. Positive Y rotation advances -X.
  const left = valid && !tank.trackDestroyed.left ? travel + turn : 0;
  const right = valid && !tank.trackDestroyed.right ? travel - turn : 0;
  const leftTravel = (previous?.leftTravel ?? 0) + left;
  const rightTravel = (previous?.rightTravel ?? 0) + right;
  const accel = valid ? (speed - tank.speed) / dt : 0;
  const lateral = valid ? speed * yaw / dt : 0;
  const pitch = -MathUtils.clamp(accel * cfg.pitchGain, -cfg.pitchLimit, cfg.pitchLimit);
  const roll = MathUtils.clamp(lateral * cfg.rollGain, -cfg.rollLimit, cfg.rollLimit);
  const omega = 2 * Math.PI * cfg.frequency * MathUtils.clamp((30 / weight) ** 0.25, 0.82, 1.25);
  // Small irregularities follow distance, so crawling never vibrates like
  // cruising. Each belt can excite the suspension during a standing pivot.
  const leftSpeed = valid ? left / dt : 0;
  const rightSpeed = valid ? right / dt : 0;
  const rumble = (distance: number, speed: number) =>
    Math.min(1, Math.abs(speed) / 8) * (Math.sin(distance * 2.3) + 0.45 * Math.sin(distance * 4.1));
  const l = rumble(leftTravel, leftSpeed);
  const r = rumble(rightTravel, rightSpeed);
  return {
    ground, leftTravel, rightTravel, leftSpeed, rightSpeed,
    pitch: spring(previous?.pitch, ground.pitch + pitch + 0.002 * (l + r), ground.pitch, omega, dt),
    roll: spring(previous?.roll, ground.roll + roll + 0.002 * (r - l), ground.roll, omega * 1.12, dt),
    heave: spring(previous?.heave, 0.009 * (l + r) - 0.32 * Math.abs(pitch) - 0.2 * Math.abs(roll), 0, omega * 1.3, dt),
  };
}
