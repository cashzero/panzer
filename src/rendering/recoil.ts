// Render-only offsets. Sample elapsed time directly so a skipped frame cannot
// delay the return to rest or leave the next shot starting from a tilted hull.
const REST = { pitch: 0, roll: 0, heave: 0, barrel: 0 };

function smooth(t: number) {
  return t * t * (3 - 2 * t);
}

// One quick lean, a smaller rebound, then a smooth stop.
function settle(t: number) {
  if (t <= 0 || t >= 1) return 0;
  return 2.1 * Math.sin(3 * Math.PI * t) * Math.exp(-5 * t) * (1 - smooth(t));
}

export function sampleRecoil(ageMs: number, turretYaw: number, scale: number) {
  if (ageMs <= 0 || ageMs >= 600 || scale === 0) return REST;
  const lean = settle(ageMs / 600) * scale;
  // In hull space +Z is forward. Pitch for a forward shot becomes roll as
  // the turret turns. The tracks remain on the terrain transform throughout.
  const travel = ageMs < 65
    ? 1 - (1 - ageMs / 65) ** 3
    : 1 - smooth(Math.min(1, (ageMs - 65) / 395));
  return {
    pitch: -0.014 * lean * Math.cos(turretYaw),
    roll: 0.016 * lean * Math.sin(turretYaw),
    heave: -0.009 * lean,
    barrel: -0.34 * travel * scale,
  };
}

// A fraction of the half-height of the image, independent of sight zoom.
export function shotKick(ageMs: number, scale: number) {
  return 0.009 * scale * settle(ageMs / 280);
}
