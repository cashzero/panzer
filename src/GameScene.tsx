import { memo, useEffect, useLayoutEffect, useRef, useState, Suspense } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { Tank } from './Tank';
import { BATTLEFIELD_EXPOSURE, BattlefieldLighting } from './rendering/BattlefieldLighting';
import { BattlefieldPostProcessing } from './rendering/BattlefieldPostProcessing';
import { Terrain } from './Terrain';
import { useIdleStages } from './rendering/idleFrame';
import { DeferredLayer } from './rendering/DeferredLayer';
import { Linked, rehearseDraws } from './rendering/Linked';
import { onProgramsLinked } from './rendering/programLinks';
import { TankRehearsal, firstOfEachLook } from './TankRehearsal';
import { ProjectileManager } from './ProjectileManager';
import { Particles } from './Particles';
import { FlashLights } from './rendering/FlashLights';
import { ImpactDecals } from './rendering/ImpactDecals';
import { TrackMarks } from './rendering/TrackMarks';
import { EnemyAI, IndependentAllyAI } from './EnemyAI';
import { AllyAI } from './AllyAI';
import { useGameStore, AmmoType, playerReloadStartedAt } from './store';
import { useShallow } from 'zustand/react/shallow';
import { GAME_CONFIG } from './config';
import { getTerrainHeight } from './Terrain';
import { resolveTankCollision, resolveTreeCollision, resolveBuildingCollision, dampVelocityOnBuildingHit, resolveForestCollision, resolveHedgeCrush } from './collision';
import { BattleMapGrid, MapCameraController } from './MapMode';
import { MapMarker } from './MapMarker';
import { getTankDef } from './tanks/registry';
import { computeRide, computeTrackMovement, updateGunSway, computeEngineState, computeTrackTargets, accelerateTrackSpeeds, computeDriveTrackSpeeds, limitTrackYawRate } from './tankPhysics';
import { useInput } from './useInput';
import { fireTank, updatePlayerBurst } from './firing';
import { computeTurretAiming, GUN_LAID_TOLERANCE, GUN_SETTLE_TIME, GUN_STILL_RATE } from './turretAiming';
import { computeAimGunPivotWorld, computeAimPoint } from './aimPoint';
import { updateCamera } from './CameraController';
import { shotKick } from './rendering/recoil';
import { Trees, Understory } from './TreeRenderer';
import { ForestScreen } from './rendering/ForestScreen';
import { WorldDressing } from './rendering/WorldDressing';
import { HorizonSkirt } from './rendering/HorizonSkirt';
import { Buildings } from './BuildingRenderer';
import { BurningWrecks } from './BurningWrecks';
import { WaypointMarkers } from './WaypointMarker';
import { audioManager, toAudioVec3 } from './audio';
import { resolveDesignatedAimTarget } from './designatedAimTarget';
import { BattleReadySignal } from './screens/DeployLoading';
import { collectVisibleTargetIds } from './spotting';

const EnemyTank = memo(function EnemyTank({ id }: { id: string }) {
  const tankType = useGameStore(state => state.enemies.find(e => e.id === id)?.tankType ?? 'tiger');
  return <Tank id={id} tankType={tankType} />;
});

const AllyTank = memo(function AllyTank({ id }: { id: string }) {
  const tankType = useGameStore(state => state.allies.find(a => a.id === id)?.tankType ?? 'sherman');
  return <Tank id={id} tankType={tankType} />;
});

const PlayerTank = memo(function PlayerTank({ visible }: { visible: boolean }) {
  const tankType = useGameStore(state => state.playerTank.tankType);
  return <Tank id="player" tankType={tankType} visible={visible} />;
});

function GunAimPoint() {
  const groupRef = useRef<THREE.Group>(null);

  useFrame(() => {
    const player = useGameStore.getState().playerTank;
    if (player.destroyed || !groupRef.current) return;
    groupRef.current.position.copy(player.gunSightAimPoint);
  });

  return (
    <group ref={groupRef}>
      <Html center zIndexRange={[100, 0]}>
        <div className="w-8 h-8 border-2 border-yellow-400 rounded-full flex items-center justify-center opacity-70 pointer-events-none">
          <div className="w-1 h-1 bg-yellow-400 rounded-full" />
        </div>
      </Html>
    </group>
  );
}

