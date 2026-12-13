import * as THREE from 'three';
import type { PolyhedronNode } from './types';

export interface TrackFinish {
  readonly steel: string;
  readonly wear: string;
  readonly rubber: string;
  readonly dust: string;
}

/** Keyed by `meta.nationality`. German belts are bare steel without
 * rubber pads, so their road edges polish brighter than the US ones. */
const finishes: Readonly<Record<string, TrackFinish | undefined>> = {
  USA: {steel: '#35342e', wear: '#77746a', rubber: '#1c1c19', dust: '#67563f'},
  Germany: {steel: '#34322e', wear: '#85827a', rubber: '#191917', dust: '#5e5749'},
};

/** Static and moving shoes share a palette. Damage overrides the finish. */
export function trackAppearance(nationality: string, fallback = '#4b4d46', damageColor?: string) {
  const trackFinish = damageColor ? undefined : finishes[nationality];
  const trackMat = new THREE.MeshStandardMaterial({
    color: damageColor ?? trackFinish?.steel ?? fallback, roughness: 0.84, metalness: 0.42,
  });
  return {trackMat, trackFinish};
}

// The authored batches use eight corners per link. Corners 0/1 and 4/5
// face the road, 2/3 and 6/7 point into the belt. Tint the narrow leading
// edge and leave dust in the recesses. Vary each link deterministically.
export function shoeColors(node: PolyhedronNode, finish: TrackFinish) {
  const steel = new THREE.Color(finish.steel), wear = new THREE.Color(finish.wear);
  const dust = new THREE.Color(finish.dust), color = new THREE.Color();
  const colors = new Float32Array(node.faces.length * 9);
  let offset = 0;
  for (const face of node.faces) {
    const edge = face.every(i => i % 4 === 1 || i % 4 === 2);
    const link = Math.floor(face[0] / 8);
    const dirt = 0.24 + 0.12 * Math.sin(link * 2.6);
    for (const i of face) {
      const outside = i % 4 < 2;
      color.copy(steel).lerp(dust, outside ? dirt * 0.35 : dirt);
      if (edge || (outside && i % 4 === 1)) color.lerp(wear, edge ? 0.78 : 0.21);
      color.multiplyScalar(0.95 + 0.14 * Math.sin(link * 0.73)).toArray(colors, offset);
      offset += 3;
    }
  }
  return new THREE.BufferAttribute(colors, 3);
}
