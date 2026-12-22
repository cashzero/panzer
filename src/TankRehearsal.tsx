import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import * as THREE from 'three';
import { useShallow } from 'zustand/react/shallow';
import { useGameStore } from './store';
import { idleFrame } from './rendering/idleFrame';
import { Linked } from './rendering/Linked';
import { getTankDef } from './tanks/registry';
import { camouflageSeed, getCamouflageScheme } from './tanks/core/camouflage';
import { trackAppearance } from './tanks/core/trackFinish';
import { GAME_CONFIG } from './config';

/** A vehicle type in one paint scheme: tanks that share it share their batches. */
const lookOf = (tankType: string, camouflage?: string | null) => `${tankType}|${camouflage ?? ''}`;

/** One id for each look among the tanks. */
export function firstOfEachLook(tanks: { id: string; tankType: string; camouflage?: string }[]) {
  const first = new Map<string, string>();
  for (const { id, tankType, camouflage } of tanks) {
    const look = lookOf(tankType, camouflage);
    if (!first.has(look)) first.set(look, id);
  }
  return new Set(first.values());
}

/** A parked tank in the exact materials and batches `Tank` will mount. */
function ParkedTank({ look }: { look: string }) {
  const [tankType, camouflage] = look.split('|');
  const def = getTankDef(tankType);
  const scheme = getCamouflageScheme(def.camouflage, camouflage || undefined);
  const { destroyed: destroyedColor, trackDark } = GAME_CONFIG.tank.colors;
  const tracks = useMemo(() => trackAppearance(def.nationality, trackDark), [def.nationality, trackDark]);
  const travel = useRef<((distance: number) => void) | null>(null);
  const otherTravel = useRef<((distance: number) => void) | null>(null);
  const paint = {
    color: scheme.base, destroyedColor, destroyed: false, merged: true,
    camouflage: scheme, paintSeed: useMemo(() => camouflageSeed(look), [look]),
  };
  const { HullComponent, TracksComponent, TurretComponent, GunComponent } = def;
  return (
    <group>
      <TracksComponent isLeft travelRef={travel} {...tracks} destroyedColor={destroyedColor} destroyed={false} merged />
      <TracksComponent isLeft={false} travelRef={otherTravel} {...tracks} destroyedColor={destroyedColor} destroyed={false} merged />
      <HullComponent {...paint} />
      <group position={def.turretOffset}>
        <TurretComponent {...paint} />
        <group position={def.gunPivotOffset}><GunComponent {...paint} /></group>
      </group>
    </group>
  );
}

/**
 * Bakes every look in the order of battle and links its shaders while the
 * player is still planning, one look per idle frame. The parked tanks stay
 * hidden, and mounted until the battle has drawn: the programs they hold
 * would otherwise be dropped just before the real tanks ask for them.
 */
export function TankRehearsal({ group, enabled, onReady }: {
  group: RefObject<THREE.Group | null>; enabled: boolean; onReady: (ready: boolean) => void;
}) {
  const looks = useGameStore(useShallow((state) => [...new Set([
    lookOf(state.oobPlayerTankType, state.oobPlayerCamouflage),
    ...[...state.oobAllies, ...state.oobEnemies].map((unit) => lookOf(unit.tankType, unit.camouflage)),
  ])]));
  const [parked, setParked] = useState<readonly string[]>([]);
  const next = looks.find((look) => !parked.includes(look));
  useEffect(() => {
    if (enabled && next) return idleFrame(() => setParked((before) => [...before, next]));
  }, [enabled, next]);
  useEffect(() => { onReady(!next); }, [next, onReady]);
  return (
    <group ref={group} visible={false}>
      {looks.filter((look) => parked.includes(look)).map((look) => <Linked key={look}><ParkedTank look={look} /></Linked>)}
    </group>
  );
}