/** Traverse faster than this (rad/s) is powered; slower turrets are wound by hand. */
const POWERED_TRAVERSE = 0.12;

function AudioSync() {
  const { camera } = useThree();
  const forwardRef = useRef(new THREE.Vector3());
  const upRef = useRef(new THREE.Vector3());
  const lastTurret = useRef<number | null>(null);
  // The shot the loader is working on, so the breech closes once per round.
  const loading = useRef<number | null>(null);

  // Battle sound (engines, ambience, machinery) lives as long as the scene.
  useEffect(() => {
    audioManager.setBattleActive(true);
    return () => audioManager.setBattleActive(false);
  }, []);

  useFrame((_, delta) => {
    const state = useGameStore.getState();
    const viewMode = state.isMapMode ? 'map' : state.viewMode;
    const playerDef = getTankDef(state.playerTank.tankType);

    camera.getWorldDirection(forwardRef.current);
    upRef.current.set(0, 1, 0).applyQuaternion(camera.quaternion).normalize();

    audioManager.setListenerPose({
      position: toAudioVec3(camera.position),
      forward: toAudioVec3(forwardRef.current),
      up: toAudioVec3(upRef.current),
      viewMode,
    });

    const turret = state.playerTank.turretRotation;
    const turned = lastTurret.current === null ? 0 : Math.atan2(Math.sin(turret - lastTurret.current), Math.cos(turret - lastTurret.current));
    lastTurret.current = turret;

    audioManager.syncPlayerEngine({
      turretRate: delta > 0 ? turned / delta : 0,
      poweredTraverse: playerDef.turretSpeed > POWERED_TRAVERSE,
      position: toAudioVec3(state.playerTank.position),
      rpm: state.playerTank.destroyed ? 0 : state.playerTank.engineRPM,
      gear: state.playerTank.destroyed ? 0 : state.playerTank.gear,
      speed: state.playerTank.destroyed ? 0 : state.playerTank.speed,
      maxSpeed: playerDef.maxSpeed,
      weight: playerDef.weight,
      leftTrackSpeed: state.playerTank.destroyed ? 0 : state.playerTank.leftTrackSpeed,
      rightTrackSpeed: state.playerTank.destroyed ? 0 : state.playerTank.rightTrackSpeed,
      destroyed: state.playerTank.destroyed,
      viewMode,
    });

    // The breech closes on a fresh round as the reload completes. Magazine
    // and burst guns are left out: their clatter is part of the firing.
    if (!state.playerTank.destroyed && !playerDef.automaticMagazineSize && !playerDef.burstCount) {
      const reloadStartedAt = playerReloadStartedAt(state);
      if (reloadStartedAt > 0 && reloadStartedAt !== loading.current && Date.now() - reloadStartedAt < playerDef.reloadTime) {
        loading.current = reloadStartedAt;
      }
      if (loading.current !== null && Date.now() - loading.current >= playerDef.reloadTime) {
        loading.current = null;
        const turretTop = state.playerTank.position.clone();
        turretTop.y += playerDef.turretOffset[1] + 0.6;
        audioManager.playReload({ position: toAudioVec3(turretTop), caliber: playerDef.caliber });
      }
    }

    // Every other tank's engine, for the nearest few voices.
    audioManager.syncVehicles([...state.enemies, ...state.allies].map((tank) => {
      const def = getTankDef(tank.tankType);
      return {
        id: tank.id,
        position: toAudioVec3(tank.position),
        speed: tank.speed,
        maxSpeed: def.maxSpeed,
        turnRate: ((tank.leftTrackSpeed || 0) - (tank.rightTrackSpeed || 0)) / def.trackWidth,
        weight: def.weight,
        destroyed: tank.destroyed,
      };
    }));
  });

  return null;
}

function SpottingSystem() {
  const elapsedMs = useRef(Infinity);

  useFrame((_, delta) => {
    elapsedMs.current += delta * 1000;
    if (elapsedMs.current < GAME_CONFIG.ai.spottingIntervalMs) return;
    elapsedMs.current = 0;
    const state = useGameStore.getState();
    const now = Date.now();
    const playerSideVisible = collectVisibleTargetIds(
      [state.playerTank, ...state.allies],
      state.enemies,
      state.trees,
      state.buildings,
    );
    const enemySideVisible = collectVisibleTargetIds(
      state.enemies,
      [state.playerTank, ...state.allies],
      state.trees,
      state.buildings,
    );

    state.refreshSpotting('player', playerSideVisible, now);
    state.refreshSpotting('enemy', enemySideVisible, now);
  });

  return null;
}

