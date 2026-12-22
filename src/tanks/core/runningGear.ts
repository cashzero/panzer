import * as THREE from 'three';
import { mergeStaticEntries, type MergeEntry } from '../../rendering/staticMerge';
import type { ModelNode, TankTrackProps } from './types';

interface Axle {
  y: number;
  z: number;
  radius: number;
}

// The models use nested wheel groups, individual discs, or bogies with two
// axles. Index the rolling parts once, keeping the suspension arms fixed.
function wheelLayout(nodes: ModelNode[]) {
  const axles: Axle[] = [];
  const parts: { id: string; y: number; z: number }[] = [];
  function visit(node: ModelNode, parentY = 0, parentZ = 0) {
    const y = parentY + (node.position?.[1] ?? 0);
    const z = parentZ + (node.position?.[2] ?? 0);
    if (node.type === 'group') {
      node.children.forEach(child => visit(child, y, z));
      return;
    }
    if (!/t[iy]re|rim|disc|web|hub|axle-cap|spoke|tooth|wheel-hole|return-roller|sprocket|idler/.test(node.id)
      || /mount|arm|housing/.test(node.id)) return;
    parts.push({ id: node.id, y, z });
    if (!/t[iy]re|rim|return-roller/.test(node.id)) return;
    const radius = node.type === 'cylinder' ? node.radiusTop
      : node.type === 'extrude' ? Math.max(...node.shape.outline.map(([u, v]) => Math.hypot(u, v))) : 0;
    if (!radius) return;
    const existing = axles.find(a => a.y === y && a.z === z);
    if (existing) existing.radius = Math.max(existing.radius, radius);
    else axles.push({ y, z, radius });
  }
  nodes.forEach(node => visit(node));
  const boneIndex = new Map<string, number>();
  for (const part of parts) {
    let best = Infinity;
    axles.forEach(({ y, z, radius }, index) => {
      const distance = Math.hypot(y - part.y, z - part.z);
      if (distance <= radius + 0.035 && distance < best) {
        boneIndex.set(part.id, index + 1);
        best = distance;
      }
    });
  }
  return { axles, boneIndex };
}

/** Closed outer contour, measured in metres. In (Z,Y) clockwise means the
 * top run moves forward and the contact run moves back under the hull. */
export function trackPath(points: THREE.Vector2[]) {
  if (!THREE.ShapeUtils.isClockWise(points)) points.reverse();
  const ends: number[] = [];
  let length = 0;
  points.forEach((point, i) => {
    length += point.distanceTo(points[(i + 1) % points.length]);
    ends.push(length);
  });
  function sample(distance: number, out: THREE.Vector2) {
    const d = THREE.MathUtils.euclideanModulo(distance, length);
    let lo = 0, hi = ends.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (d < ends[mid]) hi = mid;
      else lo = mid + 1;
    }
    const start = lo ? ends[lo - 1] : 0;
    return out.lerpVectors(points[lo], points[(lo + 1) % points.length], (d - start) / (ends[lo] - start));
  }
  return { length, sample };
}

export function prepareTrack(nodes: ModelNode[]) {
  const belt = nodes.find(n => n.id.includes('continuous-track'));
  if (belt?.type !== 'extrude' || !belt.position || !belt.shape.outline.length) return;
  const shoes = nodes.filter(n => /-shoes$|-guide-links$|-tread-\d+$/.test(n.id));
  // Batched models pack eight vertices per solid. Count only full-width
  // plates, since some batches interleave narrow guide teeth with the shoes.
  let count = 0;
  let guideX: number | undefined;
  const centerX = belt.position[0] + belt.depth / 2;
  for (const node of shoes) {
    if (node.type === 'box') count++;
    if (node.type !== 'polyhedron') continue;
    for (let i = 0; i < node.vertices.length; i += 8) {
      const xs = node.vertices.slice(i, i + 8).map(v => v[0]);
      const min = Math.min(...xs), max = Math.max(...xs);
      if (max - min > belt.depth * 0.7) count++;
      else guideX = (max + min) / 2 - centerX;
    }
  }
  if (!count) return;
  // Authored outlines are extruded along local Z then turned +90 degrees around Y.
  const points = belt.shape.outline.map(([u, v]) => new THREE.Vector2(belt.position![2] - u, belt.position![1] + v));
  const bottom = Math.min(...points.map(p => p.y));
  const contact = points.filter(p => p.y <= bottom + 0.025).map(p => p.x);
  const halfContact = (Math.max(...contact) - Math.min(...contact)) * 0.5;
  const footprint = { gauge: Math.abs(centerX) * 2, beltWidth: belt.depth, halfContact };
  return {
    nodes: nodes.filter(n => !shoes.includes(n)),
    path: trackPath(points), count, centerX, guideX, footprint, ...wheelLayout(nodes),
  };
}

type Layout = NonNullable<ReturnType<typeof prepareTrack>>;
export interface TrackAnimation {
  layout: Layout;
  props: TankTrackProps;
}

