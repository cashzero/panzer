import * as THREE from 'three';
import type { Vec3 } from './types';

const CREASE_DOT = Math.cos(0.35);
const EPS = 0.00001;
// Corners closer than a centimetre share a normal unless a crease parts them.
const CELL = (1 + 1e-10) * 100;
const SPAN = 2 ** 17;

/** Average the face normals round each corner, except across a crease. */
function creaseNormals(geometry: THREE.BufferGeometry) {
  const p = geometry.attributes.position.array;
  const count = geometry.attributes.position.count;
  const faces = new Float64Array(count);
  const corners = new Map<number, number[]>();
  const around: number[][] = [];
  const cell = (value: number) => ~~(value * CELL) + SPAN / 2;
  for (let i = 0; i < count; i += 3) {
    const at = i * 3;
    const cx = p[at + 6] - p[at + 3], cy = p[at + 7] - p[at + 4], cz = p[at + 8] - p[at + 5];
    const ax = p[at] - p[at + 3], ay = p[at + 1] - p[at + 4], az = p[at + 2] - p[at + 5];
    const x = cy * az - cz * ay, y = cz * ax - cx * az, z = cx * ay - cy * ax;
    const length = Math.sqrt(x * x + y * y + z * z) || 1;
    faces[i] = x / length; faces[i + 1] = y / length; faces[i + 2] = z / length;
    for (let n = 0; n < 3; n++) {
      const v = at + n * 3;
      const key = (cell(p[v]) * SPAN + cell(p[v + 1])) * SPAN + cell(p[v + 2]);
      let faceList = corners.get(key);
      if (!faceList) corners.set(key, faceList = []);
      faceList.push(i);
      around.push(faceList);
    }
  }
  const normals = new Float32Array(count * 3);
  for (let v = 0; v < count; v++) {
    const face = v - v % 3;
    let x = 0, y = 0, z = 0;
    for (const other of around[v]) {
      if (faces[face] * faces[other] + faces[face + 1] * faces[other + 1] + faces[face + 2] * faces[other + 2] <= CREASE_DOT) continue;
      x += faces[other]; y += faces[other + 1]; z += faces[other + 2];
    }
    const length = Math.sqrt(x * x + y * y + z * z) || 1;
    normals[v * 3] = x / length; normals[v * 3 + 1] = y / length; normals[v * 3 + 2] = z / length;
  }
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
}

const plates = new Map<string, THREE.BufferGeometry>();

/**
 * A box with softened edges, shaped like drei's RoundedBox (smoothness 1,
 * one bevel segment, crease angle 0.35). A tank is built from one to two
 * hundred of them, but most repeat a few dozen sizes across mirrored sides,
 * wheel stations and vehicles of the same family, so each size is built once.
 * The geometry is shared: do not modify it.
 */
export function roundedPlate([width, height, depth]: Vec3, edge: number) {
  const key = `${width},${height},${depth},${edge}`;
  let geometry = plates.get(key);
  if (geometry) return geometry;
  const shape = new THREE.Shape();
  const radius = edge - EPS;
  shape.absarc(EPS, EPS, EPS, -Math.PI / 2, -Math.PI, true);
  shape.absarc(EPS, height - radius * 2, EPS, Math.PI, Math.PI / 2, true);
  shape.absarc(width - radius * 2, height - radius * 2, EPS, Math.PI / 2, 0, true);
  shape.absarc(width - radius * 2, EPS, EPS, 0, -Math.PI / 2, true);
  geometry = new THREE.ExtrudeGeometry(shape, {
    depth: depth - edge * 2, bevelEnabled: true, bevelSegments: 2, steps: 1,
    bevelSize: edge - EPS, bevelThickness: edge, curveSegments: 1,
  });
  geometry.center();
  creaseNormals(geometry);
  plates.set(key, geometry);
  return geometry;
}