function TrackRepairManager() {
  const updateTrackRepairs = useGameStore((state) => state.updateTrackRepairs);

  useFrame((_, delta) => {
    updateTrackRepairs(delta);
  });

  return null;
}

function PlayerController() {
  const { camera } = useThree();
  const updatePlayer = useGameStore((state) => state.updatePlayer);
  const input = useInput(fireTank);
  const previousViewMode = useRef<'third-person' | 'gunner'>(useGameStore.getState().viewMode);
  // Hull yaw rate actually applied last frame, so turn-rate limit and inertia act on real motion.
  const hullYawRate = useRef(0);
  // Smoothed height of the third-person orbit centre.
  const cameraAnchorY = useRef<number | null>(null);
  const [reducedMotion] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)'));
  // How long the gun has been laid on the held left-button aim and not moving.
  const gunSettledFor = useRef(0);
  const lastWallImpactAt = useRef(0);

  useFrame((state, frameDelta) => {
    // A long frame (tab switch, hitch) is simulated as a short one instead of teleporting the tank.
    const delta = Math.min(frameDelta, GAME_CONFIG.physics.maxFrameDelta);
    const player = useGameStore.getState().playerTank;
    if (player.destroyed) return;

    // Skip all tank physics in map mode — MapCameraController handles camera
    if (useGameStore.getState().isMapMode) return;

    const playerDef = getTankDef(player.tankType);

    // X brakes as in OpenPF: drive commands are dropped and the tracks slow four times as hard.
    const braking = !!input.keys.current['KeyX'];
    const throttle = braking ? 0 : (input.keys.current['KeyW'] ? 1 : 0) - (input.keys.current['KeyS'] ? 1 : 0);
    const steering = braking ? 0 : (input.keys.current['KeyA'] ? 1 : 0) - (input.keys.current['KeyD'] ? 1 : 0);
    const drive = GAME_CONFIG.tank.drive;
    const coast = playerDef.deceleration * drive.coastScale;
    const deceleration = braking ? coast * drive.brakeDecelerationScale : throttle === 0 ? coast : playerDef.deceleration;

    const trackDestroyed = player.trackDestroyed ?? { left: false, right: false };
    const gauge = playerDef.trackFootprint?.gauge ?? playerDef.trackWidth;
    let trackSpeeds;
    if (trackDestroyed.left || trackDestroyed.right) {
      // A thrown track leaves only the other one driving: the hull pivots about the dead side.
      const trackTargets = computeTrackTargets({
        throttle, steering,
        maxSpeed: playerDef.maxSpeed,
        maxReverseSpeed: playerDef.maxReverseSpeed,
        currentLeftTrackSpeed: player.leftTrackSpeed || 0,
        currentRightTrackSpeed: player.rightTrackSpeed || 0,
        trackDestroyed,
      });
      trackSpeeds = limitTrackYawRate(accelerateTrackSpeeds({
        currentLeft: trackDestroyed.left ? 0 : player.leftTrackSpeed,
        currentRight: trackDestroyed.right ? 0 : player.rightTrackSpeed,
        targetLeft: trackTargets.left,
        targetRight: trackTargets.right,
        acceleration: playerDef.acceleration,
        deceleration,
        delta,
      }), gauge, playerDef.turnRateLimit);
    } else {
      trackSpeeds = computeDriveTrackSpeeds({
        throttle, steering,
        maxSpeed: playerDef.maxSpeed,
        maxReverseSpeed: playerDef.maxReverseSpeed,
        acceleration: playerDef.acceleration,
        deceleration,
        trackWidth: gauge,
        turnRateLimit: playerDef.turnRateLimit,
        rotationalInertia: playerDef.rotationalInertia,
        currentLeft: player.leftTrackSpeed || 0,
        currentRight: player.rightTrackSpeed || 0,
        delta,
      });
    }

    let leftSpeed = trackSpeeds.left;
    let rightSpeed = trackSpeeds.right;

    // Calculate tank movement from track speeds
    const movement = computeTrackMovement(leftSpeed, rightSpeed, player.position, player.rotation, delta, gauge,
      playerDef.turnRateLimit, trackDestroyed.left && trackDestroyed.right ? 0 : hullYawRate.current, playerDef.rotationalInertia);
    let forwardSpeed = movement.forwardSpeed;
    const { rotationSpeed } = movement;
    hullYawRate.current = rotationSpeed;
    let newRot = movement.rotation;
    let newPos = movement.position;

    // Compensate camera yaw so hull rotation doesn't drag the viewpoint
    const rotDelta = newRot - player.rotation;
    input.cameraYaw.current -= rotDelta;

    // Tank-tank, building OBB, and forest collisions
    const allTanks = [player, ...useGameStore.getState().enemies, ...useGameStore.getState().allies];
    resolveTankCollision('player', newPos, allTanks);
    const buildingHit = resolveBuildingCollision(newPos, useGameStore.getState().buildings, newRot, playerDef);
    if (buildingHit.hit) {
      const response = dampVelocityOnBuildingHit(buildingHit, newRot, forwardSpeed, leftSpeed, rightSpeed, delta);
      forwardSpeed = response.forwardSpeed;
      leftSpeed = response.leftSpeed;
      rightSpeed = response.rightSpeed;
      const impactNow = performance.now();
      if (response.impactSpeed > 1.2 && impactNow - lastWallImpactAt.current > 280) {
        lastWallImpactAt.current = impactNow;
        if (response.impactSpeed > 1.8) {
          useGameStore.getState().triggerCameraShake(Math.min(0.32, response.impactSpeed * 0.032));
        }
        useGameStore.getState().spawnParticle(
          'building_scrape',
          new THREE.Vector3(buildingHit.contactX, getTerrainHeight(buildingHit.contactX, buildingHit.contactZ) + 1.15, buildingHit.contactZ),
          new THREE.Vector3(buildingHit.normalX, 0.35, buildingHit.normalZ),
          Math.min(1.25, 0.5 + response.impactSpeed * 0.08),
        );
      }
    }
    resolveForestCollision(newPos);

    // Snap to terrain after collision push-out so Y matches the resolved ground.
    newPos.y = getTerrainHeight(newPos.x, newPos.z);

    // Tree collision
    const treeResult = resolveTreeCollision(newPos, forwardSpeed, useGameStore.getState().trees);
    if (treeResult.knockedTreeIndex !== null) {
      const idx = treeResult.knockedTreeIndex;
      const tree = useGameStore.getState().trees[idx];
      const fallDir = Math.atan2(newPos.x - tree.position[0], newPos.z - tree.position[2]);
      useGameStore.getState().updateTree(idx, { fallen: true, fallDirection: fallDir, fallProgress: 0.01 });
      useGameStore.getState().spawnParticle('tree_hit', new THREE.Vector3(tree.position[0], tree.position[1] + 2, tree.position[2]), new THREE.Vector3(0, 1, 0));
    }
    const hedgeBreak = resolveHedgeCrush(newPos, forwardSpeed, newRot);
    if (hedgeBreak) {
      const dirSign = forwardSpeed >= 0 ? 1 : -1;
      const crushScale = Math.min(1.4, (0.85 + Math.abs(forwardSpeed) * 0.045) * hedgeBreak.scale);
      useGameStore.getState().spawnParticle(
        'hedge_crush',
        new THREE.Vector3(hedgeBreak.x, getTerrainHeight(hedgeBreak.x, hedgeBreak.z) + 1.1, hedgeBreak.z),
        new THREE.Vector3(Math.sin(newRot) * dirSign * 0.35, 1, Math.cos(newRot) * dirSign * 0.35),
        crushScale,
      );
    }

    const { ride, pitch, roll } = computeRide(player, playerDef, newPos, newRot, forwardSpeed, delta);

    // Engine Simulation
    const engine = computeEngineState(
      forwardSpeed, playerDef.maxSpeed,
      player.engineRPM || GAME_CONFIG.tank.idleRPM,
      throttle !== 0 || steering !== 0, delta
    );
    // Camera direction
    const camYawAbs = newRot + input.cameraYaw.current;
    const camPitch = input.cameraPitch.current;

    const lookDir = new THREE.Vector3(
      Math.sin(camYawAbs) * Math.cos(camPitch),
      Math.sin(camPitch),
      Math.cos(camYawAbs) * Math.cos(camPitch)
    ).normalize();

    const viewMode = useGameStore.getState().viewMode;
    const aimingFromThirdPerson = viewMode === 'third-person' && input.isAiming.current;
    const preservedTransitionTarget = viewMode === 'gunner' && previousViewMode.current === 'third-person'
      ? player.designatedAimTarget.clone()
      : null;
    // Follow the hull rigidly in plan but ease the height, so suspension bounce and
    // terrain snapping do not shake the whole view; never let the orbit dip into the ground.
    const anchorTargetY = newPos.y + GAME_CONFIG.camera.heightOffset;
    if (cameraAnchorY.current === null || Math.abs(anchorTargetY - cameraAnchorY.current) > 8) {
      cameraAnchorY.current = anchorTargetY;
    } else {
      cameraAnchorY.current += (anchorTargetY - cameraAnchorY.current) * (1 - Math.exp(-delta / GAME_CONFIG.camera.heightSmoothing));
    }
    const cameraTargetPos = new THREE.Vector3(newPos.x, cameraAnchorY.current, newPos.z);
    const cameraPos = cameraTargetPos.clone().sub(lookDir.clone().multiplyScalar(GAME_CONFIG.camera.distance));
    cameraPos.y = Math.max(cameraPos.y, getTerrainHeight(cameraPos.x, cameraPos.z) + GAME_CONFIG.camera.groundClearance);
    const thirdPersonDesignatedTarget = viewMode === 'third-person'
      ? resolveDesignatedAimTarget(cameraPos, lookDir, 2000, 'player')
      : null;
    const designatedTargetForAiming = aimingFromThirdPerson
      ? thirdPersonDesignatedTarget?.point ?? null
      : preservedTransitionTarget;
    const currentAimOriginWorld = computeAimGunPivotWorld({
      position: newPos,
      rotation: newRot,
      pitch,
      roll,
      turretRotation: player.turretRotation,
      turretSwayOffset: 0,
      tankType: player.tankType,
    });

    // Turret aiming
    const ammoStats = playerDef.weapons[useGameStore.getState().ammoType]!;
    const now = performance.now();
    const aiming = computeTurretAiming({
      currentTurretRot: player.turretRotation,
      currentSightPitch: player.sightPitch,
      currentGunElev: player.gunElevation,
      cameraYaw: input.cameraYaw.current,
      cameraPitch: input.cameraPitch.current,
      hullRotation: newRot,
      hullPitch: pitch,
      hullRoll: roll,
      isAiming: input.isAiming.current,
      arrowKeys: {
        left: input.keys.current['ArrowLeft'] ? (now - input.arrowKeyPressStartedAt.current.left) / 1000 : 0,
        right: input.keys.current['ArrowRight'] ? (now - input.arrowKeyPressStartedAt.current.right) / 1000 : 0,
        up: input.keys.current['ArrowUp'] ? (now - input.arrowKeyPressStartedAt.current.up) / 1000 : 0,
        down: input.keys.current['ArrowDown'] ? (now - input.arrowKeyPressStartedAt.current.down) / 1000 : 0,
      },
      calibrationDistance: useGameStore.getState().calibrationDistance,
      ammoVelocity: ammoStats.velocity,
      turretSpeed: playerDef.turretSpeed,
      traverseLimit: playerDef.traverseLimit,
      gunSpeed: playerDef.gunSpeed,
      minGunElevation: playerDef.minGunElevation,
      maxGunElevation: playerDef.maxGunElevation,
      designatedTarget: designatedTargetForAiming,
      aimOriginWorld: designatedTargetForAiming ? currentAimOriginWorld : undefined,
      delta,
    });

    // OpenPF: a gun laid from the external view on the held left-button aim opens the gunner
    // sight, here only once the gun has come to rest on the target rather than the moment it is close.
    const gunRate = delta > 0
      ? (Math.abs(Math.atan2(Math.sin(aiming.turretRotation - player.turretRotation), Math.cos(aiming.turretRotation - player.turretRotation)))
        + Math.abs(aiming.sightPitch - player.sightPitch)) / delta
      : 0;
    const gunLaidAndStill = aimingFromThirdPerson && input.aimButtons.current.has(0)
      && aiming.aimError !== null && aiming.aimError < GUN_LAID_TOLERANCE && gunRate < GUN_STILL_RATE;
    gunSettledFor.current = gunLaidAndStill ? gunSettledFor.current + delta : 0;
    if (gunSettledFor.current >= GUN_SETTLE_TIME) {
      gunSettledFor.current = 0;
      useGameStore.getState().toggleViewMode();
    }

    // Gun sway
    const { turretSwayOffset, gunSwayOffset } = updateGunSway(input.swayState.current, {
      forwardSpeed, rotationSpeed, maxSpeed: playerDef.maxSpeed,
      pitch, roll,
      prevPitch: input.swayPrev.current.pitch,
      prevRoll: input.swayPrev.current.roll,
      prevForwardSpeed: input.swayPrev.current.forwardSpeed,
      prevRotationSpeed: input.swayPrev.current.rotationSpeed,
      time: state.clock.getElapsedTime(), delta,
    });
    input.swayPrev.current = { pitch, roll, forwardSpeed, rotationSpeed };

    // Compute gun sight aim point
    const aimResult = computeAimPoint({
      position: newPos,
      rotation: newRot,
      pitch, roll,
      turretRotation: aiming.turretRotation,
      sightPitch: aiming.sightPitch,
      turretSwayOffset,
      gunSwayOffset,
      tankType: useGameStore.getState().playerTank.tankType,
    });

    // Without the left button held the gunner's mouse look is not driving anything, so keep the
    // free-look direction on the sight line. Otherwise it drifts unseen, and the next
    // left-button aim or return to third-person swings to wherever it ended up.
    if (viewMode === 'gunner' && !input.isAiming.current) {
      const sightDir = computeAimPoint({
        position: newPos,
        rotation: newRot,
        pitch, roll,
        turretRotation: aiming.turretRotation,
        sightPitch: aiming.sightPitch,
        turretSwayOffset: 0,
        gunSwayOffset: 0,
        tankType: player.tankType,
      }).aimDir;
      input.cameraYaw.current = Math.atan2(sightDir.x, sightDir.z) - newRot;
      input.cameraPitch.current = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(sightDir.y, -1, 1)), -Math.PI / 4, Math.PI / 4);
    }

    // Camera shake decay
    useGameStore.getState().decayCameraShake(delta);

    const actualGunAimTarget = resolveDesignatedAimTarget(
      aimResult.aimGunPivotWorld,
      aimResult.aimDir,
      2000,
      'player',
    ).point;

    const hasManualGunnerAim = input.keys.current['ArrowLeft']
      || input.keys.current['ArrowRight']
      || input.keys.current['ArrowUp']
      || input.keys.current['ArrowDown'];

    let designatedAimTarget = thirdPersonDesignatedTarget?.point ?? player.designatedAimTarget;
    if (viewMode === 'gunner') {
      designatedAimTarget = hasManualGunnerAim
        ? actualGunAimTarget
        : (preservedTransitionTarget ?? player.designatedAimTarget);
    }

    // Camera placement
    const shakeIntensity = useGameStore.getState().cameraShake;
    updateCamera({
      camera, viewMode,
      thirdPersonPosition: cameraPos,
      lookDir,
      aimGunPivotWorld: aimResult.aimGunPivotWorld,
      aimDir: aimResult.aimDir,
      designatedAimTarget,
      gunnerAimTarget: actualGunAimTarget,
      shakeIntensity,
      shotKick: reducedMotion.matches ? 0 : shotKick(Date.now() - player.lastFireTime, playerDef.caliber / 75),
      gunnerZoom: useGameStore.getState().gunnerZoom,
      smoothZoom: previousViewMode.current === 'gunner',
      delta,
    });

    // Update direction indicator with actual camera yaw
    const actualCamYaw = viewMode === 'gunner'
      ? Math.atan2(aimResult.aimDir.x, aimResult.aimDir.z)
      : camYawAbs;
    useGameStore.getState().setCameraYawAbs(actualCamYaw);

    // Update burst fire (autocannon)
    updatePlayerBurst();

    if (input.keys.current['Space']) {
      fireTank();
    }

    updatePlayer({
      ride,
      position: newPos,
      rotation: newRot,
      pitch,
      roll,
      turretRotation: aiming.turretRotation,
      sightPitch: aiming.sightPitch,
      gunElevation: aiming.gunElevation,
      turretSwayOffset,
      gunSwayOffset,
      gunSightAimPoint: actualGunAimTarget,
      aimDir: aimResult.aimDir,
      aimGunPivotWorld: aimResult.aimGunPivotWorld,
      designatedAimTarget,
      speed: forwardSpeed,
      leftTrackSpeed: leftSpeed,
      rightTrackSpeed: rightSpeed,
      engineRPM: engine.rpm,
      gear: engine.gear,
    });

    previousViewMode.current = viewMode;
  });

  return null;
}

