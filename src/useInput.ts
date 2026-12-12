import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { useGameStore, GUNNER_ZOOM_LEVELS } from './store';
import { GAME_CONFIG } from './config';
import { type SwayState } from './tankPhysics';

export interface InputRefs {
  keys: React.MutableRefObject<{ [key: string]: boolean }>;
  arrowKeyPressStartedAt: React.MutableRefObject<{ left: number; right: number; up: number; down: number }>;
  cameraYaw: React.MutableRefObject<number>;
  cameraPitch: React.MutableRefObject<number>;
  isAiming: React.MutableRefObject<boolean>;
  aimButtons: React.MutableRefObject<Set<number>>;
  swayPrev: React.MutableRefObject<{ pitch: number; roll: number; forwardSpeed: number; rotationSpeed: number }>;
  swayState: React.MutableRefObject<SwayState>;
}

export function useInput(onFire: () => void): InputRefs {
  const ammoType = useGameStore((state) => state.ammoType);
  const toggleAmmo = useGameStore((state) => state.toggleAmmo);
  const toggleViewMode = useGameStore((state) => state.toggleViewMode);
  const toggleMapMode = useGameStore((state) => state.toggleMapMode);
  const setCalibrationDistance = useGameStore((state) => state.setCalibrationDistance);

  const keys = useRef<{ [key: string]: boolean }>({});
  const arrowKeyPressStartedAt = useRef({ left: 0, right: 0, up: 0, down: 0 });
  const cameraYaw = useRef(0);
  const cameraPitch = useRef(0);
  const isAiming = useRef(false);
  // Mouse buttons currently holding the aim (left and/or right).
  const aimButtons = useRef(new Set<number>());
  const swayPrev = useRef({ pitch: 0, roll: 0, forwardSpeed: 0, rotationSpeed: 0 });
  const swayState = useRef<SwayState>({
    turretCurrent: 0, turretVelocity: 0,
    gunCurrent: 0, gunVelocity: 0,
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const wasPressed = !!keys.current[e.code];
      keys.current[e.code] = true;
      const store = useGameStore.getState();
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
        if (!wasPressed) {
          const now = performance.now();
          if (e.code === 'ArrowLeft') arrowKeyPressStartedAt.current.left = now;
          if (e.code === 'ArrowRight') arrowKeyPressStartedAt.current.right = now;
          if (e.code === 'ArrowUp') arrowKeyPressStartedAt.current.up = now;
          if (e.code === 'ArrowDown') arrowKeyPressStartedAt.current.down = now;
        }
      }
      if (e.code === 'Space') {
        e.preventDefault();
        onFire();
      }
      // V, or F as in OpenPF: gunner sight on / off.
      if (e.code === 'KeyV' || e.code === 'KeyF') toggleViewMode();
      if (e.code === 'KeyM') {
        const wasMapMode = store.isMapMode;
        toggleMapMode();
        if (!wasMapMode) {
          document.exitPointerLock();
        } else {
          document.body.requestPointerLock().catch(() => {});
        }
      }
      if (e.code === 'PageUp') {
        const currentDist = store.calibrationDistance;
        setCalibrationDistance(Math.min(currentDist + 100, 2000));
      }
      if (e.code === 'PageDown') {
        const currentDist = store.calibrationDistance;
        setCalibrationDistance(Math.max(currentDist - 100, 0));
      }
      if (store.viewMode === 'gunner') {
        if (e.code === 'Equal' || e.code === 'NumpadAdd') {
          e.preventDefault();
          store.zoomGunnerIn();
        }
        if (e.code === 'Minus' || e.code === 'NumpadSubtract') {
          e.preventDefault();
          store.zoomGunnerOut();
        }
      }
      if (e.code === 'KeyR') toggleAmmo();
    };
    const handleKeyUp = (e: KeyboardEvent) => {
      keys.current[e.code] = false;
      if (e.code === 'ArrowLeft') arrowKeyPressStartedAt.current.left = 0;
      if (e.code === 'ArrowRight') arrowKeyPressStartedAt.current.right = 0;
      if (e.code === 'ArrowUp') arrowKeyPressStartedAt.current.up = 0;
      if (e.code === 'ArrowDown') arrowKeyPressStartedAt.current.down = 0;
    };
    const handleBlur = () => {
      keys.current = {};
      arrowKeyPressStartedAt.current = { left: 0, right: 0, up: 0, down: 0 };
      isAiming.current = false;
      aimButtons.current.clear();
    };
    const handleMouseMove = (e: MouseEvent) => {
      if (document.pointerLockElement === document.body) {
        const viewMode = useGameStore.getState().viewMode;
        const gunnerZoom = useGameStore.getState().gunnerZoom;
        const zoomFov = GUNNER_ZOOM_LEVELS[gunnerZoom] ?? 20;
        // Scale sensitivity with FOV so higher zoom = slower camera
        const sensitivity = viewMode === 'gunner' ? 0.001 * (zoomFov / 20) : 0.003;
        cameraYaw.current -= e.movementX * sensitivity;
        cameraPitch.current -= e.movementY * sensitivity;
        cameraPitch.current = THREE.MathUtils.clamp(cameraPitch.current, -Math.PI / 4, Math.PI / 4);
      }
    };
    const handleMouseDown = (e: MouseEvent) => {
      // Map mode has its own mouse handling; once the battle is over the
      // mouse belongs to the after-action report.
      const store = useGameStore.getState();
      if (store.isMapMode || store.battleStats.outcome) return;
      if (document.pointerLockElement !== document.body) {
        document.body.requestPointerLock().catch(() => {});
      }
      // The left button works like OpenPF's Circle: held in third-person it lays the gun on the
      // view and opens the gunner sight once the gun is on (GameScene); a fresh click in the sight fires.
      // The right button only aims.
      if (e.button === 0 || e.button === 2) {
        if (e.button === 0 && store.viewMode === 'gunner') onFire();
        aimButtons.current.add(e.button);
        isAiming.current = true;
      } else if (e.button === 1) {
        e.preventDefault();
        toggleViewMode();
      }
    };
    const handleMouseUp = (e: MouseEvent) => {
      if (useGameStore.getState().isMapMode) return;
      aimButtons.current.delete(e.button);
      isAiming.current = aimButtons.current.size > 0;
    };
    const handleWheel = (e: WheelEvent) => {
      if (useGameStore.getState().isMapMode) return;
      if (useGameStore.getState().viewMode === 'gunner') {
        e.preventDefault();
        // Scroll = zoom, PageUp/PageDown = calibration distance
        if (e.deltaY > 0) {
          useGameStore.getState().zoomGunnerOut();
        } else {
          useGameStore.getState().zoomGunnerIn();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mousedown', handleMouseDown);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('wheel', handleWheel, { passive: false });
    window.addEventListener('blur', handleBlur);
    window.addEventListener('contextmenu', e => e.preventDefault());

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mousedown', handleMouseDown);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('wheel', handleWheel);
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('contextmenu', e => e.preventDefault());
    };
  }, [ammoType, toggleAmmo]);

  return { keys, arrowKeyPressStartedAt, cameraYaw, cameraPitch, isAiming, aimButtons, swayPrev, swayState };
}
