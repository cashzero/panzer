import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useThree } from '@react-three/fiber';
import type * as THREE from 'three';
import { linkPrograms, onProgramsLinked } from './programLinks';

/** Keep the previous LOD on screen while new programs link. Unlike
 * compileAsync's material polling, the frame check can be cancelled when
 * a different map replaces a material or the whole layer is unmounted. */
export function DeferredLayer({ children, fallback }: { children?: ReactNode; fallback?: ReactNode }) {
  const { gl, scene, camera } = useThree();
  const layer = useRef<THREE.Group>(null!);
  const [ready, setReady] = useState(false);
  const available = !!children;
  useEffect(() => {
    if (!available) return;
    // Wait for the commit to survive effect cleanup before submitting links.
    let cancel: () => void;
    const frame = requestAnimationFrame(() => {
      linkPrograms(gl, layer.current, camera, scene);
      cancel = onProgramsLinked(gl, () => setReady(true));
    });
    return () => {
      cancelAnimationFrame(frame);
      cancel?.();
    };
  }, [gl, scene, camera, available]);

  return (
    <>
      {!ready && fallback}
      <group ref={layer} visible={ready}>{children}</group>
    </>
  );
}
