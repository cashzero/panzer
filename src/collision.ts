import * as THREE from 'three';
import { TankData } from './store';
import { GAME_CONFIG } from './config';
import type { TreeInstance } from './trees';
import { forEachTreeNear } from './treeIndex';
import { forestDepthAt, getActiveForest, pushOutOfForest } from './forest';
import { crushHedges, HEDGE_CRUSH_RADIUS } from './hedges';
import { crushUnderstory, UNDERSTORY_CRUSH_RADIUS } from './rendering/woodland';
import { buildingLocalToWorld, worldToBuildingLocal, type BuildingInstance } from './buildings';
import type { TankDefinition } from './tanks/types';

/** Indices of trees whose grid cells overlap a box, in array order. */
function treesNear(trees: TreeInstance[], x: number, z: number, reach: number): number[] {
  const found: number[] = [];
  forEachTreeNear(trees, GAME_CONFIG.trees.collisionRadius, x, z, reach, (index) => found.push(index));
  return found.sort((a, b) => a - b);
}

/** Oriented hull footprint in tank-local XZ (+Z forward, +X right). */
export interface TankHullFootprint {
  halfWidth: number;
  halfLength: number;
  /** Local Z offset of the box centre (non-zero if nose/tail overhang asymmetrically). */
  centerZ: number;
  /** Circumradius from local origin (0, 0) for broad-phase checks. */
  boundRadius: number;
}

const DEFAULT_HULL_FOOTPRINT: TankHullFootprint = {
  halfWidth: 1.55,
  halfLength: 2.95,
  centerZ: 0,
  boundRadius: Math.hypot(1.55, 2.95),
};

const HULL_PADDING = 0.08;
const hullFootprintCache = new Map<string, TankHullFootprint>();
const _plateCorner = new THREE.Vector3();
const _plateQuat = new THREE.Quaternion();
const _plateEuler = new THREE.Euler();

/**
 * Derive each tank's true horizontal hull OBB from its calibrated armor plates and
 * track footprint, cached once per tank id. Replaces the old 3.0 m square circle.
 */
export function getTankHullFootprint(def?: TankDefinition): TankHullFootprint {
  if (!def) return DEFAULT_HULL_FOOTPRINT;
  const cached = hullFootprintCache.get(def.id);
  if (cached) return cached;

  let minX = -def.trackWidth * 0.5;
  let maxX = def.trackWidth * 0.5;
  let minZ = Infinity;
  let maxZ = -Infinity;

  if (def.trackFootprint) {
    const trackHalfW = (def.trackFootprint.gauge + def.trackFootprint.beltWidth) * 0.5;
    minX = Math.min(minX, -trackHalfW);
    maxX = Math.max(maxX, trackHalfW);
    minZ = Math.min(minZ, -def.trackFootprint.halfContact);
    maxZ = Math.max(maxZ, def.trackFootprint.halfContact);
  }

  for (const plate of def.plates) {
    if (plate.parent !== 'hull') continue;
    const [hx, hy, hz] = plate.halfExtents;
    const [px, py, pz] = plate.position;
    const [rx, ry, rz] = plate.rotation;
    _plateEuler.set(rx, ry, rz, 'XYZ');
    _plateQuat.setFromEuler(_plateEuler);
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        for (const sz of [-1, 1]) {
          _plateCorner.set(sx * hx, sy * hy, sz * hz).applyQuaternion(_plateQuat);
          const wx = px + _plateCorner.x;
          const wz = pz + _plateCorner.z;
          if (wx < minX) minX = wx;
          if (wx > maxX) maxX = wx;
          if (wz < minZ) minZ = wz;
          if (wz > maxZ) maxZ = wz;
          void py;
        }
      }
    }
  }

  if (!Number.isFinite(minZ) || !Number.isFinite(maxZ)) {
    minZ = -2.9;
    maxZ = 2.9;
  }

  const halfWidth = Math.max(Math.abs(minX), Math.abs(maxX), def.trackWidth * 0.5) + HULL_PADDING;
  const paddedMinZ = minZ - HULL_PADDING;
  const paddedMaxZ = maxZ + HULL_PADDING;
  const halfLength = Math.max(1.5, (paddedMaxZ - paddedMinZ) * 0.5);
  const centerZ = (paddedMinZ + paddedMaxZ) * 0.5;
  const boundRadius = Math.hypot(halfWidth, halfLength) + Math.abs(centerZ);

  const footprint: TankHullFootprint = { halfWidth, halfLength, centerZ, boundRadius };
  hullFootprintCache.set(def.id, footprint);
  return footprint;
}

