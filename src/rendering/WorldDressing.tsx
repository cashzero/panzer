import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { useGameStore } from '../store';
import { isPointNearAnyBuilding } from '../buildings';
import { getTerrainMeshHeight } from '../Terrain';
import { foliageDepthMaterial, patchFoliageMaterial } from './foliageCards';
import { BROKEN_HEDGE_HEIGHT, HEDGE_STEP, getActiveHedges, hedgeStationProfile, takeHedgeBreaks, type HedgeRun } from '../hedges';

// Scenery dressing. Neither hedges nor poles collide; hedges block sight
// through the same profile in spotting.ts (planned in hedges.ts), and tanks
// crashing through flatten them (crushHedges), which squashes their leaves here.

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Camera-facing leaf cards over a hedge, laid out like foliageCards (centre + corner offset). */
interface CardArrays {
  positions: Float32Array;
  offsets: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array;
  /** Vertices written so far. */
  count: number;
  /** First vertex of each run; every station of a run has the same vertex count. */
  runStart: Map<HedgeRun, number>;
}

/** Sized for every run at once: a map has well over a hundred thousand leaf cards. */
function createCardArrays(runs: readonly HedgeRun[]): CardArrays {
  const vertices = runs.reduce((sum, run) => sum + run.stations.length * stationVertexCount(run), 0);
  return {
    positions: new Float32Array(vertices * 3), offsets: new Float32Array(vertices * 2),
    normals: new Float32Array(vertices * 3), colors: new Float32Array(vertices * 3),
    uvs: new Float32Array(vertices * 2), indices: new Uint32Array(vertices * 1.5),
    count: 0, runStart: new Map(),
  };
}

/** Leaf card edge length range (m). */
const CARD_SIZE: [number, number] = [1.24, 1.91];

// Inner cards per outer card. They fill the body so a gap between outer
// leaves shows shaded foliage further in, never a surface.
const INNER_CARD_RATIO = 0.4;

function hedgeHash(a: number, b: number) {
  const v = Math.sin(a * 12.9898 + b * 78.233) * 43758.5453;
  return v - Math.floor(v);
}

/**
 * One continuous hedge along a run of stations, built only from leaf cards:
 * an arch whose height and width wander on a long and a short wave, with an
 * outer layer of cards from the ground on one face over the crown to the
 * ground on the other, and a body of darker cards inside it. A solid core
 * used to fill the inside; wherever the outer leaves parted it showed as a
 * dark rubbery tube. Now a gap shows more leaves, deeper in the shade.
 */
