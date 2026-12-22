import { BufferAttribute, BufferGeometry } from 'three';

// Room for +-104 m in 0.1 mm cells, and for two million corners in one part.
// Two such numbers still make one exact integer key.
const SPAN = 2 ** 21;

/**
 * Bake the distances to a triangle's three hard edges for a small lighting
 * bevel. The distance to an edge is zero at its ends, and the altitude of
 * the triangle at the opposite vertex. Interpolation does the rest.
 *
 * Use only triangle soup (extrusions and flat polyhedra). Indexed shapes
 * already share smooth normals or have a geometric bevel. Work per part
 * within the batch so adjacent parts cannot cancel each other's seams.
 */
function bakeEdgeDistances(positions: ArrayLike<number>, start: number, count: number, distances: Float32Array) {
  // Weld corners to 0.1 mm. A tank has tens of thousands, so number them
  // through integer keys: building strings here took longer than the merge.
  const columns = new Map<number, number>();
  const corners = new Map<number, number>();
  const cell = (value: number) => Math.round(value * 10000) + SPAN / 2;
  const weld = (at: number) => {
    const column = cell(positions[at]) * SPAN + cell(positions[at + 1]);
    let id = columns.get(column);
    if (id === undefined) columns.set(column, id = columns.size);
    const corner = id * SPAN + cell(positions[at + 2]);
    let welded = corners.get(corner);
    if (welded === undefined) corners.set(corner, welded = corners.size);
    return welded;
  };
  const edges = new Map<number, { offset: number; x: number; y: number; z: number }>();
  const ids = [0, 0, 0];
  for (let i = start; i + 2 < start + count; i += 3) {
    const at = i * 3;
    const abx = positions[at + 3] - positions[at], aby = positions[at + 4] - positions[at + 1], abz = positions[at + 5] - positions[at + 2];
    const acx = positions[at + 6] - positions[at], acy = positions[at + 7] - positions[at + 1], acz = positions[at + 8] - positions[at + 2];
    let x = aby * acz - abz * acy, y = abz * acx - abx * acz, z = abx * acy - aby * acx;
    const twiceArea = Math.sqrt(x * x + y * y + z * z);
    if (twiceArea < 1e-8) continue;
    x /= twiceArea; y /= twiceArea; z /= twiceArea;
    for (let j = 0; j < 3; j++) ids[j] = weld(at + j * 3);
    for (let j = 0; j < 3; j++) {
      const a = (j + 1) % 3, b = (j + 2) % 3;
      const id = Math.min(ids[a], ids[b]) * SPAN + Math.max(ids[a], ids[b]);
      const other = edges.get(id);
      const offset = 3 * i + j;
      if (other && x * other.x + y * other.y + z * other.z > 0.90) {
        // Coplanar diagonals and gentle curves should have no highlight.
        distances[other.offset] = distances[other.offset + 3] = distances[other.offset + 6] = 1;
        continue;
      }
      edges.set(id, { offset, x, y, z });
      const p = at + a * 3, q = at + b * 3;
      const height = twiceArea / Math.sqrt((positions[p] - positions[q]) ** 2
        + (positions[p + 1] - positions[q + 1]) ** 2 + (positions[p + 2] - positions[q + 2]) ** 2);
      if (height < 0.03) continue;
      distances[offset + 3 * a] = distances[offset + 3 * b] = 0;
      distances[offset + 3 * j] = height;
    }
  }
}

export function attachEdgeDistances(geometry: BufferGeometry, parts: { geometry: BufferGeometry }[]) {
  const distances = new Float32Array(geometry.attributes.position.count * 3).fill(1);
  const positions = geometry.attributes.position.array;
  let offset = 0;
  for (const part of parts) {
    const source = part.geometry;
    const count = source.attributes.position?.count ?? 0;
    // Rounded boxes already have geometric bevels.
    if (!source.index && (source.type === 'ExtrudeGeometry' || source.type === 'BufferGeometry')) {
      bakeEdgeDistances(positions, offset, count, distances);
    }
    offset += count;
  }
  geometry.setAttribute('edgeDistance', new BufferAttribute(distances, 3));
}
