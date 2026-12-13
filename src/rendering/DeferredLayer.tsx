import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useThree } from '@react-three/fiber';
import * as THREE from 'three';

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
    const context = gl.getContext();
    const parallel = context.getExtension('KHR_parallel_shader_compile');
    // Wait for the commit to survive effect cleanup before submitting links.
    let frame = requestAnimationFrame(() => {
      const previous = gl.getRenderTarget();
      const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
      try {
        // Match the composer's linear target, even when no frame is running.
        gl.setRenderTarget(target);
        gl.compile(layer.current, camera, scene);
      } finally {
        gl.setRenderTarget(previous);
        target.dispose();
      }
      const pending = new Set(gl.info.programs);
      const check = () => {
        if (parallel && !context.isContextLost()) {
          for (const entry of pending) {
            if (!entry.program || context.getProgramParameter(entry.program as WebGLProgram, parallel.COMPLETION_STATUS_KHR)) {
              pending.delete(entry);
            }
          }
          if (pending.size) {
            frame = requestAnimationFrame(check);
            return;
          }
        }
        setReady(true);
      };
      frame = requestAnimationFrame(check);
    });
    return () => cancelAnimationFrame(frame);
  }, [gl, scene, camera, available]);

  return (
    <>
      {!ready && fallback}
      <group ref={layer} visible={ready}>{children}</group>
    </>
  );
}