function appendHedgeRun(run: HedgeRun, cards: CardArrays) {
  const { dirX, dirZ, phase, character } = run;
  cards.runStart.set(run, cards.count);
  const { positions, offsets, normals, colors, uvs, indices } = cards;
  const nx = -dirZ, nz = dirX;
  const tint = new THREE.Color();
  const normal = new THREE.Vector3();
  const inner = Math.round(character.cards * INNER_CARD_RATIO);
  run.stations.forEach((station, i) => {
    const { height, width, s } = hedgeStationProfile(run, i);
    const ground = getTerrainMeshHeight(station.x, station.z);
    for (let c = 0; c < character.cards + inner; c++) {
      const h1 = hedgeHash(station.x + c * 3.1, station.z - c * 1.7);
      const h2 = hedgeHash(station.z + c * 2.3, station.x + c * 5.9);
      const h3 = hedgeHash(station.x - c * 7.7, station.z + c * 4.1);
      const outer = c < character.cards;
      // Stratified from the foot on one face over the crown to the foot on
      // the other, one slot per card with a little jitter, and odd stations
      // shifted half a slot so the rows interleave. Hashed angles bunched
      // cards into round clumps with daylight between them.
      const count = outer ? character.cards : inner;
      const slot = (outer ? c : c - character.cards) + 0.5 + (i % 2) * 0.5 + (h1 - 0.5) * 0.7;
      const theta = (0.03 + 0.94 * ((slot / count) % 1)) * Math.PI;
      // Outer cards sit on the arch; inner ones fill the body behind them.
      const shell = outer ? 0.9 + h2 * 0.18 : 0.3 + h2 * 0.45;
      const lateral = Math.cos(theta) * width * 0.5 * shell;
      const up = Math.pow(Math.sin(theta), character.crown) * height * shell;
      // Thorn, hazel and field maple mixed, but only a slight shift card to
      // card: stronger contrast outlined every card as its own round clump.
      tint.setHSL(character.hue + Math.sin(s * 0.23 + phase) * 0.02 + (h3 - 0.5) * 0.012, 0.3 + (h2 - 0.5) * 0.04,
        character.lightness + 0.05 + (h1 - 0.5) * 0.025, THREE.SRGBColorSpace);
      const along = (h3 - 0.5) * HEDGE_STEP;
      const cx = station.x + nx * lateral + dirX * along, cz = station.z + nz * lateral + dirZ * along;
      const cy = ground - 0.25 + up;
      // Every card takes the arch's outward normal at its angle, so the hedge
      // lights as one body with a sunlit and a shaded face. Tipped toward the
      // sky: leaves on the shaded face still see most of it.
      normal.set(nx * Math.cos(theta), Math.sin(theta) * 0.9 + 0.45, nz * Math.cos(theta)).normalize();
      // Darker toward the base, where the hedge shades itself, and inside it.
      const occlusion = (0.6 + 0.4 * Math.min(1, up / Math.max(0.1, height))) * (outer ? 1 : 0.82);
      const size = (CARD_SIZE[0] + h2 * (CARD_SIZE[1] - CARD_SIZE[0])) * character.leaf;
      const roll = h1 * Math.PI * 2;
      const cos = Math.cos(roll), sin = Math.sin(roll);
      const base = cards.count;
      for (let corner = 0; corner < 4; corner++) {
        const u = corner % 2, v = corner >> 1;
        const ox = (u - 0.5) * size, oy = (v - 0.5) * size;
        const vertex = base + corner, at = vertex * 3;
        positions[at] = cx; positions[at + 1] = cy; positions[at + 2] = cz;
        offsets[vertex * 2] = ox * cos - oy * sin;
        offsets[vertex * 2 + 1] = ox * sin + oy * cos;
        // Blend the light across each spray instead of giving a whole
        // card a single flat tint from the centre of the arch.
        const rise = (ox * sin + oy * cos) / size;
        const light = occlusion * (1 + 0.32 * rise);
        normals[at] = normal.x; normals[at + 1] = normal.y + 0.55 * rise; normals[at + 2] = normal.z;
        colors[at] = tint.r * light; colors[at + 1] = tint.g * light; colors[at + 2] = tint.b * light;
        // Keep the fine twigs at the rim to break up the silhouette.
        uvs[vertex * 2] = 0.035 + 0.93 * u;
        uvs[vertex * 2 + 1] = 0.035 + 0.93 * v;
      }
      const index = base * 1.5;
      indices[index] = base; indices[index + 1] = base + 1; indices[index + 2] = base + 2;
      indices[index + 3] = base + 1; indices[index + 4] = base + 3; indices[index + 5] = base + 2;
      cards.count += 4;
    }
  });
}

/** Vertices per station of a run: four per leaf card. */
function stationVertexCount(run: HedgeRun) {
  return (run.character.cards + Math.round(run.character.cards * INNER_CARD_RATIO)) * 4;
}

/**
 * A tank has crashed through station i: its leaves fall into a low trampled
 * mat BROKEN_HEDGE_HEIGHT high, the height line of sight now sees over,
 * smaller and darker where they are torn and bruised.
 */
function flattenStation(geometry: THREE.BufferGeometry, runStart: Map<HedgeRun, number>, run: HedgeRun, i: number) {
  const start = runStart.get(run);
  if (start === undefined) return;
  const count = stationVertexCount(run);
  const first = start + i * count;
  const station = run.stations[i];
  const base = getTerrainMeshHeight(station.x, station.z) - 0.25;
  const squash = (BROKEN_HEDGE_HEIGHT + 0.25) / (hedgeStationProfile(run, i).height + 0.25);
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const offset = geometry.getAttribute('cardOffset') as THREE.BufferAttribute;
  const color = geometry.getAttribute('color') as THREE.BufferAttribute;
  for (let v = first; v < first + count; v++) {
    position.setY(v, base + (position.getY(v) - base) * squash);
    offset.setXY(v, offset.getX(v) * 0.7, offset.getY(v) * 0.7);
    color.setXYZ(v, color.getX(v) * 0.8, color.getY(v) * 0.75, color.getZ(v) * 0.7);
  }
  for (const attribute of [position, offset, color]) {
    attribute.addUpdateRange(first * attribute.itemSize, count * attribute.itemSize);
    attribute.needsUpdate = true;
  }
}

