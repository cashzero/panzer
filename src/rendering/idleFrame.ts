import { useEffect, useState } from 'react';

/** Yield a paint between chunks, even on browsers without idle callbacks. */
export function idleFrame(work: () => void) {
  let idle: number | undefined;
  const frame = requestAnimationFrame(() => {
    if (window.requestIdleCallback) {
      idle = window.requestIdleCallback(work, { timeout: 250 });
    } else {
      work();
    }
  });
  return () => {
    cancelAnimationFrame(frame);
    if (idle !== undefined) window.cancelIdleCallback(idle);
  };
}

/** Advance only while this queue can run. A pause keeps completed work. */
export function useIdleStages(count: number, enabled: boolean) {
  const [stage, setStage] = useState(0);
  useEffect(() => {
    if (enabled && stage < count) return idleFrame(() => setStage(stage + 1));
  }, [stage, count, enabled]);
  return stage;
}
