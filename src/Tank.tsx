import { useRef, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { useGameStore } from './store';
import { useShallow } from 'zustand/react/shallow';
import { GAME_CONFIG } from './config';
import { getTankDef } from './tanks/registry';
import { sampleGroundSurface, type GroundSurfaceKind } from './groundSurface';
import { estimateTrackFootprint } from './rendering/TrackMarks';
import { sampleRecoil } from './rendering/recoil';
import { camouflageSeed, getCamouflageScheme } from './tanks/core/camouflage';
import { trackAppearance } from './tanks/core/trackFinish';

function trackMaterial(nationality: string, destroyed: boolean, broken: boolean) {
  const colors = GAME_CONFIG.tank.colors;
  return trackAppearance(nationality, colors.trackDark, destroyed ? colors.destroyed : broken ? '#5a1a1a' : undefined);
}

interface TankProps {
  id: string;
  tankType: string;
  visible?: boolean;
}

export function Tank({ id, tankType, visible = true }: TankProps) {
  const def = getTankDef(tankType);
  const caliberScale = Math.max(0.65, (def.caliber || 75) / 75);
  const recoilScale = caliberScale * def.recoilAnimationScale;

  const groupRef = useRef<THREE.Group>(null);
  const tracksRef = useRef<THREE.Group>(null);
  const suspensionRef = useRef<THREE.Group>(null);
  const turretRef = useRef<THREE.Group>(null);
  const gunRef = useRef<THREE.Group>(null);
  const gunBarrelRef = useRef<THREE.Group>(null);

  const lastDustSpawn = useRef<number>(0);
  const lastLowDustSpawn = useRef<number>(0);
  const lastTrackFxSpawn = useRef<number>(0);
  const lastSurfaceSample = useRef<number>(0);
  const surfaceKind = useRef<GroundSurfaceKind | null>(null);

  const leftTravel = useRef<((distance: number) => void) | null>(null);
  const rightTravel = useRef<((distance: number) => void) | null>(null);

  const destroyedColor = GAME_CONFIG.tank.colors.destroyed;

  const isPlayer = id === 'player';
  const schemeId = useGameStore(state =>
    isPlayer ? state.playerTank.camouflage : (state.enemies.find(e => e.id === id) ?? state.allies.find(a => a.id === id))?.camouflage);
  const scheme = getCamouflageScheme(def.camouflage, schemeId);
  const color = scheme.base;
  const paintSeed = useMemo(() => camouflageSeed(id), [id]);

  // Subscribe to destroyed state and track destruction to trigger re-renders
  const destroyed = useGameStore(state =>
    isPlayer ? state.playerTank.destroyed : (state.enemies.find(e => e.id === id) ?? state.allies.find(a => a.id === id))?.destroyed
  ) || false;

  const trackDestroyed = useGameStore(useShallow(state => {
    const tank = isPlayer ? state.playerTank : (state.enemies.find(e => e.id === id) ?? state.allies.find(a => a.id === id));
    return tank?.trackDestroyed ?? { left: false, right: false };
  }));

  const leftTrack = useMemo(() => trackMaterial(def.nationality, destroyed, trackDestroyed.left), [def.nationality, destroyed, trackDestroyed.left]);
  const rightTrack = useMemo(() => trackMaterial(def.nationality, destroyed, trackDestroyed.right), [def.nationality, destroyed, trackDestroyed.right]);

  const { HullComponent, TracksComponent, TurretComponent, GunComponent } = def;

  useFrame(({ camera }) => {
    const data = isPlayer
      ? useGameStore.getState().playerTank
      : (useGameStore.getState().enemies.find(e => e.id === id) ?? useGameStore.getState().allies.find(a => a.id === id));

    if (!data) return;

    const now = Date.now();

    const turretYaw = data.turretRotation + (data.turretSwayOffset || 0);
    const recoil = sampleRecoil(now - data.lastFireTime, turretYaw, recoilScale);
    const ground = data.ride?.ground;
    const baseY = ground?.adjustedY ?? data.position.y;
    const pitch = data.pitch ?? 0;
    const roll = data.roll ?? 0;
    if (groupRef.current) {
      groupRef.current.position.set(data.position.x, baseY, data.position.z);
      groupRef.current.rotation.y = data.rotation;
    }
    // The ride already smooths the body. Keep the belts on the ground pose
    // while the hull carries both the ride and the short recoil animation.
    if (tracksRef.current) {
      tracksRef.current.rotation.set(ground?.pitch ?? pitch, 0, ground?.roll ?? roll);
    }
    if (suspensionRef.current) {
      suspensionRef.current.position.y = data.position.y - baseY + recoil.heave;
      suspensionRef.current.rotation.set(pitch + recoil.pitch, 0, roll + recoil.roll);
    }
    if (turretRef.current) {
      turretRef.current.rotation.y = turretYaw;
    }
    if (gunRef.current) {
      gunRef.current.rotation.x = data.gunElevation + (data.gunSwayOffset || 0);
    }

    if (gunBarrelRef.current) gunBarrelRef.current.position.z = recoil.barrel;

    const ride = data.ride;
    if (!ride || useGameStore.getState().isMapMode) return;
    if (visible) {
      leftTravel.current?.(ride.leftTravel);
      rightTravel.current?.(ride.rightTravel);
    }
    if (data.destroyed) return;

    // Use the same measured belt motion for churn and dust, including a pivot
    // where the two trailing ends are at opposite corners of the vehicle.
    const { leftSpeed, rightSpeed } = ride;
    const speed = Math.abs((leftSpeed + rightSpeed) * 0.5);
    const turnSpeed = Math.abs(leftSpeed - rightSpeed);
    const motion = Math.max(Math.abs(leftSpeed), Math.abs(rightSpeed));
    const cfg = GAME_CONFIG.trackEffects;
    const { dust, dust_low: low } = GAME_CONFIG.particles;
    if (motion < Math.min(cfg.minSpeed, low.speedThreshold) || camera.position.distanceTo(data.position) > cfg.maxCameraDistance) return;

    if (surfaceKind.current === null || now - lastSurfaceSample.current > cfg.surfaceSampleInterval) {
      lastSurfaceSample.current = now;
      const world = useGameStore.getState();
      surfaceKind.current = sampleGroundSurface(data.position.x, data.position.z, world.roadNetwork, world.farmlands, world.buildings, world.yards).kind;
    }
    const road = surfaceKind.current === 'road';
    const heavyDust = road && (leftSpeed + rightSpeed >= 0 || dust.allowReverse)
      && (speed > dust.speedThreshold || turnSpeed > dust.turnSpeedThreshold);
    const intensity = Math.min(1, motion / cfg.fullSpeed);
    const interval = !road ? THREE.MathUtils.lerp(cfg.maxSpawnInterval, cfg.minSpawnInterval, intensity)
      : heavyDust ? Math.max(dust.minSpawnInterval, dust.maxSpawnInterval - (speed - dust.speedThreshold) * dust.spawnSpeedScale)
      : low.spawnInterval;
    const last = !road ? lastTrackFxSpawn : heavyDust ? lastDustSpawn : lastLowDustSpawn;
    if (now - last.current < interval || (!road && motion < cfg.minSpeed)) return;
    last.current = now;

    const { gauge, halfContact, beltWidth } = def.trackFootprint ?? estimateTrackFootprint(def.trackWidth);
    const fx = Math.sin(data.rotation), fz = Math.cos(data.rotation);
    const spawn = useGameStore.getState().spawnParticle;
    const turf = surfaceKind.current === 'mud' ? 'track_mud' : 'track_grass';
    for (const [side, trackSpeed] of [[-1, leftSpeed], [1, rightSpeed]] as const) {
      if (Math.abs(trackSpeed) < cfg.minSpeed * 0.5) continue;
      const dir = Math.sign(trackSpeed);
      const along = -dir * halfContact;
      const lateral = side * gauge / 2 + (Math.random() - 0.5) * beltWidth * 0.75;
      const pos = new THREE.Vector3(
        data.position.x + fx * along + fz * lateral,
        baseY - along * Math.sin(ride.ground.pitch) + lateral * Math.sin(ride.ground.roll) + (heavyDust ? 0.3 : 0.16),
        data.position.z + fz * along - fx * lateral,
      );
      if (road) {
        spawn(heavyDust ? 'dust' : 'dust_low', pos, new THREE.Vector3(0, 1, 0));
      } else {
        const throwDir = new THREE.Vector3(-fx * dir * 0.8, 1, -fz * dir * 0.8).normalize();
        spawn(turf, pos, throwDir, THREE.MathUtils.clamp(Math.abs(trackSpeed) / cfg.fullSpeed, 0.3, 1.2));
      }
    }
  });

  // Burnt-out hulls lose their paint scheme along with their colour.
  const paint = destroyed ? undefined : scheme;

  return (
    <group ref={groupRef} name={`tank-${id}`} visible={visible}>
      <group ref={tracksRef} name="tracks">
        <TracksComponent isLeft={true} travelRef={leftTravel} {...leftTrack} destroyedColor={destroyedColor} destroyed={destroyed || trackDestroyed.left} merged />
        <TracksComponent isLeft={false} travelRef={rightTravel} {...rightTrack} destroyedColor={destroyedColor} destroyed={destroyed || trackDestroyed.right} merged />
      </group>

      <group ref={suspensionRef} name="suspension">
        <HullComponent color={color} destroyedColor={destroyedColor} destroyed={destroyed} merged camouflage={paint} paintSeed={paintSeed} />
        <group ref={turretRef} position={def.turretOffset}>
          <TurretComponent color={color} destroyedColor={destroyedColor} destroyed={destroyed} merged camouflage={paint} paintSeed={paintSeed} />
          <group ref={gunRef} position={def.gunPivotOffset}>
            <group ref={gunBarrelRef}>
              <GunComponent color={color} destroyedColor={destroyedColor} destroyed={destroyed} merged camouflage={paint} paintSeed={paintSeed} />
            </group>
          </group>
        </group>
      </group>
    </group>
  );
}