/**
 * The tanks, kept mounted for the whole battle. Map mode hides them with one
 * group instead of unmounting them, which rebuilt every tank's merged meshes
 * each time the map closed. The tank components are memoised so the toggle
 * does not re-render their hundreds of parts either.
 */
function BattleTanks() {
  // Mount one tank of each look first. The rest then share its batches
  // instead of rendering hundreds of parts each, in the same paint.
  const [leaders, setLeaders] = useState<Set<string> | null>(() => {
    const { playerTank, enemies, allies } = useGameStore.getState();
    return firstOfEachLook([playerTank, ...enemies, ...allies]);
  });
  useLayoutEffect(() => setLeaders(null), []);
  const mounted = (id: string) => !leaders || leaders.has(id);
  const enemyIds = useGameStore(useShallow((state) => state.enemies.map(e => e.id))).filter(mounted);
  const allyIds = useGameStore(useShallow((state) => state.allies.map(a => a.id))).filter(mounted);
  const isMapMode = useGameStore((state) => state.isMapMode);
  // The aim marker floats above the whole HUD; the after-action report must not sit under it.
  const battleOver = useGameStore((state) => state.battleStats.outcome !== null);
  const viewMode = useGameStore((state) => state.viewMode);
  return (
    <>
      <group visible={!isMapMode}>
        <PlayerTank visible={viewMode !== 'gunner'} />
        {enemyIds.map((id) => (
          <EnemyTank key={id} id={id} />
        ))}
        {allyIds.map((id) => (
          <AllyTank key={id} id={id} />
        ))}
      </group>
      {!isMapMode && !battleOver && <GunAimPoint />}
    </>
  );
}

