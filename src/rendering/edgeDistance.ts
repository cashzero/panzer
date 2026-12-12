import { BufferAttribute, BufferGeometry, Vector3 } from 'three';

/**
 * Bake the distances to a triangle's three hard edges for a small lighting
 * bevel. The distance to an edge is zero at its ends, and the altitude of
 * the triangle at the opposite vertex. Interpolation does the rest.
 *
 * Use only triangle soup (extrusions and flat polyhedra). Indexed shapes
 * already share smooth normals or have a geometric bevel. Work per part
 * within the batch so adjacent parts cannot cancel each other's seams.
 */
function bakeEdgeDistances(geometry: BufferGeometry, start: number, count: number, distances: Float32Array) {
  const positions = geometry.getAttribute('position');
  const edges = new Map<string, { offset: number; normal: Vector3 }>();
  const p = [new Vector3(), new Vector3(), new Vector3()];
  const ab = new Vector3(), ac = new Vector3();
  const key = (v: Vector3) => [v.x, v.y, v.z].map(x => Math.round(x * 10000)).join(',');
  for (let i = start; i + 2 < start + count; i += 3) {
    for (let j = 0; j < 3; j++) p[j].fromBufferAttribute(positions, i + j);
    const normal = new Vector3().crossVectors(ab.subVectors(p[1], p[0]), ac.subVectors(p[2], p[0]));
    const twiceArea = normal.length();
    if (twiceArea < 1e-8) continue;
    normal.divideScalar(twiceArea);
    const keys = p.map(key);
    for (let j = 0; j < 3; j++) {
      const a = (j + 1) % 3, b = (j + 2) % 3;
      const id = keys[a] < keys[b] ? keys[a] + '/' + keys[b] : keys[b] + '/' + keys[a];
      const other = edges.get(id);
      const offset = 3 * i + j;
      if (other && normal.dot(other.normal) > 0.90) {
        // Coplanar diagonals and gentle curves should have no highlight.
        distances[other.offset] = distances[other.offset + 3] = distances[other.offset + 6] = 1;
        continue;
      }
      edges.set(id, { offset, normal });
      const height = twiceArea / p[a].distanceTo(p[b]);
      if (height < 0.03) continue;
      distances[offset + 3 * a] = distances[offset + 3 * b] = 0;
      distances[offset + 3 * j] = height;
    }
  }
}

export function attachEdgeDistances(geometry: BufferGeometry, parts: { geometry: BufferGeometry }[]) {
  const distances = new Float32Array(geometry.attributes.position.count * 3).fill(1);
  let offset = 0;
  for (const part of parts) {
    const source = part.geometry;
    const count = source.attributes.position?.count ?? 0;
    // Rounded boxes already have geometric bevels.
    if (!source.index && (source.type === 'ExtrudeGeometry' || source.type === 'BufferGeometry')) {
      bakeEdgeDistances(geometry, offset, count, distances);
    }
    offset += count;
  }
  geometry.setAttribute('edgeDistance', new BufferAttribute(distances, 3));
}
