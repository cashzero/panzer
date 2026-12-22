import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useThree } from '@react-three/fiber';
import type * as THREE from 'three';
import { idleFrame } from './idleFrame';
import { linkPrograms } from './programLinks';

/**
 * Submits the programs its children need as soon as they are in the scene.
 * They link in the background while the next part of the battlefield is
 * built. Mount it after the lights: every lit program depends on them.
 */
export function Linked({ children }: { children: ReactNode }) {
  const { gl, scene, camera } = useThree();
  const group = useRef<THREE.Group>(null!);
  useLayoutEffect(() => { linkPrograms(gl, group.current, camera, scene); }, [gl, scene, camera]);
  return <group ref={group} userData={PART}>{children}</group>;
}

const PART = { rehearsed: true };

/**
 * Draw a hidden frame for each `Linked` part of the scene, one per idle
 * frame. The first draw with a program makes the driver finish it for that
 * vertex layout, and uploads the buffers and textures it reads. All of it in
 * one frame stalls the page for half a second. The first frame has no parts,
 * only the sky, its environment map and the post-processing. Every frame
 * leaves the scene as it found it, so the sequence can be cancelled at any
 * point.
 */
export function rehearseDraws(scene: THREE.Scene, draw: () => void) {
  const parts: THREE.Object3D[] = [];
  scene.traverse((object) => { if (object.userData === PART) parts.push(object); });
  let cancel: () => void;
  const next = (index: number) => {
    cancel = idleFrame(() => {
      const shown = parts.map((part) => part.visible);
      parts.forEach((part, i) => { part.visible = i === index; });
      try {
        draw();
      } finally {
        parts.forEach((part, i) => { part.visible = shown[i]; });
      }
      if (index + 1 < parts.length) next(index + 1);
    });
  };
  next(-1);
  return () => cancel();
}