/** Symbols, orders and grid of the tactical map (M). */
function TacticalMapLayer() {
  const spottedEnemyIds = useGameStore(useShallow((state) => state.enemies
    .filter((enemy) => state.playerSideSpotting[enemy.id]?.spotted)
    .map((enemy) => enemy.id)));
  const allyIds = useGameStore(useShallow((state) => state.allies.map(a => a.id)));
  const isMapMode = useGameStore((state) => state.isMapMode);
  return (
    <>
      <BattleMapGrid active={isMapMode} />
      {isMapMode && (
        <>
          <MapMarker id="player" isPlayer />
          {spottedEnemyIds.map((id) => (
            <MapMarker key={id} id={id} />
          ))}
          {allyIds.map((id) => (
            <MapMarker key={id} id={id} isAlly />
          ))}
          <WaypointMarkers />
          <MapCameraController />
        </>
      )}
    </>
  );
}

// Each reads map mode itself, so toggling the map re-renders only these,
// not the whole scene.
function SceneLighting() {
  return <BattlefieldLighting mapMode={useGameStore((state) => state.isMapMode)} />;
}

function SceneTerrain() {
  return <Terrain groundCover={useGameStore((state) => state.isMapMode) ? 'hidden' : 'shown'} />;
}

interface SceneProps {
  active: boolean;
  onPrepared: () => void;
}

