import * as THREE from 'three';

export interface MergeEntry {
  geometry: THREE.BufferGeometry;
  /** Transform from the geometry's local space into the merged space. */
  matrix: THREE.Matrix4;
  /** Optional per-entry colour baked into a `color` vertex attribute. */
  color?: THREE.Color;
  vertexColors?: boolean;
}

const _normalMatrix = new THREE.Matrix3();

/**
 * Bake entries into one indexed geometry with position / normal / uv (+ color).
 * Missing uvs are zero-filled so heterogeneous primitives can share a batch.
 * Mirrored (negative-determinant) transforms get their winding flipped, which
 * three.js otherwise handles per object by swapping the front face.
 */
export function mergeStaticEntries(entries: MergeEntry[], withColor: boolean): THREE.BufferGeometry | null {
  // Size the final buffers once. A model can contain thousands of parts,
  // and each used to allocate a geometry only to copy it into this one.
  let vertices = 0, elements = 0;
  for (const { geometry } of entries) {
    const count = geometry.attributes.position?.count;
    if (!count) continue;
    vertices += count;
    const length = geometry.index?.count ?? count;
    elements += length - length % 3;
  }
  if (!vertices) return null;
  const position = new Float32Array(vertices * 3);
  const normal = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2);
  const colors = withColor ? new Float32Array(vertices * 3) : null;
  const indices = vertices > 65535 ? new Uint32Array(elements) : new Uint16Array(elements);
  const v = new THREE.Vector3();
  let base = 0, offset = 0;
  for (const { geometry, matrix, color, vertexColors } of entries) {
    const source = geometry.attributes.position;
    if (!source || source.count === 0) continue;
    const count = source.count;
    const sourceNormal = geometry.attributes.normal;
    const sourceUv = geometry.attributes.uv;
    const tint = vertexColors && geometry.attributes.color;
    _normalMatrix.getNormalMatrix(matrix);
    for (let i = 0; i < count; i++) {
      const j = base + i;
      v.fromBufferAttribute(source, i).applyMatrix4(matrix).toArray(position, j * 3);
      if (sourceNormal) {
        v.fromBufferAttribute(sourceNormal, i).applyMatrix3(_normalMatrix).normalize().toArray(normal, j * 3);
      }
      if (sourceUv) { uv[j * 2] = sourceUv.getX(i); uv[j * 2 + 1] = sourceUv.getY(i); }
      if (colors) {
        colors[j * 3] = (color?.r ?? 1) * (tint ? tint.getX(i) : 1);
        colors[j * 3 + 1] = (color?.g ?? 1) * (tint ? tint.getY(i) : 1);
        colors[j * 3 + 2] = (color?.b ?? 1) * (tint ? tint.getZ(i) : 1);
      }
    }

    const flip = matrix.determinant() < 0;
    const index = geometry.index;
    const length = index?.count ?? count;
    const start = offset;
    const shift = sourceNormal ? base : 0;
    for (let i = 0; i + 2 < length; i += 3) {
      const a = index ? index.getX(i) : i;
      const b = index ? index.getX(i + 1) : i + 1;
      const c = index ? index.getX(i + 2) : i + 2;
      indices[offset++] = shift + a;
      indices[offset++] = shift + (flip ? c : b);
      indices[offset++] = shift + (flip ? b : c);
    }
    if (!sourceNormal) {
      // Compute just this part's normals on views of the final buffers,
      // then rebase its local indices. Preserve authored normals elsewhere.
      const part = new THREE.BufferGeometry();
      const end = (base + count) * 3;
      part.setAttribute('position', new THREE.BufferAttribute(position.subarray(base * 3, end), 3));
      part.setAttribute('normal', new THREE.BufferAttribute(normal.subarray(base * 3, end), 3));
      part.setIndex(new THREE.BufferAttribute(indices.subarray(start, offset), 1));
      part.computeVertexNormals();
      for (let i = start; i < offset; i++) indices[i] += base;
    }
    base += count;
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(position, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  if (colors) merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/** True when the object and every ancestor up to (excluding) `root` are visible. */
export function isVisibleUnder(object: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node && node !== root; node = node.parent) {
    if (!node.visible) return false;
  }
  return true;
}