/** 2D slab test between world segment (ax,az)->(bx,bz) and a building OBB expanded by `margin`. */
function segmentIntersectsBuildingOBB(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  building: BuildingInstance,
  margin: number,
): boolean {
  const [lx0, lz0] = worldToBuildingLocal(ax - building.position[0], az - building.position[2], building.rotation);
  const [lx1, lz1] = worldToBuildingLocal(bx - building.position[0], bz - building.position[2], building.rotation);
  const halfW = building.width * 0.5 + margin;
  const halfD = building.depth * 0.5 + margin;

  let tMin = 0;
  let tMax = 1;
  const dx = lx1 - lx0;
  const dz = lz1 - lz0;

  if (Math.abs(dx) < 1e-8) {
    if (lx0 < -halfW || lx0 > halfW) return false;
  } else {
    let t1 = (-halfW - lx0) / dx;
    let t2 = (halfW - lx0) / dx;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  if (Math.abs(dz) < 1e-8) {
    if (lz0 < -halfD || lz0 > halfD) return false;
  } else {
    let t1 = (-halfD - lz0) / dz;
    let t2 = (halfD - lz0) / dz;
    if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return false;
  }

  return true;
}

const _tempVec = new THREE.Vector3();
const _candidateDir = new THREE.Vector3();

function distancePointToSegmentXZ(
  pointX: number,
  pointZ: number,
  startX: number,
  startZ: number,
  endX: number,
  endZ: number,
): number {
  const segX = endX - startX;
  const segZ = endZ - startZ;
  const lenSq = segX * segX + segZ * segZ;
  if (lenSq <= 0.0001) return Math.hypot(pointX - startX, pointZ - startZ);

  const t = Math.max(0, Math.min(1, ((pointX - startX) * segX + (pointZ - startZ) * segZ) / lenSq));
  const closestX = startX + segX * t;
  const closestZ = startZ + segZ * t;
  return Math.hypot(pointX - closestX, pointZ - closestZ);
}

export interface PathClearOptions {
  ignoreTankIds?: string[];
  lookAhead?: number;
  clearanceMargin?: number;
}

export function isPathClear(
  position: THREE.Vector3,
  direction: THREE.Vector3,
  movingTankId: string,
  tanks: TankData[],
  trees: TreeInstance[],
  buildings: BuildingInstance[],
  options: PathClearOptions = {},
): boolean {
  _candidateDir.copy(direction);
  _candidateDir.y = 0;
  if (_candidateDir.lengthSq() <= 0.0001) return true;
  _candidateDir.normalize();

  const lookAhead = options.lookAhead ?? GAME_CONFIG.ai.obstacleAvoidance.lookAheadDistance;
  const clearanceMargin = options.clearanceMargin ?? GAME_CONFIG.ai.obstacleAvoidance.clearanceMargin;
  const tankRadius = GAME_CONFIG.tank.collisionRadius + clearanceMargin;
  const ignoreTankIds = new Set(options.ignoreTankIds ?? []);

  const startX = position.x;
  const startZ = position.z;
  const endX = startX + _candidateDir.x * lookAhead;
  const endZ = startZ + _candidateDir.z * lookAhead;

  for (const tank of tanks) {
    if (tank.id === movingTankId || tank.destroyed || ignoreTankIds.has(tank.id)) continue;
    const blockRadius = tankRadius + GAME_CONFIG.tank.collisionRadius;
    if (distancePointToSegmentXZ(tank.position.x, tank.position.z, startX, startZ, endX, endZ) < blockRadius) {
      return false;
    }
  }

  const treeReach = lookAhead / 2 + tankRadius + GAME_CONFIG.trees.collisionRadius;
  for (const index of treesNear(trees, (startX + endX) / 2, (startZ + endZ) / 2, treeReach)) {
    const tree = trees[index];
    if (tree.fallen) continue;
    const blockRadius = tankRadius + GAME_CONFIG.trees.collisionRadius;
    if (distancePointToSegmentXZ(tree.position[0], tree.position[2], startX, startZ, endX, endZ) < blockRadius) {
      return false;
    }
  }

  const buildingMargin = 2.0 + clearanceMargin;
  for (const building of buildings) {
    if (segmentIntersectsBuildingOBB(startX, startZ, endX, endZ, building, buildingMargin)) {
      return false;
    }
  }

  const forest = getActiveForest();
  if (forest) {
    const steps = Math.max(1, Math.ceil(lookAhead / 4));
    for (let s = 1; s <= steps; s++) {
      const t = s / steps;
      if (forestDepthAt(forest, startX + (endX - startX) * t, startZ + (endZ - startZ) * t) > -tankRadius) return false;
    }
  }

  return true;
}

export function chooseAvoidanceDirection(
  position: THREE.Vector3,
  desiredDir: THREE.Vector3,
  movingTankId: string,
  tanks: TankData[],
  trees: TreeInstance[],
  buildings: BuildingInstance[],
  options: PathClearOptions = {},
): THREE.Vector3 {
  const planar = desiredDir.clone();
  planar.y = 0;
  if (planar.lengthSq() <= 0.0001) return desiredDir;
  planar.normalize();

  if (isPathClear(position, planar, movingTankId, tanks, trees, buildings, options)) {
    return planar;
  }

  const sampleCount = Math.max(1, GAME_CONFIG.ai.obstacleAvoidance.sampleCount);
  const spreadRadians = THREE.MathUtils.degToRad(GAME_CONFIG.ai.obstacleAvoidance.spreadDegrees);
  const step = spreadRadians / sampleCount;

  for (let i = 1; i <= sampleCount; i++) {
    const offset = step * i;
    for (const signedOffset of [offset, -offset]) {
      _candidateDir.copy(planar).applyAxisAngle(THREE.Object3D.DEFAULT_UP, signedOffset);
      if (isPathClear(position, _candidateDir, movingTankId, tanks, trees, buildings, options)) {
        return _candidateDir.clone().normalize();
      }
    }
  }

  return planar;
}

/**
 * Resolve tank-tank collisions by pushing the moving tank out of overlap.
 * Uses circle-circle collision in the XZ plane.
 * Returns the adjusted position for the moving tank.
 */
export function resolveTankCollision(
  movingTankId: string,
  newPos: THREE.Vector3,
  allTanks: TankData[]
): THREE.Vector3 {
  const radius = GAME_CONFIG.tank.collisionRadius;
  const minDist = radius * 2;

  for (const other of allTanks) {
    if (other.id === movingTankId || other.destroyed) continue;

    _tempVec.copy(newPos).sub(other.position);
    _tempVec.y = 0; // Only XZ plane

    const dist = _tempVec.length();
    if (dist < minDist && dist > 0.001) {
      // Push out along the separation direction
      const overlap = minDist - dist;
      _tempVec.normalize().multiplyScalar(overlap);
      newPos.x += _tempVec.x;
      newPos.z += _tempVec.z;
    }
  }

  return newPos;
}

export interface TreeCollisionResult {
  knockedTreeIndex: number | null;
}

const _treeSep = new THREE.Vector3();
const _buildingPush = new THREE.Vector3();

/**
 * Resolve tank-tree collisions.
 * High speed knocks tree down; low speed blocks the tank.
 */
export function resolveTreeCollision(
  newPos: THREE.Vector3,
  speed: number,
  trees: TreeInstance[]
): TreeCollisionResult {
  const tankRadius = GAME_CONFIG.tank.collisionRadius;
  const treeRadius = GAME_CONFIG.trees.collisionRadius;
  const minDist = tankRadius + treeRadius;
  const knockdownSpeed = GAME_CONFIG.trees.knockdownSpeed;

  for (const i of treesNear(trees, newPos.x, newPos.z, minDist)) {
    const tree = trees[i];
    if (tree.fallen) continue;

    const dx = newPos.x - tree.position[0];
    const dz = newPos.z - tree.position[2];
    const dist = Math.sqrt(dx * dx + dz * dz);

    if (dist < minDist && dist > 0.001) {
      if (Math.abs(speed) > knockdownSpeed) {
        // Knock tree down
        const fallDir = Math.atan2(dx, dz);
        return { knockedTreeIndex: i };
      } else {
        // Push tank out
        const overlap = minDist - dist;
        const nx = dx / dist;
        const nz = dz / dist;
        newPos.x += nx * overlap;
        newPos.z += nz * overlap;
        return { knockedTreeIndex: null };
      }
    }
  }

  return { knockedTreeIndex: null };
}

export interface FoliageCrushResult {
  x: number;
  z: number;
  /** Visual scale for the burst: hedges are larger than single scrub bushes. */
  scale: number;
}

/**
 * A moving tank crashes through any hedge or understory bush/sapling it overlaps.
 * Returns where it broke through (x, z, scale), or null.
 */
export function resolveHedgeCrush(
  newPos: THREE.Vector3,
  speed: number,
  heading?: number,
): FoliageCrushResult | null {
  if (Math.abs(speed) < 0.3) return null;
  const dirSign = speed >= 0 ? 1 : -1;
  const travelX = heading !== undefined ? Math.sin(heading) * dirSign : 0;
  const travelZ = heading !== undefined ? Math.cos(heading) * dirSign : 0;

  const hedge = crushHedges(newPos.x, newPos.z, HEDGE_CRUSH_RADIUS);
  const bush = crushUnderstory(newPos.x, newPos.z, UNDERSTORY_CRUSH_RADIUS, travelX, travelZ);
  if (hedge && bush) {
    return {
      x: (hedge.x + bush.x) * 0.5,
      z: (hedge.z + bush.z) * 0.5,
      scale: Math.max(1.15, bush.scale),
    };
  }
  if (hedge) return { x: hedge.x, z: hedge.z, scale: 1.15 };
  if (bush) return bush;
  return null;
}

/** Forests are impassable: a tank slides along the edge instead of entering. */
export function resolveForestCollision(newPos: THREE.Vector3): void {
  const forest = getActiveForest();
  if (forest) pushOutOfForest(forest, newPos, GAME_CONFIG.tank.collisionRadius);
}

export interface BuildingCollisionResult {
  hit: boolean;
  /** Unit normal pointing from the building toward the tank. */
  normalX: number;
  normalZ: number;
  /** Total penetration resolved across solver iterations (m). */
  penetration: number;
  /** Estimated XZ contact point on the hull corner that hit the wall. */
  contactX: number;
  contactZ: number;
}

export interface WallVelocityResponse {
  forwardSpeed: number;
  leftSpeed: number;
  rightSpeed: number;
  /** Pre-damping velocity component directed into the wall (m/s, >= 0). */
  impactSpeed: number;
}

/**
 * Resolve tank-vs-building collisions in XZ using 2D OBB-vs-OBB SAT (Separating Axis
 * Theorem) against the tank's calibrated hull footprint. Multiple solver passes keep
 * tight village alleys and corners clean without invisible forcefields or wall clipping.
 */
export function resolveBuildingCollision(
  newPos: THREE.Vector3,
  buildings: BuildingInstance[],
  tankRotation?: number,
  tankDef?: TankDefinition,
): BuildingCollisionResult {
  if (tankRotation === undefined) {
    // Legacy circle fallback for any caller that does not pass heading.
    const tankRadius = GAME_CONFIG.tank.collisionRadius;
    let hit = false;
    let normalX = 0;
    let normalZ = 0;
    let penetration = 0;
    let contactX = newPos.x;
    let contactZ = newPos.z;
    for (const building of buildings) {
      const dx = newPos.x - building.position[0];
      const dz = newPos.z - building.position[2];
      const [localX, localZ] = worldToBuildingLocal(dx, dz, building.rotation);
      const expandedHalfW = building.width * 0.5 + tankRadius;
      const expandedHalfD = building.depth * 0.5 + tankRadius;
      if (Math.abs(localX) >= expandedHalfW || Math.abs(localZ) >= expandedHalfD) continue;
      const pushX = expandedHalfW - Math.abs(localX);
      const pushZ = expandedHalfD - Math.abs(localZ);
      const outX = localX >= 0 ? expandedHalfW : -expandedHalfW;
      const outZ = localZ >= 0 ? expandedHalfD : -expandedHalfD;
      const resolvedLocalX = pushX < pushZ ? outX : localX;
      const resolvedLocalZ = pushZ <= pushX ? outZ : localZ;
      const [pushedX, pushedZ] = buildingLocalToWorld(resolvedLocalX, resolvedLocalZ, building.rotation);
      _buildingPush.set(building.position[0] + pushedX, newPos.y, building.position[2] + pushedZ);
      const stepDx = _buildingPush.x - newPos.x;
      const stepDz = _buildingPush.z - newPos.z;
      const stepLen = Math.hypot(stepDx, stepDz);
      newPos.x = _buildingPush.x;
      newPos.z = _buildingPush.z;
      if (stepLen > 1e-6) {
        hit = true;
        normalX = stepDx / stepLen;
        normalZ = stepDz / stepLen;
        penetration += stepLen;
        contactX = newPos.x - normalX * tankRadius;
        contactZ = newPos.z - normalZ * tankRadius;
      }
    }
    return { hit, normalX, normalZ, penetration, contactX, contactZ };
  }

  const hull = getTankHullFootprint(tankDef);
  // Tank local axes in world XZ (Three.js Y-rotation: +X = (cos, -sin), +Z = (sin, cos)).
  const tRightX = Math.cos(tankRotation);
  const tRightZ = -Math.sin(tankRotation);
  const tFwdX = Math.sin(tankRotation);
  const tFwdZ = Math.cos(tankRotation);

  let hit = false;
  let totalPushX = 0;
  let totalPushZ = 0;
  let totalPenetration = 0;
  let bestOverlap = 0;
  let contactX = newPos.x;
  let contactZ = newPos.z;

  const MAX_ITERATIONS = 3;
  for (let iter = 0; iter < MAX_ITERATIONS; iter++) {
    let anyPush = false;

    for (const building of buildings) {
      const tcx = newPos.x + tFwdX * hull.centerZ;
      const tcz = newPos.z + tFwdZ * hull.centerZ;
      const bcx = building.position[0];
      const bcz = building.position[2];
      const bHalfW = building.width * 0.5;
      const bHalfD = building.depth * 0.5;
      const dx = tcx - bcx;
      const dz = tcz - bcz;
      const maxReach = hull.boundRadius + Math.hypot(bHalfW, bHalfD) + 0.15;
      if (dx * dx + dz * dz >= maxReach * maxReach) continue;

      const bRightX = Math.cos(building.rotation);
      const bRightZ = -Math.sin(building.rotation);
      const bFwdX = Math.sin(building.rotation);
      const bFwdZ = Math.cos(building.rotation);

      // 4 SAT candidate axes: building X/Z, tank X/Z.
      const axes: [number, number][] = [
        [bRightX, bRightZ],
        [bFwdX, bFwdZ],
        [tRightX, tRightZ],
        [tFwdX, tFwdZ],
      ];

      let minOverlap = Infinity;
      let sepX = 0;
      let sepZ = 0;
      let separated = false;

      for (let a = 0; a < 4; a++) {
        const ax = axes[a][0];
        const az = axes[a][1];
        const dist = dx * ax + dz * az;
        const rB = bHalfW * Math.abs(bRightX * ax + bRightZ * az) + bHalfD * Math.abs(bFwdX * ax + bFwdZ * az);
        const rT = hull.halfWidth * Math.abs(tRightX * ax + tRightZ * az) + hull.halfLength * Math.abs(tFwdX * ax + tFwdZ * az);
        const overlap = rB + rT - Math.abs(dist);
        if (overlap <= 0) {
          separated = true;
          break;
        }
        if (overlap < minOverlap) {
          minOverlap = overlap;
          const sign = dist >= 0 ? 1 : -1;
          sepX = ax * sign;
          sepZ = az * sign;
        }
      }

      if (separated || !Number.isFinite(minOverlap) || minOverlap <= 1e-5) continue;

      // Push tank cleanly out along the minimum translation vector.
      const pushX = sepX * minOverlap;
      const pushZ = sepZ * minOverlap;
      newPos.x += pushX;
      newPos.z += pushZ;
      totalPushX += pushX;
      totalPushZ += pushZ;
      totalPenetration += minOverlap;
      hit = true;
      anyPush = true;

      if (minOverlap > bestOverlap) {
        bestOverlap = minOverlap;
        // Contact point is the hull corner furthest into the wall (opposite the outward normal).
        const sx = (tRightX * sepX + tRightZ * sepZ) <= 0 ? 1 : -1;
        const sz = (tFwdX * sepX + tFwdZ * sepZ) <= 0 ? 1 : -1;
        const resolvedCx = newPos.x + tFwdX * hull.centerZ;
        const resolvedCz = newPos.z + tFwdZ * hull.centerZ;
        contactX = resolvedCx + tRightX * (sx * hull.halfWidth) + tFwdX * (sz * hull.halfLength);
        contactZ = resolvedCz + tRightZ * (sx * hull.halfWidth) + tFwdZ * (sz * hull.halfLength);
      }
    }

    if (!anyPush) break;
  }

  if (!hit) {
    return { hit: false, normalX: 0, normalZ: 0, penetration: 0, contactX: newPos.x, contactZ: newPos.z };
  }

  const pushLen = Math.hypot(totalPushX, totalPushZ);
  const normalX = pushLen > 1e-6 ? totalPushX / pushLen : 0;
  const normalZ = pushLen > 1e-6 ? totalPushZ / pushLen : 1;
  return { hit: true, normalX, normalZ, penetration: totalPenetration, contactX, contactZ };
}

/**
 * Kill forward/reverse velocity directed into a building wall while allowing smooth
 * glancing slides and full differential steering away from the obstacle.
 */
export function dampVelocityOnBuildingHit(
  collision: BuildingCollisionResult,
  rotation: number,
  forwardSpeed: number,
  leftSpeed: number,
  rightSpeed: number,
  delta: number,
): WallVelocityResponse {
  if (!collision.hit) {
    return { forwardSpeed, leftSpeed, rightSpeed, impactSpeed: 0 };
  }
  const fwdX = Math.sin(rotation);
  const fwdZ = Math.cos(rotation);
  const dot = fwdX * collision.normalX + fwdZ * collision.normalZ;
  const intoWall = -dot * forwardSpeed;
  if (intoWall <= 0) {
    // Moving parallel to or away from the wall: do not glue the tank to it.
    return { forwardSpeed, leftSpeed, rightSpeed, impactSpeed: 0 };
  }

  const absDot = Math.abs(dot);
  let nextForward: number;
  if (absDot >= 0.72) {
    // Steeper than ~45°: dead stop into solid masonry.
    nextForward = 0;
  } else {
    // Glancing scrape: preserve tangential slide minus wall friction.
    const slideShare = Math.max(0, 1 - absDot * 1.15);
    const friction = Math.max(0.35, 1 - 2.6 * Math.min(delta, 0.05));
    nextForward = forwardSpeed * slideShare * friction;
    if (Math.abs(nextForward) < 0.15) nextForward = 0;
  }

  // Shift both tracks equally so differential turning away from the wall stays responsive.
  const diff = (leftSpeed - rightSpeed) * 0.5;
  return {
    forwardSpeed: nextForward,
    leftSpeed: nextForward + diff,
    rightSpeed: nextForward - diff,
    impactSpeed: intoWall,
  };
}