function createShoes(layout: Layout, props: TankTrackProps) {
  const { count, path, guideX, footprint: { beltWidth: width } } = layout;
  const pitch = path.length / count;
  // One instanced mesh per belt. The pad, polished grouser and pin all move
  // together, including around a change of slope at either end of the run.
  const parts: MergeEntry[] = [];
  function part(geometry: THREE.BufferGeometry, color: THREE.ColorRepresentation, x: number, y: number, z: number) {
    parts.push({ geometry, color: new THREE.Color(color), matrix: new THREE.Matrix4().makeTranslation(x, y, z) });
  }
  const finish = props.destroyed ? undefined : props.trackFinish;
  const pad = finish ? new THREE.Color(finish.steel).lerp(new THREE.Color(finish.dust), 0.14) : '#54534c';
  part(new THREE.BoxGeometry(width + 0.018, 0.038, pitch * 0.87), pad, 0, -0.008, 0);
  part(new THREE.BoxGeometry(width, 0.011, pitch * 0.23), finish?.wear ?? '#888579', 0, 0.016, -pitch * 0.12);
  part(new THREE.CylinderGeometry(0.018, 0.018, width + 0.036, 8).rotateZ(Math.PI / 2), finish?.dust ?? '#6f6c60', 0, -0.02, pitch * 0.45);
  if (guideX !== undefined) {
    const guide = new THREE.BoxGeometry(0.04, 0.145, pitch * 0.58);
    const v = guide.attributes.position;
    for (let i = 0; i < v.count; i++) {
      if (v.getY(i) < 0) v.setZ(i, v.getZ(i) * 0.38);
    }
    guide.computeVertexNormals();
    part(guide, finish?.steel ?? '#53544c', guideX, -0.101, 0);
  }
  const geometry = mergeStaticEntries(parts, true)!;
  parts.forEach(p => p.geometry.dispose());
  const material = new THREE.MeshStandardMaterial({
    color: props.destroyed ? (props.trackMat as THREE.MeshStandardMaterial).color : 0xffffff,
    vertexColors: true, roughness: 0.77, metalness: 0.4,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, count);
  mesh.name = 'track-shoes';
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  // Wear travels with a particular link, so fast motion remains legible even
  // when the belt advances by almost exactly one pitch per rendered frame.
  const color = new THREE.Color();
  for (let i = 0; i < count; i++) {
    mesh.setColorAt(i, color.setScalar(0.92 + 0.24 * Math.sin(i * 0.73) + 0.15 * Math.cos(i * 2.6)));
  }
  const a = new THREE.Vector2(), b = new THREE.Vector2();
  const matrix = new THREE.Matrix4();
  function move(distance: number) {
    for (let i = 0; i < count; i++) {
      const d = distance + i * pitch;
      path.sample(d, a);
      path.sample(d + pitch, b);
      matrix.makeRotationX(-Math.atan2(b.y - a.y, b.x - a.x));
      matrix.setPosition(layout.centerX, (a.y + b.y) / 2, (a.x + b.x) / 2);
      mesh.setMatrixAt(i, matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  return { mesh, move, dispose: () => { mesh.dispose(); geometry.dispose(); material.dispose(); } };
}

/** Rigid skinning keeps the merged material batches and shadow passes intact. */
export function createRunningGear(near: THREE.Group, { layout, props }: TrackAnimation) {
  const shoes = createShoes(layout, props);
  const root = new THREE.Bone();
  const wheels = layout.axles.map(({ y, z }) => {
    const bone = new THREE.Bone();
    bone.position.set(0, y, z);
    root.add(bone);
    return bone;
  });
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton([root, ...wheels]);
  near.add(root, shoes.mesh);
  let lastTravel = NaN;
  function move(travel: number) {
    if (!near.visible || lastTravel === travel) return;
    lastTravel = travel;
    shoes.move(travel);
    wheels.forEach((bone, i) => { bone.rotation.x = travel / layout.axles[i].radius; });
  }
  move(0);
  if (props.travelRef) props.travelRef.current = move;
  return {
    skeleton,
    dispose() {
      if (props.travelRef) props.travelRef.current = null;
      skeleton.dispose();
      shoes.dispose();
    },
  };
}

/** Weight each part to its axle and paint the uneven wear that shows it turning. */
export function bakeWheels(geometry: THREE.BufferGeometry, entries: (MergeEntry & { bone?: number })[], axles: Pick<Axle, 'y' | 'z'>[]) {
  const count = geometry.attributes.position.count;
  const indices = new Uint8Array(count * 4);
  const weights = new Uint8Array(count * 4);
  const { position, color } = geometry.attributes;
  let offset = 0;
  for (const entry of entries) {
    const center = entry.bone && axles[entry.bone - 1];
    const end = offset + (entry.geometry.attributes.position?.count ?? 0) * 4;
    for (; offset < end; offset += 4) {
      indices[offset] = entry.bone ?? 0;
      weights[offset] = 255;
      // Patchy wear makes the rotation of plain solid discs visible too.
      if (color && center) {
        const i = offset / 4;
        const angle = Math.atan2(position.getZ(i) - center.z, position.getY(i) - center.y);
        const shade = 0.96 + 0.14 * Math.sin(angle * 3 + center.z) + 0.09 * Math.cos(angle * 5);
        color.setXYZ(i, color.getX(i) * shade, color.getY(i) * shade, color.getZ(i) * shade);
      }
    }
  }
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(indices, 4));
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4, true));
}

export function bindWheels(geometry: THREE.BufferGeometry, material: THREE.Material, skeleton: THREE.Skeleton) {
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.bind(skeleton, new THREE.Matrix4());
  // Axles stay fixed and the rims are round, so the rest bounds hold through a turn.
  mesh.boundingSphere = geometry.boundingSphere!.clone();
  mesh.boundingSphere.radius += 0.05;
  return mesh;
}