/** Telegraph pole with two crossarms, base at y = 0. */
function createPoleGeometry() {
  const pole = new THREE.CylinderGeometry(0.1, 0.14, 8, 6);
  pole.translate(0, 4, 0);
  const upper = new THREE.BoxGeometry(1.7, 0.12, 0.12);
  upper.translate(0, 7.55, 0);
  const lower = new THREE.BoxGeometry(1.2, 0.1, 0.1);
  lower.translate(0, 7.0, 0);
  const merged = mergeGeometries([pole.toNonIndexed(), upper.toNonIndexed(), lower.toNonIndexed()]);
  [pole, upper, lower].forEach((g) => g.dispose());
  return merged!;
}

const poleGeometry = createPoleGeometry();
const hedgeLeafTexture = new THREE.TextureLoader().load('/assets/trees/deciduous-foliage.webp');
hedgeLeafTexture.colorSpace = THREE.SRGBColorSpace;
hedgeLeafTexture.anisotropy = 4;
// Hawthorn, hazel and blackthorn: the tree leaf cards, tinted per card.
const hedgeLeafMaterial = new THREE.MeshStandardMaterial({
  color: '#ffffff', vertexColors: true, map: hedgeLeafTexture,
  roughness: 1, metalness: 0, alphaTest: 0.4, side: THREE.DoubleSide,
});
patchFoliageMaterial(hedgeLeafMaterial, false);
const hedgeLeafDepthMaterial = foliageDepthMaterial(false);
const poleMaterial = new THREE.MeshStandardMaterial({ color: '#4a3f33', roughness: 0.95 });
/**
 * Telegraph wire. GL lines are always one pixel wide, so at range a 4 mm wire
 * drew as a hard dark stroke across the horizon of nearly every view. Each
 * vertex works out how many pixels a (slightly exaggerated) wire would really
 * cover at its depth and uses that as coverage: crisp alongside the road,
 * fading to nothing a couple of hundred metres out.
 */
const WIRE_WIDTH = 0.018; // m
const wireViewport = { value: 900 };
const wireMaterial = new THREE.LineBasicMaterial({ color: '#2a2825', transparent: true, depthWrite: false });
wireMaterial.onBeforeCompile = (shader) => {
  shader.uniforms.wireViewport = wireViewport;
  shader.vertexShader = shader.vertexShader
    .replace('void main() {', 'uniform float wireViewport;\nvarying float vWireCoverage;\nvoid main() {')
    .replace('#include <project_vertex>', `#include <project_vertex>
      float wirePixels = ${WIRE_WIDTH} * projectionMatrix[1][1] * 0.5 * wireViewport / max(-mvPosition.z, 0.1);
      vWireCoverage = clamp(wirePixels, 0.0, 1.0);`);
  shader.fragmentShader = shader.fragmentShader
    .replace('void main() {', 'varying float vWireCoverage;\nvoid main() {')
    .replace('#include <opaque_fragment>', '#include <opaque_fragment>\ngl_FragColor.a *= vWireCoverage * 0.9;');
};

const WIRE_ARMS = [-0.75, 0.75, 0.45];
const WIRE_HEIGHTS = [7.6, 7.6, 7.05];

