import { useEffect, useLayoutEffect, useState } from 'react';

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

/** Advance only while this queue can run. A pause keeps completed work; a
 * new `subject` starts over, in the very render that brings it. `rush` stops
 * waiting for idle time but still commits stage by stage, so the programs of
 * one stage link while the next is being built. */
export function useIdleStages(count: number, enabled: boolean, subject?: unknown, rush = false) {
  const [done, setDone] = useState({ stage: 0, subject });
  const stage = Object.is(done.subject, subject) ? done.stage : 0;
  useLayoutEffect(() => {
    if (rush && stage < count) setDone({ stage: stage + 1, subject });
  }, [stage, count, rush, subject]);
  useEffect(() => {
    if (enabled && !rush && stage < count) return idleFrame(() => setDone({ stage: stage + 1, subject }));
  }, [stage, count, enabled, rush, subject]);
  return stage;
}