function ScenePostProcessing(details: { ambientOcclusion: boolean; finishing: boolean }) {
  return <BattlefieldPostProcessing mapMode={useGameStore((state) => state.isMapMode)} {...details} />;
}

const LAND_STAGES = 4;
const DETAIL_STAGES = 4;

/**
 * Built one part per idle frame while the player is planning, so the page
 * stays responsive and each part's programs link while React builds the
 * next. A new map clears the land and starts again. Deploying at any point
 * mounts whatever is missing without further pauses.
 *
 * The land and the vehicles come first. The details are what a battle can
 * open without: they follow during planning or, if the player deployed at
 * once, after the battle has drawn. Finished during planning, they end with
 * a few hidden frames that upload the scene and exercise every pass.
 */
function Battlefield({ active, onPrepared, start }: SceneProps & { start: (running: boolean) => void }) {
  const { gl, scene, advance } = useThree();
  const world = useGameStore((state) => state.roadNetwork);
  const ready = useGameStore((state) => state.battleReady);
  const planning = useGameStore((state) => state.gameScreen === 'oob-editor' || state.gameScreen === 'tank-select');
  const land = useIdleStages(LAND_STAGES, planning, world, active);
  // From here on the vehicles and effects have a landscape to join.
  const [prepared, setPrepared] = useState(false);
  useLayoutEffect(() => {
    if (active && prepared) start(true);
    else if (land === LAND_STAGES) setPrepared(true);
  }, [land, active, prepared, start]);
  // The tank preview opens a WebGL context of its own, which waits for
  // whatever the driver still has queued.
  useEffect(() => {
    if (prepared && !active) return onProgramsLinked(gl, onPrepared);
  }, [gl, active, prepared, onPrepared]);

  const [tanksReady, setTanksReady] = useState(false);
  const details = useIdleStages(DETAIL_STAGES, active ? ready : planning && land === LAND_STAGES && tanksReady, world);
  const parked = useRef<THREE.Group>(null);
  const rehearse = planning && details === DETAIL_STAGES;
  useEffect(() => {
    if (!rehearse) return;
    let stop: (() => void) | undefined;
    const cancel = onProgramsLinked(gl, () => {
      stop = rehearseDraws(scene, () => {
        const tanks = parked.current!;
        tanks.visible = true;
        advance(0);
        tanks.visible = false;
      });
    });
    return () => {
      cancel();
      stop?.();
    };
  }, [rehearse, gl, scene, advance]);

  return (
    <>
      <SceneLighting />
      <FlashLights />
      {land >= 1 && <Linked><SceneTerrain /></Linked>}
      {land >= 2 && <Linked><Buildings /></Linked>}
      {land >= 3 && <Linked><Trees /></Linked>}
      {land >= 4 && (
        <Linked>
          <ForestScreen />
          <WorldDressing />
        </Linked>
      )}
      {prepared && (
        <>
          <Linked>
            {/* Nothing moves or fires before the battle; until then these only link. */}
            <ProjectileManager />
            <TrackMarks />
            <ImpactDecals />
            <Particles />
          </Linked>
          <ScenePostProcessing ambientOcclusion={details >= 2} finishing={details >= 3} />
          {!(active && ready) && <TankRehearsal group={parked} enabled={planning} onReady={setTanksReady} />}
        </>
      )}
      {active && prepared && (
        <>
          <TrackRepairManager />
          <PlayerController />
          <SpottingSystem />
          <AudioSync />
          <Linked>
            <BattleTanks />
            <TacticalMapLayer />
          </Linked>
          <BurningWrecks />
          <EnemyAI />
          <AllyAI />
          <IndependentAllyAI />
          <BattleReadySignal />
        </>
      )}
      {details >= 1 && <Linked><Understory /></Linked>}
      {details >= 4 && <DeferredLayer><HorizonSkirt /></DeferredLayer>}
    </>
  );
}

export function GameScene({ active, onPrepared }: SceneProps) {
  // Changing the Canvas loop before its children commit would render the
  // planning scene and synchronously wait on the landscape's shaders.
  const [running, setRunning] = useState(false);
  return (
    <div className="battlefield-canvas">
      <Canvas
        frameloop={running ? 'always' : 'never'}
        shadows="percentage"
        dpr={[1, 1.5]}
        camera={{ position: [0, 5, -10], fov: 60, near: 0.08, far: 3600 }}
        gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
        onCreated={({ gl }) => {
          gl.outputColorSpace = THREE.SRGBColorSpace;
          gl.toneMapping = THREE.ACESFilmicToneMapping;
          gl.toneMappingExposure = BATTLEFIELD_EXPOSURE;
          gl.shadowMap.type = THREE.PCFShadowMap;
        }}
      >
        <Suspense fallback={null}>
          <Battlefield active={active} onPrepared={onPrepared} start={setRunning} />
        </Suspense>
      </Canvas>
    </div>
  );
}