export function WorldDressing() {
  const roadNetwork = useGameStore((s) => s.roadNetwork);
  const buildings = useGameStore((s) => s.buildings);
  const farmlands = useGameStore((s) => s.farmlands);
  const worldSeed = useGameStore((s) => s.worldSeed);

  const dressing = useMemo(() => {
    const rng = mulberry32(worldSeed ^ 0x2545f491);
    const matrix = new THREE.Matrix4();
    const quaternion = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);

    // Hedges: continuous runs along the planned boundaries (hedges.ts).
    const cards = createCardArrays(getActiveHedges());
    for (const run of getActiveHedges()) appendHedgeRun(run, cards);
    const leafGeometry = new THREE.BufferGeometry();
    leafGeometry.setAttribute('position', new THREE.BufferAttribute(cards.positions, 3));
    leafGeometry.setAttribute('cardOffset', new THREE.BufferAttribute(cards.offsets, 2));
    leafGeometry.setAttribute('normal', new THREE.BufferAttribute(cards.normals, 3));
    leafGeometry.setAttribute('color', new THREE.BufferAttribute(cards.colors, 3));
    leafGeometry.setAttribute('uv', new THREE.BufferAttribute(cards.uvs, 2));
    leafGeometry.setIndex(new THREE.BufferAttribute(cards.indices, 1));
    leafGeometry.computeBoundingSphere();
    if (leafGeometry.boundingSphere) leafGeometry.boundingSphere.radius += CARD_SIZE[1];

    // Telegraph line along the longest roads, one side, with sagging wires.
    const poleMatrices: THREE.Matrix4[] = [];
    const wirePoints: number[] = [];
    const roads = [...roadNetwork.segments].sort((a, b) => b.points.length - a.points.length).slice(0, 2);
    for (const road of roads) {
      const side = rng() < 0.5 ? 1 : -1;
      const tops: Array<{ x: number; y: number; z: number; ax: number; az: number }> = [];
      let carry = 0;
      for (let i = 1; i < road.points.length; i++) {
        const [ax, az] = road.points[i - 1];
        const [bx, bz] = road.points[i];
        const length = Math.hypot(bx - ax, bz - az);
        if (length < 1) continue;
        const dirX = (bx - ax) / length, dirZ = (bz - az) / length;
        const nx = -dirZ * side, nz = dirX * side;
        const offset = road.halfWidth + 3;
        for (let d = carry; d < length; d += 45) {
          const x = ax + dirX * d + nx * offset, z = az + dirZ * d + nz * offset;
          carry = d + 45 - length;
          if (isPointNearAnyBuilding(x, z, buildings, 3) || Math.abs(x) > roadNetwork.terrainSize / 2 - 5 || Math.abs(z) > roadNetwork.terrainSize / 2 - 5) continue;
          const y = getTerrainMeshHeight(x, z);
          // Crossarms run across the road; the wires run along it.
          quaternion.setFromAxisAngle(up, Math.atan2(-dirZ, dirX) + Math.PI / 2);
          matrix.compose(new THREE.Vector3(x, y - 0.3, z), quaternion, new THREE.Vector3(1, 0.95 + rng() * 0.1, 1));
          poleMatrices.push(matrix.clone());
          tops.push({ x, y: y - 0.3, z, ax: dirX, az: dirZ });
        }
      }
      for (let i = 1; i < tops.length; i++) {
        const a = tops[i - 1], b = tops[i];
        if (Math.hypot(b.x - a.x, b.z - a.z) > 70) continue;
        for (let w = 0; w < WIRE_ARMS.length; w++) {
          const arm = WIRE_ARMS[w];
          const start = [a.x - a.az * arm * -1, a.y + WIRE_HEIGHTS[w], a.z + a.ax * arm * -1];
          const end = [b.x - b.az * arm * -1, b.y + WIRE_HEIGHTS[w], b.z + b.ax * arm * -1];
          const steps = 8;
          for (let k = 0; k < steps; k++) {
            for (const u of [k / steps, (k + 1) / steps]) {
              const sag = Math.sin(u * Math.PI) * 0.7;
              wirePoints.push(start[0] + (end[0] - start[0]) * u, start[1] + (end[1] - start[1]) * u - sag, start[2] + (end[2] - start[2]) * u);
            }
          }
        }
      }
    }
    const wires = new THREE.BufferGeometry();
    wires.setAttribute('position', new THREE.Float32BufferAttribute(wirePoints, 3));
    // The canvas is keyed per deployment. Its planning phase always starts
    // intact, even when the previous battle left gaps in these same hedges.
    if (useGameStore.getState().gameScreen === 'playing') {
      takeHedgeBreaks();
      for (const run of getActiveHedges()) {
        run.broken.forEach((broken, i) => { if (broken) flattenStation(leafGeometry, cards.runStart, run, i); });
      }
    }
    return { leafGeometry, poleMatrices, wires, runStart: cards.runStart };
  }, [roadNetwork, buildings, farmlands, worldSeed]);

  const poles = useMemo(() => {
    const mesh = new THREE.InstancedMesh(poleGeometry, poleMaterial, Math.max(1, dressing.poleMatrices.length));
    mesh.count = dressing.poleMatrices.length;
    dressing.poleMatrices.forEach((m, i) => mesh.setMatrixAt(i, m));
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.computeBoundingSphere();
    return mesh;
  }, [dressing]);

  useEffect(() => () => { poles.dispose(); }, [poles]);
  useFrame(({ gl, size }) => {
    wireViewport.value = size.height * gl.getPixelRatio();
    for (const { run, i } of takeHedgeBreaks()) flattenStation(dressing.leafGeometry, dressing.runStart, run, i);
  });
  useEffect(() => () => {
    dressing.wires.dispose();
    dressing.leafGeometry.dispose();
  }, [dressing]);

  return (
    <group>
      <mesh geometry={dressing.leafGeometry} material={hedgeLeafMaterial} customDepthMaterial={hedgeLeafDepthMaterial} castShadow receiveShadow />
      <primitive object={poles} />
      <lineSegments geometry={dressing.wires} material={wireMaterial} />
    </group>
  );
}
